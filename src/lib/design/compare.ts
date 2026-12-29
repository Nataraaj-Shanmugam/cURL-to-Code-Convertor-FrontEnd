/** What a new version of the API changes in a suite: its requests matched up, field by field, with what each touches. */
import type { ParsedCurl } from "@/types/curl";
import type { CaseField, Place, SuiteDesign } from "@/types/design";
import type { BatchItem } from "@/types/batch";
import { matchOperation, type SpecOperation } from "./spec";
import { EMPTY_TABLE } from "./cases";
import { newId } from "./importDesign";
import { parkMissing, renameInFlow, renamePlace, touches } from "./moves";
import { listPlaces, placePath, type PlaceInfo } from "./places";

export type FieldChange =
  | { kind: "gone"; place: Place; cases: number; checks: number; renamedTo?: Place }
  | { kind: "new"; place: Place; required: boolean }
  | { kind: "type"; place: Place; from: string; to: string }
  | { kind: "value"; place: Place };

export type RequestChange =
  | { kind: "same"; item: string; name: string }
  /** Only sample values differ. */
  | { kind: "values"; item: string; name: string; next: ParsedCurl; fields: FieldChange[] }
  | {
      kind: "changed";
      item: string;
      name: string;
      next: ParsedCurl;
      fields: FieldChange[];
      path?: string;
    }
  | { kind: "gone"; item: string; name: string }
  | { kind: "added"; name: string; next: ParsedCurl; originalCurl: string }
  /** More than one request fits, so the user says which. */
  | { kind: "doubt"; item: string; name: string; options: Array<{ name: string; index: number }> };

export interface Comparison {
  changes: RequestChange[];
  /** "/v1" to "/v2" in every address: one change, not forty. */
  version: { from: string; to: string } | null;
  /** Nothing in common: probably another API. */
  different: boolean;
}

export interface Incoming {
  name: string;
  parsed: ParsedCurl;
  originalCurl: string;
}

const VERSION = /^v\d+(\.\d+)*$/i;
const parts = (parsed: ParsedCurl): string[] =>
  (parsed.path_template || parsed.endpoint || "/").split("/").filter(Boolean);

const isId = (part: string) =>
  /^\{.*\}$|^\d+$|^[0-9a-f]{8}-[0-9a-f-]{27}$|^[0-9a-f]{24,}$/i.test(part);

/** The address with its version and its IDs left open: GET /{v}/accounts/{}. */
const pattern = (parsed: ParsedCurl): string =>
  `${parsed.method.toUpperCase()} /${parts(parsed)
    .map((p) => (VERSION.test(p) ? "{v}" : isId(p) ? "{}" : p))
    .join("/")}`;

const versionOf = (parsed: ParsedCurl): string | null =>
  parts(parsed).find((p) => VERSION.test(p)) ?? null;

export function compareSuites(
  items: readonly BatchItem[],
  incoming: readonly Incoming[]
): Comparison {
  const left = incoming.map((_, i) => i);
  const take = (i: number) => left.splice(left.indexOf(i), 1);
  const changes: RequestChange[] = [];
  const pairs: Array<{ item: BatchItem; next: Incoming }> = [];
  const open: BatchItem[] = [];
  for (const item of items) {
    const key = pattern(item.parsed);
    const fits = left.filter((i) => pattern(incoming[i]!.parsed) === key);
    const named = fits.filter((i) => incoming[i]!.name === item.name);
    const pick = named.length === 1 ? named[0] : fits.length === 1 ? fits[0] : undefined;
    if (pick !== undefined) {
      pairs.push({ item, next: incoming[pick]! });
      take(pick);
    } else open.push(item);
  }
  for (const item of open) {
    const fits = left.filter((i) => pattern(incoming[i]!.parsed) === pattern(item.parsed));
    // Several alike in the same number and order on both sides: the order decides.
    const byName = left.filter(
      (i) => incoming[i]!.name === item.name && incoming[i]!.parsed.method === item.parsed.method
    );
    if (fits.length > 1)
      changes.push({
        kind: "doubt",
        item: item.id,
        name: item.name,
        options: fits.map((index) => ({ name: incoming[index]!.name, index })),
      });
    else if (byName.length === 1) {
      pairs.push({ item, next: incoming[byName[0]!]! });
      take(byName[0]!);
    } else changes.push({ kind: "gone", item: item.id, name: item.name });
  }
  const versions = new Set(
    pairs.map(({ item, next }) => {
      const [from, to] = [versionOf(item.parsed), versionOf(next.parsed)];
      return from && to && from !== to ? `${from} ${to}` : "";
    })
  );
  versions.delete("");
  const [only] = versions;
  const version =
    versions.size === 1 ? { from: only!.split(" ")[0]!, to: only!.split(" ")[1]! } : null;

  const doubted = new Set(
    changes.flatMap((c) => (c.kind === "doubt" ? c.options.map((o) => o.index) : []))
  );
  const matched = pairs.map(({ item, next }) => compareRequest(item, next.parsed, !!version));
  return {
    changes: [
      ...matched.filter((c) => c.kind === "changed"),
      ...changes,
      ...left
        .filter((i) => !doubted.has(i))
        .map((i): RequestChange => ({
          kind: "added",
          name: incoming[i]!.name,
          next: incoming[i]!.parsed,
          originalCurl: incoming[i]!.originalCurl,
        })),
      ...matched.filter((c) => c.kind !== "changed"),
    ],
    version,
    different: items.length > 0 && !pairs.length && !doubted.size,
  };
}

