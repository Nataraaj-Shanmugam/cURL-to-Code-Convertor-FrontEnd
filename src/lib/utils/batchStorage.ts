/**
 * The batch editor's route state (`navigate('/batch-editor', { state: { items, failures } })`).
 *
 * React Router keeps that payload in `window.history.state`, which survives a reload and can be
 * written to disk for session restore, so it is replaced there by a redacted copy as soon as the page
 * mounts (as the single editor does, see editorStorage). The live values stay in memory only
 * (liveRequestStore): an in-app Back/Forward gets them back, a reload gets the redacted copy.
 */
import type { BatchParseFailure, ParsedCurlEntry } from "@/types/batch";
import type { SuiteDesign } from "@/types/design";
import { isKeptHandle, type KeptHandle } from "@/lib/design/keptSuites";
import { safeSuite } from "@/lib/design/safeSuite";
import { hideChosen, hideInOriginal, safeName, withoutAddresses } from "@/lib/design/setValue";
import { nameSecrets } from "@/lib/design/secretNames";
import { redactCurlString, redactParsedCurl, redactParsedCurlWithSecrets, redactText } from "@/lib/utils/redaction";
import { recallLiveRequest, rememberLiveRequest } from "@/lib/utils/liveRequestStore";

export const BATCH_LIVE_SLOT = "batch";

export interface BatchSnapshot {
  items: ParsedCurlEntry[];
  failures: BatchParseFailure[];
  /** Flows, environments and settings of the suite; absent when nothing was designed. */
  suite?: SuiteDesign;
  selectedId?: string;
  /** The Generate settings of an opened file. */
  settings?: Record<string, unknown>;
  /** The suite came from a file. */
  opened?: boolean;
  /** Its copy in this browser, when the user keeps one. */
  kept?: KeptHandle;
}

interface BatchRouteState {
  items?: unknown;
  failures?: unknown;
  suite?: unknown;
  selectedId?: unknown;
  settings?: unknown;
  opened?: unknown;
  kept?: unknown;
  /** Set on the copy left in history.state; never on a fresh navigation payload. */
  redacted?: boolean;
  savedAt?: number;
}

export interface BatchRestore extends BatchSnapshot {
  /** "live": real values; "redacted": only placeholders are left for the secrets. */
  source: "live" | "redacted" | "none";
}

function isEntry(value: unknown): value is ParsedCurlEntry {
  return typeof value === "object" && value !== null && typeof (value as ParsedCurlEntry).parsed === "object";
}

function isFailure(value: unknown): value is BatchParseFailure {
  return typeof value === "object" && value !== null && typeof (value as BatchParseFailure).index === "number";
}

function snapshotOf(state: BatchRouteState | null): BatchSnapshot {
  return {
    items: Array.isArray(state?.items) ? state.items.filter(isEntry) : [],
    failures: Array.isArray(state?.failures) ? state.failures.filter(isFailure) : [],
    ...(isSuite(state?.suite) && { suite: state.suite }),
    ...(typeof state?.selectedId === "string" && { selectedId: state.selectedId }),
    ...(isPlain(state?.settings) && { settings: state.settings }),
    ...(state?.opened === true && { opened: true }),
    ...(isKeptHandle(state?.kept) && { kept: state.kept }),
  };
}

export const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isSuite = (value: unknown): value is SuiteDesign =>
  isPlain(value) && Array.isArray(value.flows) && Array.isArray(value.environments);

/**
 * Requests without their secrets. The name of each one's variable is written down first: two tokens that differ keep
 * two names, so code can still be made from what is left.
 */
