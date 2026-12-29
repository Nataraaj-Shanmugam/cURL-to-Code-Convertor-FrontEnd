import { useLayoutEffect, useCallback, useMemo } from "react";
import type { ParsedCurl } from "@/types/curl";
import { jsonLosesDigits } from "@/lib/codegen/values";
import { parseBodyData, useEditorState, type EditorControl } from "./useEditorState";
import { useSectionManager, VALID_SECTIONS, getParsedField } from "./useSectionManager";
import { deepEqual } from "@/lib/utils/deepEqual";
import {
  type FieldPath,
  compareForDeletion,
  createDraft,
  decodePath,
  deleteAtPath,
  encodePath,
  getAtPath,
  hasPath,
  isSafePath,
  setAtPath,
  toPathId,
  toSegments,
} from "@/lib/utils/fieldPath";

export { VALID_SECTIONS, getParsedField };

/**
 * After a delete, a section left with no entries (the last header, the last query parameter…) is removed rather
 * than shown empty. The body (`data`) is kept: an empty JSON object can be the body the user wants to send.
 * Returns the keys removed from `root`, which the caller has already copied.
 */
export const pruneEmptySections = (root: ParsedCurl, keys: Iterable<string>): string[] => {
  const record = root as unknown as Record<string, unknown>;
  const removed: string[] = [];
  for (const key of new Set(keys)) {
    if (!(key in VALID_SECTIONS)) continue;
    const value = record[key];
    const empty = Array.isArray(value)
      ? value.length === 0
      : !!value && typeof value === "object" && Object.keys(value).length === 0;
    if (!empty) continue;
    delete record[key];
    removed.push(key);
  }
  return removed;
};

// ── helpers ──────────────────────────────────────────────────────────────────

const isMeaningfulValue = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false || value === 0) return false;
  if (typeof value === "string" && value.trim() === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.length === 0) return false;
    return keys.some(k => isMeaningfulValue(obj[k]));
  }
  return true;
};

const hasValidData = (data: unknown): boolean => {
  if (!data) return false;
  if (typeof data !== "object") return false;
  if (Array.isArray(data)) return data.length > 0;
  const entries = Object.entries(data as Record<string, unknown>);
  if (entries.length === 0) return false;
  return entries.some(([, value]) => isMeaningfulValue(value));
};

const hasActiveFlags = (flagsObj: unknown): boolean => {
  if (!flagsObj || typeof flagsObj !== "object") return false;
  return Object.values(flagsObj as Record<string, unknown>).some(val => val === true);
};

const getActiveFlags = (flagsObj: unknown): string[] => {
  if (!flagsObj || typeof flagsObj !== "object") return [];
  return Object.entries(flagsObj as Record<string, unknown>)
    .filter(([, val]) => val === true)
    .map(([key]) => key);
};

/**
 * The value a box's text stands for. The input always yields text. Only a field that held a JSON value (number,
 * boolean, null, object, array) is parsed back; a string stays a string, so "123", "true" or a 20-digit id keep
 * their type and precision. `invalid` is set when an object's or list's text is not JSON.
 */
const readEdit = (edited: unknown, stored: unknown): { value: unknown; invalid: boolean } => {
  if (typeof edited !== "string" || typeof stored === "string") return { value: edited, invalid: false };
  try {
    return { value: JSON.parse(edited) as unknown, invalid: false };
  } catch {
    return { value: edited, invalid: typeof stored === "object" && stored !== null };
  }
};

