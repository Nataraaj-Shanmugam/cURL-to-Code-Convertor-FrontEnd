import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { loadCodegenChoices } from "@/lib/utils/codegenChoices";
import type { TargetId } from "@/lib/codegen/targets/info";
import {
  deleteKept,
  keptStamp,
  keptSuites,
  token,
  useKeptSuites,
  writeKept,
  type KeptHandle,
} from "@/lib/design/keptSuites";
import { safeSuite } from "@/lib/design/safeSuite";
import { safeName } from "@/lib/design/setValue";
import { freeName, type WorkspaceDoc } from "./useWorkspace";

type Settings = Record<string, unknown> | null;
type Writer = typeof import("@/lib/design/suiteFile").writeSuiteFile;

/** By visit: the version it wrote last. The page it left in the history can be a version behind its own copy. */
const lastOf = new Map<string, string>();

let writer: Writer | null = null;
const loadWriter = async (): Promise<Writer> =>
  (writer ??= (await import("@/lib/design/suiteFile")).writeSuiteFile);

const chosenTarget = () => loadCodegenChoices().target;

/** The Generate settings as a file has them: with the language that is chosen now. */
const withTarget = (settings: Settings, target = chosenTarget()): Settings =>
  settings && { ...settings, target };

const textOf = (write: Writer, { items, suite }: WorkspaceDoc, settings: Settings): string =>
  write(items, suite, settings);

const titleOf = ({ items, suite }: WorkspaceDoc): string =>
  safeSuite(suite, items).name.trim() || (items[0] ? safeName(items[0]) : "");

/** What this page knows of the browser's copy of one suite. */
interface Known {
  handle: KeptHandle;
  /** The suite as that copy has it: a click that changes nothing writes nothing. */
  text: string | (() => string);
  /** The language in it: another tab can choose another one, which is no change of this suite. */
  target: string;
  /** The later version in the browser is about to be opened in its place: until then this one is not written. */
  waits?: boolean;
}

export interface KeptSuiteApi {
  /** The suite on screen has a copy in this browser, written again with every change. */
  on: boolean;
  /** The last change is not in the copy: the browser has no room for it. */
  full: boolean;
  /** The copy of the suite on screen, as it is right now: deleted ones included. */
  current: () => KeptHandle | undefined;
  /** The browser has a later version than this page came back with. */
  behind: boolean;
  /** From now on this suite is kept. False when the browser has no room for it. */
  start: (doc: WorkspaceDoc) => Promise<boolean>;
  /** Deletes the copy; what comes back brings it back. */
  stop: () => () => boolean;
  /** Another suite was opened in place of this one, from the browser's copies when it has a handle. */
  attach: (book: string, handle: KeptHandle | null, doc: WorkspaceDoc, settings: Settings) => void;
  /** The later version can't be opened, so this page goes on with what it has. */
  goOn: () => void;
  /** Writes what changed since. True when all of the suite is in the browser. */
  write: () => boolean;
}

/**
 * Keeps the suite on screen in this browser, once the user said so. Each suite that was opened on the page has its own
 * copy, so taking an opened file back also goes back to the copy of the suite before it.
 */
