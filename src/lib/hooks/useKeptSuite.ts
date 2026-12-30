import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { loadCodegenChoices } from "@/lib/utils/codegenChoices";
import {
  deleteKept,
  keptStamp,
  keptSuites,
  useKeptSuites,
  writeKept,
  type KeptHandle,
} from "@/lib/design/keptSuites";
import { safeName } from "@/lib/design/setValue";
import { freeName, type WorkspaceDoc } from "./useWorkspace";

type Settings = Record<string, unknown> | null;
type Writer = typeof import("@/lib/design/suiteFile").writeSuiteFile;

let writer: Writer | null = null;
const loadWriter = async (): Promise<Writer> =>
  (writer ??= (await import("@/lib/design/suiteFile")).writeSuiteFile);

/** The Generate settings as a file has them: with the language that is chosen now. */
const withTarget = (settings: Settings): Settings =>
  settings && { ...settings, target: loadCodegenChoices().target };

const textOf = (write: Writer, { items, suite }: WorkspaceDoc, settings: Settings): string =>
  write(items, suite, settings);

const titleOf = ({ items, suite }: WorkspaceDoc): string =>
  suite.name.trim() || (items[0] ? safeName(items[0]) : "");

/** What this page knows of the browser's copy of one suite. */
interface Known {
  handle: KeptHandle;
  /** The suite as that copy has it: a click that changes nothing writes nothing. */
  text: string | (() => string);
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
  stop: () => () => void;
  /** Another suite was opened in place of this one, from the browser's copies when it has a handle. */
  attach: (book: string, handle: KeptHandle | null, doc: WorkspaceDoc, settings: Settings) => void;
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
      const given = withTarget(settings);
      known.current.set(doc.book ?? "", {
        handle: initial,
        text: () => textOf(writer!, doc, given),
      });
    }
  }
  const [, redraw] = useState(0);
  const [full, setFull] = useState(false);
  /** The suite as it was written last. */
  const [written, setWritten] = useState<WorkspaceDoc | null>(null);
  const latest = useRef({ doc, settings, onRename, full });
  latest.current = { doc, settings, onRename, full };

  const book = doc.book ?? "";
  const handle = known.current.get(book)?.handle ?? null;
  const on = !!handle && list.some((s) => s.id === handle.id);
  const [behind] = useState(() => {
    const stamp = initial && keptStamp(initial.id);
    return !!stamp && stamp !== initial.stamp;
  });

  const put = useCallback((of: WorkspaceDoc, id: string | null, text: string): boolean => {
    const next = writeKept(id, { name: titleOf(of), requests: of.items.length, text });
    if (!next) {
      if (!latest.current.full)
        toast.error("This browser has no room left, so your changes are not kept in it.", {
          description: "Save the suite as a file, or delete a kept suite.",
        });
      setFull(true);
      return false;
    }
    known.current.set(of.book ?? "", { handle: next, text });
    setFull(false);
    setWritten(of);
    redraw((n) => n + 1);
    return true;
  }, []);

  const write = useCallback((): boolean => {
    const { doc: now, settings: chosen } = latest.current;
    const copy = known.current.get(now.book ?? "");
    if (!copy || !writer || !now.items.length) return false;
    const stamp = keptStamp(copy.handle.id);
    if (stamp === null) return false;
    const text = textOf(writer, now, withTarget(chosen));
    if (typeof copy.text === "function") copy.text = copy.text();
    if (text === copy.text) {
      setWritten(now);
      return true;
    }
    if (stamp === copy.handle.stamp) return put(now, copy.handle.id, text);
    // The same suite is open in another tab and was changed there: neither writes over the other.
    const name = freeName(titleOf(now), new Set(keptSuites().map((s) => s.name)));
    const own = { ...now, suite: { ...now.suite, name } };
    if (!put(own, null, textOf(writer, own, withTarget(chosen)))) return false;
    latest.current.onRename(name);
    toast.info(`This suite was also changed in another tab, so this one is kept as "${name}".`);
    return true;
  }, [put]);

  // Also after a deleted copy was brought back: what was changed meanwhile goes in.
  useEffect(() => {
    if (on) void loadWriter().then(write);
  }, [on, write]);

  const start = useCallback(
    async (next: WorkspaceDoc) => {
      const own = await loadWriter();
      latest.current.full = false;
      const { doc: shown, settings: chosen } = latest.current;
      return put({ ...next, book: shown.book }, null, textOf(own, next, withTarget(chosen)));
    },
    [put]
  );

  const stop = useCallback(() => {
    const copy = known.current.get(latest.current.doc.book ?? "");
    setFull(false);
    return copy ? deleteKept([copy.handle.id]) : () => {};
  }, []);

  const attach = useCallback<KeptSuiteApi["attach"]>((to, from, opened, chosen) => {
    const given = withTarget(chosen);
    if (from) known.current.set(to, { handle: from, text: () => textOf(writer!, opened, given) });
    setFull(false);
    redraw((n) => n + 1);
  }, []);

  const current = useCallback(() => known.current.get(latest.current.doc.book ?? "")?.handle, []);

  const isKept = useCallback((now: WorkspaceDoc) => on && written === now, [on, written]);

  return useMemo(
    () => ({ on, full: on && full, current, behind, start, stop, attach, write, isKept }),
    [on, full, current, behind, start, stop, attach, write, isKept]
  );
}
