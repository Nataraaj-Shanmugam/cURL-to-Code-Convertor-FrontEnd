import { useState, useRef, useCallback, useMemo } from "react";
import type { ParsedCurl } from "@/types/curl";
import { deepEqual } from "@/lib/utils/deepEqual";
import { type FieldPath, toPathId } from "@/lib/utils/fieldPath";
import { normalizeParsedCurl, syncRequestUrl } from "@/lib/utils/requestUrl";
import { isLargeBody } from "@/lib/utils/bodySize";
import { jsonLosesDigits } from "@/lib/codegen/values";

interface EditingState {
  [key: string]: boolean;
}

export interface EditedValues {
  [key: string]: unknown;
}

interface CollapsedState {
  [key: string]: boolean;
}

const MAX_HISTORY = 50;

// History and the working copy use structural sharing: states are never mutated, an edit copies
// only the containers on its path (createDraft in fieldPath.ts), so each history entry shares
// every untouched subtree with its neighbours instead of being a deep copy (FE-PERF-5).

// Load-time normalisation: fill in url/base_url/endpoint/query_params the parser left out (see
// normalizeParsedCurl), and if body data is a JSON string, parse it into an object for node-level
// editing. A body that a JavaScript object would change stays text (jsonLosesDigits: a 20-digit id,
// 10.0 or 1e2, an integer-like key moved first), so the generated code sends it exactly as given. An
// empty input stays empty (the editor shows its empty state).
export const parseBodyData = (data: ParsedCurl | undefined): ParsedCurl => {
  const raw = JSON.parse(JSON.stringify(data || {})) as ParsedCurl;
  const clone = Object.keys(raw).length > 0 ? normalizeParsedCurl(raw) : raw;
  if (typeof clone.data === "string") {
    try {
      const parsed = JSON.parse(clone.data) as unknown;
      if (typeof parsed === "object" && parsed !== null && !jsonLosesDigits(clone.data)) {
        clone.data = parsed as object;
      }
    } catch {
      // Not valid JSON — keep as string
    }
  }
  return clone;
};

// The parser also keeps the body as text in `data_raw`. It is never shown, but it goes along with
// the request, so when the body changes it must change with it (otherwise it keeps stale values, or a
// redacted placeholder that no visible field accounts for). Back at the original body, the original text returns.
const syncDataRaw = (original: ParsedCurl, current: ParsedCurl | undefined, next: ParsedCurl): ParsedCurl => {
  const record = next as unknown as Record<string, unknown>;
  if (typeof record.data_raw !== "string") return next;
  if (current && deepEqual(current.data, next.data)) return next;
  const originalRaw = (original as unknown as Record<string, unknown>).data_raw;
  let raw: string | null;
  if (deepEqual(original.data, next.data) && typeof originalRaw === "string") raw = originalRaw;
  else if (typeof next.data === "string") raw = next.data;
  else raw = next.data === undefined || next.data === null ? null : JSON.stringify(next.data);
  return { ...next, data_raw: raw } as unknown as ParsedCurl;
};

