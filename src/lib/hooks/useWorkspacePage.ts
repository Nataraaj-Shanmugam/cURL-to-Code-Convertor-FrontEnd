import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ParsedCurl } from "@/types/curl";
import type { ParsedCurlEntry } from "@/types/batch";
import type { SuiteDesign } from "@/types/design";
import { deepEqual } from "@/lib/utils/deepEqual";
import { useTargetChoice } from "@/lib/codegen/targetChoice";
import type { KeptHandle } from "@/lib/design/keptSuites";
import { useKeptSuite } from "./useKeptSuite";
import { named, useWorkspace, type WorkspaceDoc } from "./useWorkspace";

/** The working copy is written this long after the last change. */
export const SAVE_DELAY_MS = 500;

export interface WorkingCopy extends WorkspaceDoc {
  selectedId: string | null;
  settings: Record<string, unknown> | null;
  /** The copy the user keeps in this browser. */
  kept?: KeptHandle;
}

const sameDoc = (a: WorkspaceDoc, b: WorkspaceDoc): boolean =>
  a === b ||
  (a.items.length === b.items.length &&
    a.items.every((item, i) => {
      const other = b.items[i]!;
      return (
        item === other ||
        (item.id === other.id && item.name === other.name && deepEqual(item.parsed, other.parsed))
      );
    }) &&
    deepEqual(a.suite, b.suite));

/** The suite with the values that are typed in an open box and not saved there yet. */
export function withDrafts(
  doc: WorkspaceDoc,
  drafts: ReadonlyMap<string, ParsedCurl>
): WorkspaceDoc {
  if (!doc.items.some((i) => drafts.has(i.id))) return doc;
  return {
    ...doc,
    items: doc.items.map((item, i) =>
      drafts.has(item.id) ? named({ ...item, parsed: drafts.get(item.id)! }, i) : item
    ),
  };
}

/** What code is made of and what is saved: a value typed but not saved is never left out of it in silence. */
export function useDrafts(doc: WorkspaceDoc) {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, ParsedCurl>>(new Map());
  /** A request as its open boxes have it, or null when nothing in it is typed and unsaved. */
  const setDraft = useCallback(
    (id: string, parsed: ParsedCurl | null) =>
      setDrafts((prev) => {
        if ((prev.get(id) ?? null) === parsed) return prev;
        const next = new Map(prev);
        if (parsed) next.set(id, parsed);
        else next.delete(id);
        return next;
      }),
    []
  );
  const drafted = useMemo(() => withDrafts(doc, drafts), [doc, drafts]);
  return { drafted, setDraft };
}

/**
 * What the two editor pages share: the suite, its Generate settings, whether something in it is unsaved, and the
 * working copy that a reload of the tab brings back.
 */
export function useWorkspacePage(
  initial: {
    items: readonly ParsedCurlEntry[];
    suite?: SuiteDesign;
    selectedId?: string;
    settings?: Record<string, unknown>;
    kept?: KeptHandle;
  },
  save: (copy: WorkingCopy) => void
) {
  const workspace = useWorkspace(initial);
  const { doc, selectedId } = workspace;
  const [settings, setSettings] = useState<Record<string, unknown> | null>(
    initial.settings ?? null
  );
  const [saved, setSaved] = useState(doc);
  /** The requests with a field that holds typed text which is not in them yet. */
  const [pending, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const setPending = useCallback(
    (id: string, on: boolean) =>
      setPendingIds((prev) => {
        if (prev.has(id) === on) return prev;
        const next = new Set(prev);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      }),
    []
  );
  const { drafted, setDraft } = useDrafts(doc);
  const target = useTargetChoice();
  const { setSuite } = workspace;
  const onRename = useCallback(
    (name: string) => setSuite((suite) => ({ ...suite, name })),
    [setSuite]
  );
  const kept = useKeptSuite(drafted, settings, initial.kept, onRename);
  const { isKept, write: writeKept, current: keptNow, on: keeps } = kept;
  const dirty = pending.size > 0 || !(sameDoc(doc, saved) || isKept(drafted));

  const latest = useRef({ save, copy: { ...drafted, selectedId, settings } });
  latest.current = { save, copy: { ...drafted, selectedId, settings } };
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const write = () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      writeKept();
      const copy = keptNow();
      latest.current.save({ ...latest.current.copy, ...(copy && { kept: copy }) });
    };
    timer.current = setTimeout(write, SAVE_DELAY_MS);
    // A reload right after an edit still finds it. Leaving inside the app must not write: the history entry on
    // screen is another page's by then.
    window.addEventListener("pagehide", write);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("pagehide", write);
    };
  }, [drafted, selectedId, settings, target, keeps, writeKept, keptNow]);

  /** Before the page is left: true when nothing would be lost, because this browser keeps it. */
  const untyped = pending.size === 0;
  const settle = useCallback(() => untyped && writeKept(), [untyped, writeKept]);

  const markSaved = useCallback((next: WorkspaceDoc) => setSaved(next), []);
  return {
    workspace,
    settings,
    setSettings,
    dirty,
    settle,
    setPending,
    setDraft,
    drafted,
    markSaved,
    kept,
  };
}
