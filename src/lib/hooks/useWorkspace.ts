import { useCallback, useMemo, useState } from "react";
import type { BatchItem, ParsedCurlEntry } from "@/types/batch";
import type { ParsedCurl } from "@/types/curl";
import type { SuiteDesign } from "@/types/design";
import { parseBodyData } from "@/lib/hooks/useEditorState";
import { deriveItemName } from "@/lib/hooks/useBatchEditor";
import { emptySuite } from "@/lib/design/defaults";
import { withoutItems } from "@/lib/design/moves";
import { newId } from "@/lib/design/importDesign";
import { listPlaces } from "@/lib/design/places";
import { renameInFlow, renames } from "@/lib/design/moves";

/** Everything the user works on: the requests in order, and what belongs to all of them. */
export interface WorkspaceDoc {
  items: BatchItem[];
  suite: SuiteDesign;
  /** Which of the suites opened on this page it is: undoing an opened file goes back to the one before it. */
  book?: string;
}

interface Step {
  doc: WorkspaceDoc;
  /** The request the change was made in, so undoing it shows the place it happens. */
  at: string | null;
}

interface State {
  doc: WorkspaceDoc;
  selectedId: string | null;
  past: Step[];
  future: Step[];
}

/** Steps share every untouched part with their neighbours, so a hundred of them cost little. */
const MAX_STEPS = 100;

export function itemFromEntry(entry: ParsedCurlEntry, index: number): BatchItem {
  // Bodies are normalised as the single editor does on load, so every request has the same shape everywhere.
  const parsed = parseBodyData(entry.parsed);
  return {
    id: entry.id ?? newId("r"),
    originalCurl: entry.originalCurl,
    parsed,
    baseline: parsed,
    name: itemTitle(parsed, index),
  };
}

/** The name the user (or the imported file) gave a request, else its method and address. */
export const itemTitle = (parsed: ParsedCurl, index: number): string =>
  parsed.test_design?.name?.trim() || deriveItemName(parsed, index);

/** A request without a name of its own goes by its address, also when that changes. */
export const named = (item: BatchItem, index: number): BatchItem => {
  const name = itemTitle(item.parsed, index);
  return name === item.name ? item : { ...item, name };
};

/** `name`, or `name (2)`, `name (3)`: the first one that no other request has. */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  const base = name.replace(/ \(\d+\)$/, "");
  let n = 2;
  while (taken.has(`${base} (${n})`)) n++;
  return `${base} (${n})`;
}

/** The suite after requests left it: no flow keeps a step or a link of theirs. */
export function dropFromFlows(suite: SuiteDesign, gone: ReadonlySet<string>): SuiteDesign {
  if (!suite.flows.some((f) => f.steps.some((s) => gone.has(s.item)))) return suite;
  const left = new Set(
    suite.flows.flatMap((f) => f.steps.map((s) => s.item).filter((id) => !gone.has(id)))
  );
  return {
    ...suite,
    flows: suite.flows.map((f) => withoutItems(f, left)).filter((f) => f.steps.length > 0),
  };
}

/** Flow links that follow a value renamed in the editor. */
function followFlows(suite: SuiteDesign, id: string, before: ParsedCurl, after: ParsedCurl) {
  if (!suite.flows.some((f) => f.steps.some((s) => s.item === id))) return suite;
  const moves = renames(listPlaces(before), listPlaces(after));
  if (!moves.length) return suite;
  return {
    ...suite,
    flows: suite.flows.map((flow) => {
      const steps = new Set(flow.steps.filter((s) => s.item === id).map((s) => s.id));
      return moves.reduce((f, { from, to }) => renameInFlow(f, steps, from, to), flow);
    }),
  };
}