export const useEditorState = (initialData: ParsedCurl | undefined) => {
  // Both sides are normalised the same way at load. The original used to keep the raw JSON-string
  // body while the working copy held the parsed object, so an untouched body looked "modified"
  // in the diff and Reset restored the raw string.
  const [originalParsed] = useState<ParsedCurl>(() => parseBodyData(initialData));
  // A new top-level object over the same (immutable) subtrees: the working copy is a distinct
  // value, and an untouched section compares equal to the original by identity.
  const [parsed, setParsedInternal] = useState<ParsedCurl>(() => ({ ...originalParsed }));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<EditingState>({});
  const [editedValues, setEditedValues] = useState<EditedValues>({});
  const [bodyCollapsed, setBodyCollapsed] = useState<CollapsedState>({});
  // Whether a body node without an entry in bodyCollapsed is collapsed. Large bodies start
  // collapsed, so a 2000-node body does not mount 2000 rows (FE-PERF-1/2); Expand/Collapse All
  // flip it instead of listing every path.
  const [initialBodyCollapsed] = useState(() => isLargeBody(originalParsed.data));
  const [bodyCollapsedDefault, setBodyCollapsedDefault] = useState(initialBodyCollapsed);
  const bodyCollapsedDefaultRef = useRef(bodyCollapsedDefault);
  bodyCollapsedDefaultRef.current = bodyCollapsedDefault;
  // The toggle shows the action it will take: "Collapse all" while the body is expanded.
  const [allExpanded, setAllExpanded] = useState(!initialBodyCollapsed);

  // Undo/redo history stored in refs to avoid stale-closure issues
  const historyRef = useRef<ParsedCurl[]>([parsed]);
  const historyIndexRef = useRef(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  // True when the working copy differs from the normalised original. Undoing or reverting back to
  // the original makes it false again.
  const isDirty = useMemo(() => !deepEqual(parsed, originalParsed), [parsed, originalParsed]);

  const syncHistoryFlags = () => {
    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
  };

  // Call this instead of setParsedInternal when the change should be undoable. Every edit goes
  // through here, so this is where url and base_url/endpoint/query_params are kept in sync.
  const setParsed = useCallback((nextState: ParsedCurl) => {
    const current = historyRef.current[historyIndexRef.current];
    const newState = syncDataRaw(originalParsed, current, current ? syncRequestUrl(current, nextState) : nextState);
    historyRef.current = historyRef.current.slice(0, historyIndexRef.current + 1);
    historyRef.current.push(newState);
    if (historyRef.current.length > MAX_HISTORY) {
      historyRef.current = historyRef.current.slice(-MAX_HISTORY);
    }
    historyIndexRef.current = historyRef.current.length - 1;
    setParsedInternal(newState);
    syncHistoryFlags();
  }, [originalParsed]);

  /** What `setParsed(next)` would store, without storing it: a value typed in an open box, not saved yet. */
  const settle = useCallback(
    (next: ParsedCurl) => syncDataRaw(originalParsed, parsed, syncRequestUrl(parsed, next)),
    [originalParsed, parsed],
  );

  const undo = useCallback(() => {
    if (historyIndexRef.current > 0) {
      historyIndexRef.current--;
      const prev = historyRef.current[historyIndexRef.current];
      if (prev) setParsedInternal(prev);
      syncHistoryFlags();
    }
  }, []);

  const redo = useCallback(() => {
    if (historyIndexRef.current < historyRef.current.length - 1) {
      historyIndexRef.current++;
      const next = historyRef.current[historyIndexRef.current];
      if (next) setParsedInternal(next);
      syncHistoryFlags();
    }
  }, []);

  // Reset clears history — it's an intentional full revert
  const resetParsed = useCallback((newState: ParsedCurl) => {
    historyRef.current = [newState];
    historyIndexRef.current = 0;
    setParsedInternal(newState);
    syncHistoryFlags();
  }, []);

  // Per-field state is keyed by the escaped path id (see fieldPath.ts); callers may pass either form.
  const toggleSelect = useCallback((path: FieldPath) => {
    const id = toPathId(path);
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleEditChange = useCallback((path: FieldPath, value: unknown) => {
    const id = toPathId(path);
    setEditedValues(prev => ({ ...prev, [id]: value }));
  }, []);

  const toggleBodyCollapse = useCallback((path: FieldPath) => {
    const id = toPathId(path);
    setBodyCollapsed(prev => ({ ...prev, [id]: !(prev[id] ?? bodyCollapsedDefaultRef.current) }));
  }, []);

  return {
    originalParsed,
    parsed,
    isDirty,
    setParsed,
    settle,
    resetParsed,
    undo,
    redo,
    canUndo,
    canRedo,
    selected,
    setSelected,
    editing,
    setEditing,
    editedValues,
    setEditedValues,
    bodyCollapsed,
    setBodyCollapsed,
    bodyCollapsedDefault,
    setBodyCollapsedDefault,
    initialBodyCollapsed,
    allExpanded,
    setAllExpanded,
    toggleSelect,
    handleEditChange,
    toggleBodyCollapse,
  };
};