export function compareRequest(
  item: BatchItem,
  next: ParsedCurl,
  versionKnown = false
): RequestChange {
  const before = listPlaces(item.parsed);
  const after = listPlaces(next);
  const now = new Map(after.map((p) => [p.place, p]));
  const then = new Map(before.map((p) => [p.place, p]));
  const design = item.parsed.test_design;
  const spec = next.test_design?.spec;
  const required = new Set((spec?.fields ?? []).filter((f) => f.required).map((f) => f.place));
  const isPart = (p: PlaceInfo) => p.place !== "" && !/\/\d+(\/|$)/.test(p.place);
  const gone = before.filter((p) => isPart(p) && !now.has(p.place));
  const come = after.filter((p) => isPart(p) && !then.has(p.place));
  const fields: FieldChange[] = [];
  const top = (list: PlaceInfo[]) =>
    list.filter((p) => !list.some((o) => o !== p && p.place.startsWith(`${o.place}/`)));
  const taken = new Set<Place>();
  for (const p of top(gone)) {
    const sameSpot = top(come).filter(
      (c) => !taken.has(c.place) && c.kind === p.kind && c.type === p.type && c.parent === p.parent
    );
    const rename =
      sameSpot.length === 1 &&
      top(gone).filter((g) => g.type === p.type && g.parent === p.parent && g.kind === p.kind)
        .length === 1
        ? sameSpot[0]!.place
        : sameSpot.find((c) => c.json === p.json)?.place;
    if (rename) taken.add(rename);
    fields.push({
      kind: "gone",
      place: p.place,
      ...touches(design, p.place),
      ...(rename && { renamedTo: rename }),
    });
  }
  for (const p of top(come))
    fields.push({ kind: "new", place: p.place, required: required.has(p.place) });
  let values = 0;
  for (const p of before) {
    const c = now.get(p.place);
    if (!c || !isPart(p)) continue;
    if (c.type !== p.type && p.type !== "null" && c.type !== "null")
      fields.push({ kind: "type", place: p.place, from: p.type, to: c.type });
    else if (c.type !== "object" && c.type !== "list" && c.json !== p.json && !p.secret) {
      fields.push({ kind: "value", place: p.place });
      values++;
    }
  }
  const real = fields.length - values;
  const path =
    item.parsed.method !== next.method ||
    fixedPath(item.parsed, versionKnown) !== fixedPath(next, versionKnown)
      ? `${next.method} ${next.path_template || next.endpoint}`
      : undefined;
  if (real || path)
    return { kind: "changed", item: item.id, name: item.name, next, fields, ...(path && { path }) };
  if (values) return { kind: "values", item: item.id, name: item.name, next, fields };
  return { kind: "same", item: item.id, name: item.name };
}

const fixedPath = (parsed: ParsedCurl, versionKnown: boolean) =>
  parts(parsed)
    .map((p) => (versionKnown && VERSION.test(p) ? "{v}" : isId(p) ? "{}" : p))
    .join("/");

/** Turns an OpenAPI file into the incoming side for the requests it documents. */
export function matchSpec(
  items: readonly BatchItem[],
  operations: readonly SpecOperation[]
): Map<string, SpecOperation> {
  return new Map(
    items.flatMap((item) => {
      const op = matchOperation(item.parsed, operations);
      return op ? [[item.id, op] as const] : [];
    })
  );
}