export function redactEntries<T extends ParsedCurlEntry>(entries: readonly T[]): T[] {
  return nameSecrets(entries).map((entry) => {
    // The raw command is also scrubbed by the secret values of its parsed request (see editorStorage).
    const { redacted, secrets } = redactParsedCurlWithSecrets(entry.parsed);
    const rest = withoutAddresses(entry.parsed);
    return {
      ...entry,
      ...("name" in entry && typeof entry.name === "string" && { name: safeName(entry as T & { name: string }) }),
      parsed: hideChosen(rest === entry.parsed ? redacted : redactParsedCurl(rest), entry.parsed),
      originalCurl:
        typeof entry.originalCurl === "string"
          ? (hideInOriginal(
              (command) => redactCurlString(command, { knownSecrets: secrets }),
              entry.originalCurl,
              entry.parsed
            ) ?? "")
          : entry.originalCurl,
    };
  });
}

export function redactBatchSnapshot(snapshot: BatchSnapshot): BatchSnapshot {
  return {
    ...snapshot,
    ...(snapshot.suite && { suite: safeSuite(snapshot.suite, snapshot.items) }),
    items: redactEntries(snapshot.items),
    failures: snapshot.failures.map((failure) => ({
      ...failure,
      curl: typeof failure.curl === "string" ? redactCurlString(failure.curl) : failure.curl,
      // Parser messages can quote the offending input.
      message: typeof failure.message === "string" ? redactText(failure.message) : failure.message,
    })),
  };
}

function sameBatch(a: BatchSnapshot, b: BatchSnapshot): boolean {
  // `b` comes from the history, where it was redacted once already, and a second time can take a little more.
  const once = redactBatchSnapshot(a);
  const stored = JSON.stringify(redactBatchSnapshot(b));
  return JSON.stringify(once) === stored || JSON.stringify(redactBatchSnapshot(once)) === stored;
}

/**
 * What the batch editor shows for this visit, given the router's location.state: a fresh navigation
 * payload as is; the redacted copy from history.state upgraded to the live values when they are still
 * in memory and describe the same batch. Never writes.
 */
export function resolveBatchRestore(routeState: unknown, now: number = Date.now()): BatchRestore {
  const state = (routeState && typeof routeState === "object" ? routeState : null) as BatchRouteState | null;
  const snapshot = snapshotOf(state);
  if (snapshot.items.length === 0 && snapshot.failures.length === 0) return { source: "none", ...snapshot };
  if (state?.redacted !== true) return { source: "live", ...snapshot };
  const live = recallLiveRequest<BatchSnapshot>(BATCH_LIVE_SLOT, now);
  if (live && sameBatch(live, snapshot)) return { source: "live", ...live };
  return { source: "redacted", ...redactBatchSnapshot(snapshot) };
}

/** Keeps the live batch in memory (never persisted). */
export function rememberBatchRequest(snapshot: BatchSnapshot, now: number = Date.now()): void {
  rememberLiveRequest(BATCH_LIVE_SLOT, snapshot, now);
}

/** The suite as it is now, live in memory and redacted in this page's history entry, so a reload brings it back. */
export function saveBatchCopy(snapshot: BatchSnapshot, now: number = Date.now()): void {
  rememberBatchRequest(snapshot, now);
  try {
    const current = window.history.state as ({ usr?: BatchRouteState } & Record<string, unknown>) | null;
    if (!current) return;
    window.history.replaceState(
      { ...current, usr: { ...redactBatchSnapshot(snapshot), redacted: true, savedAt: now } },
      ""
    );
  } catch {
    // history unavailable, or the suite is larger than the browser keeps there: it stays in memory
  }
}

/** Replaces the batch payload in the current history entry with its redacted copy. Router bookkeeping stays. */
export function redactBatchHistoryState(now: number = Date.now()): void {
  try {
    const current = window.history.state as ({ usr?: BatchRouteState } & Record<string, unknown>) | null;
    const usr = current?.usr;
    if (!current || !usr || typeof usr !== "object" || (!Array.isArray(usr.items) && !Array.isArray(usr.failures))) return;
    const redacted = redactBatchSnapshot(snapshotOf(usr));
    window.history.replaceState({ ...current, usr: { ...usr, ...redacted, redacted: true, savedAt: now } }, "");
  } catch {
    // history unavailable: nothing to do
  }
}