export function useWorkspace(initial: {
  items: readonly ParsedCurlEntry[];
  suite?: SuiteDesign;
  selectedId?: string | null;
}) {
  const [state, setState] = useState<State>(() => {
    const items = initial.items.map(itemFromEntry);
    const wanted = items.find((i) => i.id === initial.selectedId)?.id;
    return {
      doc: { items, suite: initial.suite ?? emptySuite() },
      selectedId: wanted ?? items[0]?.id ?? null,
      past: [],
      future: [],
    };
  });

  /** Makes one step of undo out of any change; a change that changes nothing makes none. */
  const change = useCallback(
    (
      update: (doc: WorkspaceDoc) => WorkspaceDoc,
      options: { at?: string; select?: string; book?: string } = {}
    ) =>
      setState((prev) => {
        const updated = update(prev.doc);
        if (updated === prev.doc) return prev;
        const { book = prev.doc.book } = options;
        const next = updated.book === book ? updated : { ...updated, book };
        const selectedId = options.select ?? prev.selectedId;
        const items = next.items.map(named);
        const doc = items.some((item, i) => item !== next.items[i]) ? { ...next, items } : next;
        return {
          doc,
          selectedId: stillThere(selectedId, prev.doc.items, doc.items),
          past: [...prev.past, { doc: prev.doc, at: options.at ?? prev.selectedId }].slice(
            -MAX_STEPS
          ),
          future: [],
        };
      }),
    []
  );

  const undo = useCallback(
    () =>
      setState((prev) => {
        const step = prev.past[prev.past.length - 1];
        if (!step) return prev;
        return {
          doc: step.doc,
          selectedId: stillThere(step.at ?? prev.selectedId, prev.doc.items, step.doc.items),
          past: prev.past.slice(0, -1),
          future: [{ doc: prev.doc, at: step.at }, ...prev.future],
        };
      }),
    []
  );

  /** Takes back the change made to `before`, and what came after it: a file that was opened by mistake. */
  const undoTo = useCallback(
    (before: WorkspaceDoc) =>
      setState((prev) => {
        const n = prev.past.findIndex((s) => s.doc === before);
        if (n < 0) return prev;
        const undone = prev.past.slice(n);
        // Redo walks through the same steps again.
        const docs = [...undone.slice(1).map((s) => s.doc), prev.doc];
        return {
          doc: before,
          selectedId: stillThere(undone[0]!.at ?? prev.selectedId, prev.doc.items, before.items),
          past: prev.past.slice(0, n),
          future: [...undone.map((s, i) => ({ doc: docs[i]!, at: s.at })), ...prev.future],
        };
      }),
    []
  );

  /** Puts removed requests back where they were; what was done since stays. */
  const bringBack = useCallback(
    (
      ids: ReadonlySet<string>,
      before: WorkspaceDoc,
      /** The requests as they were shown, with what was typed in them and not saved yet. */
      shown: readonly BatchItem[] = before.items
    ) =>
      setState((prev) => {
        const last = prev.past[prev.past.length - 1];
        const here = new Set(prev.doc.items.map((i) => i.id));
        const gone = before.items.filter((i) => ids.has(i.id) && !here.has(i.id));
        if (!gone.length) return prev;
        const asShown = (item: BatchItem) =>
          (ids.has(item.id)
            ? shown.find((i) => i.id === item.id)
            : prev.doc.items.find((i) => i.id === item.id)) ?? item;
        const same = before.items.every((i) => asShown(i).parsed === i.parsed);
        let doc = same ? before : { ...before, items: before.items.map(asShown) };
        if (last?.doc !== before) {
          const items = [...prev.doc.items];
          for (const item of gone) {
            const above = before.items.slice(0, before.items.indexOf(item)).reverse();
            const at = above.map((a) => items.findIndex((i) => i.id === a.id)).find((i) => i >= 0);
            items.splice((at ?? -1) + 1, 0, asShown(item));
          }
          // The flows get their steps back only when nobody changed them in the meantime.
          const flows =
            JSON.stringify(prev.doc.suite.flows) ===
            JSON.stringify(dropFromFlows(before.suite, ids).flows)
              ? before.suite.flows
              : prev.doc.suite.flows;
          doc = { ...prev.doc, items, suite: { ...prev.doc.suite, flows } };
        }
        const undone = last?.doc === before;
        return {
          doc,
          selectedId: gone[0]!.id,
          past: undone
            ? prev.past.slice(0, -1)
            : [...prev.past, { doc: prev.doc, at: prev.selectedId }].slice(-MAX_STEPS),
          future: undone ? [{ doc: prev.doc, at: last.at }, ...prev.future] : [],
        };
      }),
    []
  );

  const redo = useCallback(
    () =>
      setState((prev) => {
        const step = prev.future[0];
        if (!step) return prev;
        return {
          doc: step.doc,
          selectedId: stillThere(step.at ?? prev.selectedId, prev.doc.items, step.doc.items),
          past: [...prev.past, { doc: prev.doc, at: step.at }],
          future: prev.future.slice(1),
        };
      }),
    []
  );

  const select = useCallback(
    (id: string) =>
      setState((prev) =>
        prev.selectedId !== id && prev.doc.items.some((item) => item.id === id)
          ? { ...prev, selectedId: id }
          : prev
      ),
    []
  );

  /** One request's next working copy. Its flow links follow what was renamed. */
  const setRequest = useCallback(
    (id: string, parsed: ParsedCurl) =>
      change(
        (doc) => {
          const item = doc.items.find((i) => i.id === id);
          if (!item || item.parsed === parsed) return doc;
          return {
            items: doc.items.map((i) => (i.id === id ? { ...i, parsed } : i)),
            suite: followFlows(doc.suite, id, item.parsed, parsed),
          };
        },
        { at: id }
      ),
    [change]
  );

  const setSuite = useCallback(
    (update: (suite: SuiteDesign) => SuiteDesign) =>
      change((doc) => {
        const suite = update(doc.suite);
        return suite === doc.suite ? doc : { ...doc, suite };
      }),
    [change]
  );

  /** New requests go in after the chosen one, and the first of them is shown. */
  const add = useCallback(
    (
      entries: readonly ParsedCurlEntry[],
      flows: SuiteDesign["flows"] = [],
      also: (suite: SuiteDesign) => SuiteDesign = (suite) => suite
    ) => {
      if (!entries.length) return;
      const items = entries.map(itemFromEntry);
      setState((prev) => {
        const taken = new Set(prev.doc.items.map((i) => i.id));
        const fresh = items.map((i) => (taken.has(i.id) ? { ...i, id: newId("r") } : i));
        const at = prev.doc.items.findIndex((i) => i.id === prev.selectedId);
        const list = [...prev.doc.items];
        list.splice(at + 1, 0, ...fresh);
        const suite = flows.length
          ? { ...prev.doc.suite, flows: [...prev.doc.suite.flows, ...flows] }
          : prev.doc.suite;
        return {
          doc: { ...prev.doc, items: list.map(named), suite: also(suite) },
          selectedId: fresh[0]!.id,
          past: [...prev.past, { doc: prev.doc, at: prev.selectedId }].slice(-MAX_STEPS),
          future: [],
        };
      });
    },
    []
  );

  const duplicate = useCallback(
    (id: string, shown?: Pick<WorkspaceDoc["items"][number], "name" | "parsed">) => {
      const copyId = newId("r");
      change(
        (doc) => {
          const index = doc.items.findIndex((i) => i.id === id);
          const item = doc.items[index];
          if (!item) return doc;
          const title = (shown ?? item).name;
          const name = freeName(title, new Set([title, ...doc.items.map((i) => i.name)]));
          // The copy gets what the original shows, a value still being typed included.
          const from = (shown ?? item).parsed;
          const parsed = {
            ...from,
            test_design: { ...from.test_design, name },
          };
          const items = [...doc.items];
          items.splice(index + 1, 0, { ...item, id: copyId, name, parsed, baseline: parsed });
          return { ...doc, items };
        },
        { at: id, select: copyId }
      );
    },
    [change]
  );

  const rename = useCallback(
    (id: string, name: string) =>
      change(
        (doc) => ({
          ...doc,
          items: doc.items.map((i) => {
            if (i.id !== id) return i;
            const { name: _old, ...design } = i.parsed.test_design ?? {};
            const next = { ...design, ...(name.trim() && { name: name.trim() }) };
            return { ...i, parsed: { ...i.parsed, test_design: next } };
          }),
        }),
        { at: id }
      ),
    [change]
  );

  /** Moves a request to a position in the list; the order there is the order in the files. */
  const move = useCallback(
    (id: string, to: number) =>
      change(
        (doc) => {
          const from = doc.items.findIndex((i) => i.id === id);
          const target = Math.max(0, Math.min(doc.items.length - 1, to));
          if (from < 0 || from === target) return doc;
          const items = [...doc.items];
          const [item] = items.splice(from, 1);
          items.splice(target, 0, item!);
          return { ...doc, items };
        },
        { at: id }
      ),
    [change]
  );

  const remove = useCallback(
    (ids: ReadonlySet<string>) =>
      change(
        (doc) => ({
          items: doc.items.filter((i) => !ids.has(i.id)),
          suite: dropFromFlows(doc.suite, ids),
        }),
        { at: [...ids][0] }
      ),
    [change]
  );

  /** Changes several requests in one step of undo. */
  const updateRequests = useCallback(
    (update: (parsed: ParsedCurl, item: BatchItem) => ParsedCurl, ids?: ReadonlySet<string>) =>
      change((doc) => {
        let touched = false;
        const items = doc.items.map((item) => {
          if (ids && !ids.has(item.id)) return item;
          const parsed = update(item.parsed, item);
          if (parsed === item.parsed) return item;
          touched = true;
          return { ...item, parsed };
        });
        return touched ? { ...doc, items } : doc;
      }),
    [change]
  );

  /** Replaces everything, as one step: a file that was opened. */
  const open = useCallback(
    (doc: WorkspaceDoc, book = newId("b")) =>
      change(() => doc, { book, ...(doc.items[0] && { select: doc.items[0].id }) }),
    [change]
  );

  const { doc, selectedId, past, future } = state;
  const selected = useMemo(
    () => doc.items.find((item) => item.id === selectedId),
    [doc.items, selectedId]
  );

  return useMemo(
    () => ({
      doc,
      items: doc.items,
      suite: doc.suite,
      selectedId,
      selected,
      canUndo: past.length > 0,
      canRedo: future.length > 0,
      change,
      undo,
      undoTo,
      bringBack,
      redo,
      select,
      setRequest,
      setSuite,
      add,
      duplicate,
      rename,
      move,
      remove,
      updateRequests,
      open,
    }),
    [
      doc,
      selectedId,
      selected,
      past.length,
      future.length,
      change,
      undo,
      undoTo,
      bringBack,
      redo,
      select,
      setRequest,
      setSuite,
      add,
      duplicate,
      rename,
      move,
      remove,
      updateRequests,
      open,
    ]
  );
}

export type Workspace = ReturnType<typeof useWorkspace>;

/** The chosen request, or its neighbour when it is no longer in the list. */
function stillThere(
  id: string | null,
  before: readonly BatchItem[],
  after: readonly BatchItem[]
): string | null {
  if (id && after.some((i) => i.id === id)) return id;
  const at = before.findIndex((i) => i.id === id);
  return (after[Math.max(0, at)] ?? after[after.length - 1] ?? after[0])?.id ?? null;
}