const bodyKind = (text: string): [NonNullable<ParsedCurl["data_type"]>, string] => {
  if (/^[[{]/.test(text)) return ["json", "application/json"];
  if (text.startsWith("<")) return ["raw", "application/xml"];
  if (/^[^\s=&]+=/.test(text)) return ["form-urlencoded", "application/x-www-form-urlencoded"];
  return ["raw", "text/plain"];
};

// ── hook ─────────────────────────────────────────────────────────────────────

export const useParsedCurlEditor = (initialData: ParsedCurl | undefined, control?: EditorControl) => {
  const editorState = useEditorState(initialData, control);
  const {
    originalParsed,
    parsed,
    isDirty: hasCommittedChanges,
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
  } = editorState;

  // A value typed into an open field editor but not saved yet also counts as an unsaved change,
  // so the leave/unload guard does not drop it silently (QF-22).
  const hasPendingEdits = useMemo(
    () =>
      Object.keys(editing).some(
        id => editing[id] && id in editedValues && !deepEqual(editedValues[id], getAtPath(parsed, decodePath(id))),
      ),
    [editing, editedValues, parsed],
  );
  // In a suite the owner knows what changed; the editor adds only what is typed and not saved yet.
  const isDirty = (!control && hasCommittedChanges) || hasPendingEdits;

  // The request with those values in it. The code (live, generated, exported) is made from this one, so a value
  // typed but not saved is never left out of it in silence. JSON that doesn't parse yet is left as it was.
  const parsedWithEdits = useMemo(() => {
    if (!hasPendingEdits) return parsed;
    const draft = createDraft(parsed);
    let changed = false;
    Object.keys(editing)
      .filter(id => editing[id] && id in editedValues)
      .map(id => ({ id, segments: decodePath(id) }))
      .sort((a, b) => a.segments.length - b.segments.length)
      .forEach(({ id, segments }) => {
        if (!hasPath(draft.root, segments)) return;
        const stored = getAtPath(draft.root, segments);
        const edited = editedValues[id];
        const { value, invalid } = readEdit(edited, stored);
        if (invalid || deepEqual(value, stored)) return;
        if (typeof stored === "object" && typeof edited === "string" && jsonLosesDigits(edited)) return;
        draft.prepare(segments);
        if (setAtPath(draft.root, segments, value)) changed = true;
      });
    return changed ? settle(draft.root) : parsed;
  }, [hasPendingEdits, parsed, editing, editedValues, settle]);

  const sectionManager = useSectionManager(parsed, setParsed, hasActiveFlags, hasValidData);
  const {
    openSections,
    setOpenSections,
    showAddDialog,
    setShowAddDialog,
    addDialogSection,
    newKey,
    setNewKey,
    newValue,
    setNewValue,
    duplicateKey,
    addEntryError,
    showNewSectionDialog,
    setShowNewSectionDialog,
    newSectionName,
    setNewSectionName,
    computeOpenSections,
    getMissingSections,
    deleteSection,
    handleAddEntry,
    saveNewEntry,
    handleAddSection,
    saveNewSection,
  } = sectionManager;

  /** Drops removed sections from the open list too; a section stays visible while it is open. */
  const closeSections = useCallback(
    (keys: string[]) => {
      if (keys.length) setOpenSections(prev => prev.filter(s => !keys.includes(s)));
    },
    [setOpenSections],
  );

  // Initialize open sections on mount, before the first paint: opening them after it moved the
  // whole editor down (layout shift, FE-PERF-4).
  useLayoutEffect(() => {
    setOpenSections(computeOpenSections(parsed));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── actions ────────────────────────────────────────────────────────────────

  const handleReset = useCallback(() => {
    // States are immutable (see useEditorState), so the original's subtrees can be shared.
    const resetState = { ...originalParsed };
    resetParsed(resetState);
    setOpenSections(computeOpenSections(resetState));
    setSelected(new Set());
    setEditing({});
    setEditedValues({});
    setBodyCollapsed({});
    setBodyCollapsedDefault(initialBodyCollapsed);
    setAllExpanded(!initialBodyCollapsed);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originalParsed, resetParsed, computeOpenSections]);

  const toggleEdit = useCallback(
    async (path: FieldPath, currentValue: unknown) => {
      const segments = toSegments(path);
      const id = encodePath(segments);
      if (!editing[id]) {
        setEditing({ ...editing, [id]: true });
        // Nothing typed yet: the box shows the stored value, also when Undo changes it, and counts as no edit.
        setEditedValues(prev => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        return;
      }

      const closeEditor = () => {
        const newEditing = { ...editing };
        delete newEditing[id];
        setEditing(newEditing);
      };

      if (!hasPath(parsed, segments)) {
        closeEditor();
        return;
      }
      const stored = getAtPath(parsed, segments);
      const finalValue = readEdit(id in editedValues ? editedValues[id] : currentValue, stored).value;

      if (deepEqual(finalValue, stored)) {
        closeEditor();
        return;
      }
      const draft = createDraft(parsed);
      draft.prepare(segments);
      const newParsed = draft.root;
      if (!setAtPath(newParsed, segments, finalValue)) {
        closeEditor();
        return;
      }

      setParsed(newParsed);
      // An editor left open inside this value would come back with its old text and undo what was just saved.
      const others = Object.entries(editing).filter(([other]) => other !== id && !other.startsWith(`${id}.`));
      setEditing(Object.fromEntries(others));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editing, editedValues, parsed, setParsed],
  );

  /** Closes an open value without saving what was typed. */
  const cancelEdit = useCallback(
    (path: FieldPath) => {
      const id = toPathId(path);
      const without = <T,>(record: Record<string, T>): Record<string, T> => {
        const next = { ...record };
        delete next[id];
        return next;
      };
      setEditing(without);
      setEditedValues(without);
    },
    [setEditing, setEditedValues],
  );

  const deleteSelected = useCallback(() => {
    if (selected.size === 0) return;
    const draft = createDraft(parsed);
    const newParsed = draft.root;
    let changed = false;
    [...selected]
      .map(decodePath)
      .sort(compareForDeletion)
      .forEach(segments => {
        draft.prepare(segments);
        if (deleteAtPath(newParsed, segments)) changed = true;
      });
    if (changed) {
      const sections = [...selected].map(id => String(decodePath(id)[0]));
      closeSections(pruneEmptySections(newParsed, sections));
      setParsed(newParsed);
    }
    setSelected(new Set());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, parsed, setParsed]);

  const deleteSingle = useCallback(
    (path: FieldPath) => {
      const segments = toSegments(path);
      const id = encodePath(segments);
      const draft = createDraft(parsed);
      draft.prepare(segments);
      const newParsed = draft.root;
      if (deleteAtPath(newParsed, segments)) {
        if (segments.length > 1) closeSections(pruneEmptySections(newParsed, [String(segments[0])]));
        setParsed(newParsed);
      }
      // Splicing an array item shifts its siblings' ids, so open editors and selections under that
      // array are dropped too; otherwise only those at or under the deleted path.
      const parentSegments = segments.slice(0, -1);
      const scope =
        parentSegments.length > 0 && Array.isArray(getAtPath(parsed, parentSegments))
          ? encodePath(parentSegments)
          : id;
      const inScope = (key: string) => key === scope || key.startsWith(`${scope}.`);
      setSelected(prev => new Set([...prev].filter(key => !inScope(toPathId(key)))));
      setEditing(prev => {
        const next = { ...prev };
        Object.keys(next).forEach(key => {
          if (inScope(key)) delete next[key];
        });
        return next;
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parsed, setParsed],
  );

  const exportData = useCallback(() => {
    const blob = new Blob([JSON.stringify(parsed, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "parsed-curl-edited.json";
    link.click();
    URL.revokeObjectURL(url);
  }, [parsed]);

  // Collapse All / Expand All change the default for every node and drop per-node overrides, so
  // neither walks the body (it can hold hundreds of thousands of nodes).
  // Collapsing also marks the top-level containers explicitly (a handful of entries).
  const handleBodyExpandCollapseAll = useCallback(() => {
    const collapsing = allExpanded;
    const data = parsed.data;
    const topLevel: Record<string, boolean> = {};
    if (collapsing && typeof data === "object" && data !== null) {
      Object.entries(data as Record<string, unknown>).forEach(([key, value]) => {
        if (typeof value === "object" && value !== null) topLevel[encodePath(["data", key])] = true;
      });
    }
    setBodyCollapsed(topLevel);
    setBodyCollapsedDefault(collapsing);
    setAllExpanded(prev => !prev);
  }, [allExpanded, parsed.data, setBodyCollapsed, setBodyCollapsedDefault, setAllExpanded]);

  /**
   * Add Section > Request Body: a JSON body becomes the tree, anything else stays text. The Content-Type header
   * the server needs to read it is added when the request has none, as the parser does for `-d`.
   */
  const addBody = useCallback(
    (text: string) => {
      if (!text.trim()) return;
      const headers = parsed.headers ?? {};
      const addType = !Object.keys(headers).some(name => name.toLowerCase() === "content-type");
      const [dataType, contentType] = bodyKind(text.trim());
      setParsed({
        ...parsed,
        data: parseBodyData({ ...parsed, data: text }).data,
        data_type: dataType,
        ...(addType ? { headers: { ...headers, "Content-Type": contentType } } : {}),
      });
      setOpenSections(prev => [...new Set([...prev, "data", ...(addType ? ["headers"] : [])])]);
    },
    [parsed, setParsed, setOpenSections],
  );

  // Replace the whole body (the raw-JSON view of a very large body). Undoable like any edit.
  const replaceBody = useCallback(
    (value: unknown) => {
      if (deepEqual(value, parsed.data)) return;
      setParsed({ ...parsed, data: value as ParsedCurl["data"] });
    },
    [parsed, setParsed],
  );

  // Revert a single field to its original value. `path` is an escaped path (as produced by the
  // diff engine) or its segments.
  const revertField = useCallback((path: FieldPath) => {
    const segments = toSegments(path);
    if (!isSafePath(segments)) return;
    const draft = createDraft(parsed);
    draft.prepare(segments);
    const clone = draft.root;
    const ok = hasPath(originalParsed, segments)
      ? setAtPath(clone, segments, getAtPath(originalParsed, segments), originalParsed)
      : deleteAtPath(clone, segments);
    if (ok && !deepEqual(clone, parsed)) setParsed(clone);
  }, [originalParsed, parsed, setParsed]);

  return {
    // State
    originalParsed,
    parsed,
    setParsed,
    parsedWithEdits,
    isDirty,
    selected,
    editing,
    editedValues,
    showAddDialog,
    addDialogSection,
    newKey,
    newValue,
    duplicateKey,
    addEntryError,
    showNewSectionDialog,
    newSectionName,
    openSections,
    bodyCollapsed,
    bodyCollapsedDefault,
    allExpanded,
    canUndo,
    canRedo,

    // Setters
    setNewKey,
    setNewValue,
    setShowAddDialog,
    setShowNewSectionDialog,
    setNewSectionName,
    setOpenSections,
    setSelected,

    // Actions
    handleReset,
    undo,
    redo,
    revertField,
    replaceBody,
    deleteSection,
    toggleSelect,
    toggleEdit,
    cancelEdit,
    addBody,
    deleteSelected,
    deleteSingle,
    handleEditChange,
    exportData,
    handleAddEntry,
    saveNewEntry,
    handleAddSection,
    saveNewSection,
    toggleBodyCollapse,
    handleBodyExpandCollapseAll,

    // Helpers
    hasValidData,
    hasActiveFlags,
    getActiveFlags,
    getMissingSections,
  };
};