export function useKeptSuite(
  doc: WorkspaceDoc,
  settings: Settings,
  initial: KeptHandle | undefined,
  onRename: (name: string) => void
): KeptSuiteApi & { isKept: (doc: WorkspaceDoc) => boolean } {
  const list = useKeptSuites();
  const known = useRef(new Map<string, Known>());
  const first = useRef(true);
  if (first.current) {
    first.current = false;
    if (initial) {
      const target = chosenTarget();
      const given = withTarget(settings, target);
      known.current.set(doc.book ?? "", {
        handle: initial,
        // What was not written before the reload is still to be written.
        text: initial.ahead ? "" : () => textOf(writer!, doc, given),
        target,
      });
    }
  }
  const [, redraw] = useState(0);
  const [full, setFull] = useState(false);
  /** The suite as it was written last. */
  const [written, setWritten] = useState<WorkspaceDoc | null>(() =>
    initial && !initial.ahead && keptStamp(initial.id) === initial.stamp ? doc : null
  );
  const latest = useRef({ doc, settings, onRename, full });
  latest.current = { doc, settings, onRename, full };

  const book = doc.book ?? "";
  const handle = known.current.get(book)?.handle ?? null;
  const on = !!handle && list.some((s) => s.id === handle.id);
  const [behind, setBehind] = useState(() => {
    const stamp = initial && keptStamp(initial.id);
    if (!stamp || stamp === initial.stamp) return false;
    // What the page is ahead with is in that copy too when the same visit wrote it.
    return !initial.ahead || (!!initial.visit && lastOf.get(initial.visit) === stamp);
  });
  const [visit] = useState(token);
  const waiting = useRef(behind);
  if (waiting.current) {
    waiting.current = false;
    const copy = known.current.get(doc.book ?? "");
    if (copy) copy.waits = true;
  }

  const put = useCallback(
    (of: WorkspaceDoc, id: string | null, text: string): boolean => {
      const next = writeKept(id, { name: titleOf(of), requests: of.items.length, text });
      if (!next) {
        if (!latest.current.full)
          toast.error("This browser has no room left, so your changes are not kept in it.", {
            description: "Save the suite as a file, or delete a kept suite.",
          });
        setFull(true);
        return false;
      }
      // Another state of the same suite on this page is no longer what the browser has.
      const wrote = known.current.get(of.book ?? "")?.handle.stamp;
      for (const copy of known.current.values())
        if (copy.handle.id === next.id) {
          copy.text = "";
          if (copy.handle.stamp === wrote) copy.handle = next;
        }
      known.current.set(of.book ?? "", { handle: next, text, target: chosenTarget() });
      lastOf.set(visit, next.stamp);
      setFull(false);
      setWritten(of);
      redraw((n) => n + 1);
      return true;
    },
    [visit]
  );

  const attempt = useCallback((): boolean => {
    const { doc: now, settings: chosen } = latest.current;
    const copy = known.current.get(now.book ?? "");
    if (!copy || copy.waits || !writer || !now.items.length) return false;
    const stamp = keptStamp(copy.handle.id);
    if (stamp === null) return false;
    const text = textOf(writer, now, withTarget(chosen));
    if (typeof copy.text === "function") copy.text = copy.text();
    const mine = stamp === copy.handle.stamp;
    if (
      text === copy.text ||
      // Only the language differs, and the other tab wrote its own choice: nothing here is new.
      (!mine && textOf(writer, now, withTarget(chosen, copy.target as TargetId)) === copy.text)
    ) {
      setFull(false);
      setWritten(now);
      return true;
    }
    if (mine) return put(now, copy.handle.id, text);
    // The same suite is open in another tab and was changed there: neither writes over the other.
    const name = freeName(titleOf(now), new Set(keptSuites().map((s) => s.name)));
    const own = { ...now, suite: { ...now.suite, name } };
    if (!put(own, null, textOf(writer, own, withTarget(chosen)))) return false;
    latest.current.onRename(name);
    toast.info(`The copy in this browser has other changes, so this suite is kept as "${name}".`);
    return true;
  }, [put]);

  const write = useCallback((): boolean => {
    const safe = attempt();
    const copy = known.current.get(latest.current.doc.book ?? "");
    if (copy)
      copy.handle = {
        id: copy.handle.id,
        stamp: copy.handle.stamp,
        visit,
        ...(!safe && { ahead: true }),
      };
    return safe;
  }, [attempt, visit]);

  // Also after a deleted copy was brought back: what was changed meanwhile goes in.
  useEffect(() => {
    // Without the writer nothing counts as kept, so leaving asks.
    if (on) loadWriter().then(write, () => {});
  }, [on, write]);

  const starting = useRef<Promise<boolean> | null>(null);
  const start = useCallback(
    (next: WorkspaceDoc) =>
      // A second click is the same yes.
      (starting.current ??= loadWriter()
        .then((own) => {
          latest.current.full = false;
          const { doc: shown, settings: chosen } = latest.current;
          return put({ ...next, book: shown.book }, null, textOf(own, next, withTarget(chosen)));
        })
        .catch(() => {
          toast.error("The suite could not be kept. Check the connection and try again.");
          return false;
        })
        .finally(() => {
          starting.current = null;
        })),
    [put]
  );

  const stop = useCallback(() => {
    const copy = known.current.get(latest.current.doc.book ?? "");
    setFull(false);
    return copy ? deleteKept([copy.handle.id]) : () => true;
  }, []);

  const attach = useCallback<KeptSuiteApi["attach"]>((to, from, opened, chosen) => {
    const target = chosenTarget();
    const given = withTarget(chosen, target);
    // Taking the opened one back to what this page had of the same suite is a change like any other.
    for (const copy of known.current.values()) {
      if (copy.waits || copy.handle.id === from?.id) copy.text = "";
      copy.waits = false;
    }
    setBehind(false);
    if (from)
      known.current.set(to, {
        handle: from,
        text: () => textOf(writer!, opened, given),
        target,
      });
    setFull(false);
    redraw((n) => n + 1);
  }, []);

  const current = useCallback(() => known.current.get(latest.current.doc.book ?? "")?.handle, []);

  const goOn = useCallback(() => {
    // What is there can't be read, so nothing on this page counts as kept in it.
    for (const copy of known.current.values()) {
      if (copy.waits) copy.text = "";
      copy.waits = false;
    }
    setBehind(false);
    write();
  }, [write]);

  const isKept = useCallback((now: WorkspaceDoc) => on && written === now, [on, written]);

  return useMemo(
    () => ({ on, full: on && full, current, behind, start, stop, attach, goOn, write, isKept }),
    [on, full, current, behind, start, stop, attach, goOn, write, isKept]
  );
}
