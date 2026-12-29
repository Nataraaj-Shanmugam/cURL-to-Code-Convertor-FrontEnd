import { createContext, useCallback, useContext, useRef, useSyncExternalStore } from "react";
import type { ParsedCurl } from "@/types/curl";
import { chosenSecretValues } from "@/lib/design/setValue";
import { valueSource } from "@/lib/design/sources";
import type { FieldPath } from "@/lib/utils/fieldPath";

// Shared callbacks injected by ParsedCurlEditor and consumed by sub-components.
// Using context avoids threading 10+ props through multiple levels.
//
// The context value itself never changes while the editor is mounted: the callbacks are stable
// and the per-field state (editing, edited values, selection, collapsed nodes) is read through
// `useEditorSelector`, which re-renders only the rows whose selected slice changed. Putting that
// state in the context value re-rendered every field on each keystroke (FE-PERF-2).

export interface EditorRowState {
  editing: Record<string, boolean>;
  editedValues: Record<string, unknown>;
  selected: Set<string>;
  bodyCollapsed: Record<string, boolean>;
  /** Collapsed state of a body node that has no entry in `bodyCollapsed`. */
  bodyCollapsedDefault: boolean;
  /** The request; only read by rows of a suite, for where their values come from. */
  parsed?: ParsedCurl;
}

export interface EditorStore {
  getState: () => EditorRowState;
  subscribe: (listener: () => void) => () => void;
}

/**
 * A tiny external store: ParsedCurlEditor replaces its state while rendering (silently, so rows
 * rendered in the same pass read fresh values) and notifies subscribers from a layout effect.
 */
export const createEditorStore = (
  initial: EditorRowState,
): EditorStore & { replace: (next: EditorRowState) => void; notify: () => void } => {
  let state = initial;
  let notified = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    replace: next => {
      state = next;
    },
    notify: () => {
      if (notified === state) return;
      notified = state;
      listeners.forEach(l => l());
    },
  };
};

export interface EditorCallbacks {
  store: EditorStore;
  // Paths are escaped path ids or segment arrays (see fieldPath.ts); state records are keyed by id.
  toggleSelect: (path: FieldPath) => void;
  /** Opens a value for editing, or saves it when it is open. */
  toggleEdit: (path: FieldPath, value: unknown) => void;
  /** Closes an open value without saving what was typed. */
  cancelEdit: (path: FieldPath) => void;
  handleEditChange: (path: FieldPath, value: unknown) => void;
  deleteSingle: (path: FieldPath) => void;
  toggleBodyCollapse: (path: FieldPath) => void;
  handleAddEntry: (section: string) => void;
  handleBodyExpandCollapseAll: () => void;
  hasActiveFlags: (v: unknown) => boolean;
  getActiveFlags: (v: unknown) => string[];
  hasValidData: (v: unknown) => boolean;
  requestConfirm: (action: { type: "reset" } | { type: "deleteSection"; key: string }) => void;
  /** Opens "where this value comes from"; absent where the editor stands alone. */
  openSource?: (path: FieldPath) => void;
}

export const EditorContext = createContext<EditorCallbacks | null>(null);

export const useEditorContext = (): EditorCallbacks => {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useEditorContext must be used within EditorContext.Provider");
  return ctx;
};

/**
 * Reads one slice of the row state. The selector must return a primitive or a reference taken
 * from the state as is (e.g. `s.editedValues[path]`), so unchanged slices compare equal.
 */
export function useEditorSelector<T>(selector: (state: EditorRowState) => T): T {
  const { store } = useEditorContext();
  const getSnapshot = useCallback(() => selector(store.getState()), [store, selector]);
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

/** The per-field state one row needs, keyed by its path id. */
export function useFieldState(path: string) {
  const isEditing = useEditorSelector(useCallback(s => Boolean(s.editing[path]), [path]));
  const editedValue = useEditorSelector(useCallback(s => s.editedValues[path], [path]));
  const isSelected = useEditorSelector(useCallback(s => s.selected.has(path), [path]));
  const isCollapsed = useEditorSelector(
    useCallback(s => s.bodyCollapsed[path] ?? s.bodyCollapsedDefault, [path]),
  );
  return { isEditing, editedValue, isSelected, isCollapsed };
}

const NONE: readonly string[] = [];

/** The values the user keeps in a variable, for a row that repeats them: the address holds the query and the path. */
export function useChosenValues(wanted: boolean): readonly string[] {
  const last = useRef<{ parsed?: ParsedCurl; value: readonly string[] }>();
  return useEditorSelector(
    useCallback(
      ({ parsed }) => {
        if (!wanted || !parsed) return NONE;
        if (last.current?.parsed === parsed) return last.current.value;
        const next = chosenSecretValues(parsed);
        const same = last.current && last.current.value.join("\n") === next.join("\n");
        last.current = { parsed, value: same ? last.current!.value : next.length ? next : NONE };
        return last.current.value;
      },
      [wanted]
    )
  );
}

/**
 * Where the value of a row comes from in the tests: "Setting HOST", a secret the user chose, or the variable that holds
 * a value that was left out of a saved copy.
 */
export function useValueSource(path: string): ReturnType<typeof valueSource> {
  const last = useRef<{ parsed?: ParsedCurl; value: ReturnType<typeof valueSource> }>();
  return useEditorSelector(
    useCallback(
      ({ parsed }) => {
        const known = last.current;
        if (known && known.parsed === parsed) return known.value;
        const next = parsed ? valueSource(parsed, path) : null;
        const same = known && JSON.stringify(known.value) === JSON.stringify(next);
        last.current = { parsed, value: same ? known.value : next };
        return last.current.value;
      },
      [path]
    )
  );
}
