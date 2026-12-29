import { useCallback, useEffect, useRef, useState } from "react";
import type { ParsedCurlEntry } from "@/types/batch";
import type { SuiteDesign } from "@/types/design";
import { deepEqual } from "@/lib/utils/deepEqual";
import { useWorkspace, type WorkspaceDoc } from "./useWorkspace";

/** The working copy is written this long after the last change. */
export const SAVE_DELAY_MS = 500;

export interface WorkingCopy extends WorkspaceDoc {
  selectedId: string | null;
  settings: Record<string, unknown> | null;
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
  },
  save: (copy: WorkingCopy) => void
) {
  const workspace = useWorkspace(initial);
  const { doc, selectedId } = workspace;
  const [settings, setSettings] = useState<Record<string, unknown> | null>(
    initial.settings ?? null
  );
  const [saved, setSaved] = useState(doc);
  /** A field holds typed text that is not in the request yet. */
  const [pending, setPending] = useState(false);
  const dirty = pending || !sameDoc(doc, saved);

  const latest = useRef({ save, copy: { ...doc, selectedId, settings } });
  latest.current = { save, copy: { ...doc, selectedId, settings } };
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
      latest.current.save(latest.current.copy);
    };
    timer.current = setTimeout(write, SAVE_DELAY_MS);
    // A reload right after an edit still finds it. Leaving inside the app must not write: the history entry on
    // screen is another page's by then.
    window.addEventListener("pagehide", write);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("pagehide", write);
    };
  }, [doc, selectedId, settings]);

  const markSaved = useCallback((next: WorkspaceDoc) => setSaved(next), []);
  return { workspace, settings, setSettings, dirty, setPending, markSaved };
}