export const describeField = (change: FieldChange): string => {
  const name = placePath(change.place);
  switch (change.kind) {
    case "gone": {
      const uses = [
        change.cases && `${change.cases} ${change.cases === 1 ? "case value" : "case values"}`,
        change.checks && `${change.checks} ${change.checks === 1 ? "check" : "checks"}`,
      ].filter(Boolean);
      return change.renamedTo
        ? `${name} is now ${placePath(change.renamedTo)}`
        : `${name} is gone${uses.length ? `: ${uses.join(", ")} set aside` : ""}`;
    }
    case "new":
      return `${name} is new${change.required ? " and required" : ""}`;
    case "type":
      return `${name} was ${change.from} and is now ${change.to}`;
    case "value":
      return `${name} has another sample value`;
  }
};

export interface Accepted {
  /** Requests to bring up to date, with the renames the user kept. */
  update: ReadonlyMap<string, ReadonlySet<Place>>;
  /** New requests to add, by their place in `changes`. */
  add: ReadonlySet<number>;
  /** Requests to set aside: they leave the suite. */
  remove: ReadonlySet<string>;
}

/** The suite with the accepted changes: new requests' values with the old design moved over. */
export function applyComparison(
  items: readonly BatchItem[],
  suite: SuiteDesign,
  comparison: Comparison,
  accepted: Accepted
): { items: BatchItem[]; suite: SuiteDesign } {
  let flows = suite.flows;
  const byItem = new Map(
    comparison.changes.flatMap((c) => ("item" in c ? [[c.item, c] as const] : []))
  );
  const out = items.map((item) => {
    // Set aside like a field that is gone: kept with its cases, and out of the code.
    if (accepted.remove.has(item.id))
      return {
        ...item,
        parsed: { ...item.parsed, test_design: { ...item.parsed.test_design, off: true } },
      };
    const change = byItem.get(item.id);
    const kept = accepted.update.get(item.id);
    if (!kept || !change || (change.kind !== "changed" && change.kind !== "values")) return item;
    let design = item.parsed.test_design ?? {};
    for (const field of change.fields) {
      if (field.kind !== "gone" || !field.renamedTo || !kept.has(field.place)) continue;
      design = renamePlace(design, field.place, field.renamedTo);
      flows = flows.map((flow) =>
        renameInFlow(
          flow,
          new Set(flow.steps.filter((s) => s.item === item.id).map((s) => s.id)),
          field.place,
          field.renamedTo!
        )
      );
    }
    const after = listPlaces(change.next).map((p) => p.place);
    const here = new Set(after);
    const gone = new Set(
      listPlaces(item.parsed)
        .map((p) => p.place)
        .filter((p) => !here.has(p))
    );
    design = parkMissing(design, gone, here);
    const added = change.fields.flatMap((f): CaseField[] =>
      f.kind === "new" && f.required
        ? [{ place: f.place, required: "spec", good: [], bad: [] }]
        : []
    );
    if (added.length) {
      const table = design.cases ?? EMPTY_TABLE;
      design = {
        ...design,
        cases: {
          ...table,
          fields: [
            ...table.fields,
            ...added.filter((a) => !table.fields.some((f) => f.place === a.place)),
          ],
        },
      };
    }
    const spec = change.next.test_design?.spec;
    return {
      ...item,
      parsed: {
        // Path values the user named stay named when the new address has none of its own.
        ...change.next,
        test_design: {
          ...design,
          ...(spec && { spec }),
          pathValues: { ...design.pathValues, ...change.next.test_design?.pathValues },
        },
      },
      baseline: change.next,
    };
  });
  comparison.changes.forEach((change, i) => {
    if (change.kind !== "added" || !accepted.add.has(i)) return;
    out.push({
      id: newId("r"),
      name: change.name,
      originalCurl: change.originalCurl,
      parsed: change.next,
      baseline: change.next,
    });
  });
  const ids = new Set(out.map((item) => item.id).filter((id) => !accepted.remove.has(id)));
  return {
    items: out,
    suite: {
      ...suite,
      flows: flows.map((f) => withoutItems(f, ids)).filter((f) => f.steps.length > 1),
    },
  };
}

/** A flow without the steps of requests that are gone, and without the links that needed them. */
export function withoutItems(
  flow: SuiteDesign["flows"][number],
  ids: ReadonlySet<string>
): SuiteDesign["flows"][number] {
  if (flow.steps.every((s) => ids.has(s.item))) return flow;
  const steps = flow.steps.filter((s) => ids.has(s.item));
  const kept = new Set(steps.map((s) => s.id));
  return {
    ...flow,
    steps,
    links: flow.links
      .filter((l) => kept.has(l.from))
      .map((l) => ({ ...l, uses: l.uses.filter((u) => kept.has(u.step)) }))
      .filter((l) => l.uses.length),
  };
}
