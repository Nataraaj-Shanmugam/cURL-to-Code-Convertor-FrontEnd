/**
 * Keeps a design in step with its request. A renamed field takes its cases, checks and sources along. A removed
 * one has them parked: kept, left out of the code, and back when the field is.
 */
import type { ParsedCurl } from "@/types/curl";
import type { CaseField, CaseTable, Check, Flow, Place, TestDesign } from "@/types/design";
import { EMPTY_TABLE } from "./cases";
import { listPlaces, type PlaceInfo } from "./places";

const inside = (place: Place, parent: Place): boolean =>
  place === parent ||
  (place.startsWith(`${parent}/`) && (parent.startsWith("/") || parent.startsWith("xml ")));

const moved = (place: Place, from: Place, to: Place): Place =>
  inside(place, from) ? to + place.slice(from.length) : place;

/** The design with every mention of one place renamed; a parent's rename moves what is inside it. */
export function renamePlace(design: TestDesign, from: Place, to: Place): TestDesign {
  const go = (place: Place) => moved(place, from, to);
  const keys = <T>(record: Record<Place, T> | undefined) =>
    record && Object.fromEntries(Object.entries(record).map(([place, v]) => [go(place), v]));
  const table = (t: CaseTable): CaseTable => ({
    ...t,
    fields: t.fields.map((f) => ({ ...f, place: go(f.place) })),
    rules: t.rules.map((r) => ({
      ...r,
      when: { ...r.when, place: go(r.when.place) },
      then: { ...r.then, place: go(r.then.place) },
    })),
    pinned: t.pinned.map((r) => ({ ...r, set: r.set.map((s) => ({ ...s, place: go(s.place) })) })),
    deleted: t.deleted.map((id) => id.split(JSON.stringify(from)).join(JSON.stringify(to))),
    ...(t.unknownIds && { unknownIds: t.unknownIds.map((u) => ({ ...u, place: go(u.place) })) }),
  });
  return {
    ...design,
    ...(design.sources && { sources: keys(design.sources) }),
    ...(design.secretNames && { secretNames: keys(design.secretNames) }),
    ...(design.secretRaw && { secretRaw: design.secretRaw.map(go) }),
    ...(design.cases && { cases: table(design.cases) }),
    ...(design.checks && {
      checks: design.checks.map((c) => (c.kind === "sent" ? { ...c, place: go(c.place) } : c)),
    }),
    ...(design.spec && {
      spec: {
        ...design.spec,
        fields: design.spec.fields.map((f) => ({ ...f, place: go(f.place) })),
      },
    }),
  };
}

export const renameInFlow = (
  flow: Flow,
  steps: ReadonlySet<string>,
  from: Place,
  to: Place
): Flow => ({
  ...flow,
  links: flow.links.map((link) => ({
    ...link,
    uses: link.uses.map((u) => (steps.has(u.step) ? { ...u, place: moved(u.place, from, to) } : u)),
  })),
});

/** A field that left and one that came in its place: the same kind, parent, type and value, one of each. */
export function renames(
  before: readonly PlaceInfo[],
  after: readonly PlaceInfo[]
): Array<{ from: Place; to: Place }> {
  const now = new Set(after.map((p) => p.place));
  const then = new Set(before.map((p) => p.place));
  const gone = before.filter((p) => !now.has(p.place));
  const come = after.filter((p) => !then.has(p.place));
  const out: Array<{ from: Place; to: Place }> = [];
  for (const g of gone) {
    // Its parent's rename already moves it.
    if (out.some((r) => inside(g.place, r.from))) continue;
    const alike = (c: PlaceInfo) =>
      c.kind === g.kind && c.type === g.type && c.json === g.json && c.parent === g.parent;
    const matches = come.filter(alike);
    if (matches.length === 1 && gone.filter(alike).length === 1)
      out.push({ from: g.place, to: matches[0]!.place });
  }
  return out;
}

const mentions = (c: Check): Place | null => (c.kind === "sent" ? c.place : null);

/** Puts aside what belongs to places that are gone, and takes back what belongs to places that are here again. */
export function parkMissing(
  design: TestDesign,
  /** Places that were in the request before and are not now. */
  gone: ReadonlySet<Place>,
  here: ReadonlySet<Place>
): TestDesign {
  const cases = design.cases;
  const parked = design.parked ?? { fields: [], checks: [], rules: [], pinned: [] };
  const isGone = (place: Place) => gone.has(place);
  const back = (place: Place) => here.has(place);
  const rowGone = (row: { set: Array<{ place: Place }> }) => row.set.some((s) => isGone(s.place));
  const rowBack = (row: { set: Array<{ place: Place }> }) =>
    row.set.every((s) => !parkedPlaces.has(s.place) || back(s.place));
  const parkedPlaces = new Set([
    ...parked.fields.map((f) => f.place),
    ...parked.pinned.flatMap((r) => r.set.map((s) => s.place)),
  ]);
  const next = {
    fields: [
      ...parked.fields.filter((f) => !back(f.place)),
      ...(cases?.fields.filter((f) => isGone(f.place)) ?? []),
    ],
    checks: [
      ...parked.checks.filter((c) => !back(mentions(c) ?? "")),
      ...(design.checks?.filter((c) => isGone(mentions(c) ?? "\u0000")) ?? []),
    ],
    rules: [
      ...parked.rules.filter((r) => !(back(r.when.place) && back(r.then.place))),
      ...(cases?.rules.filter((r) => isGone(r.when.place) || isGone(r.then.place)) ?? []),
    ],
    pinned: [...parked.pinned.filter((r) => !rowBack(r)), ...(cases?.pinned.filter(rowGone) ?? [])],
  };
  const returning = {
    fields: parked.fields.filter((f) => back(f.place)),
    checks: parked.checks.filter((c) => back(mentions(c) ?? "")),
    rules: parked.rules.filter((r) => back(r.when.place) && back(r.then.place)),
    pinned: parked.pinned.filter(rowBack),
  };
  const nothing = (group: typeof next) => Object.values(group).every((list) => !list.length);
  if (nothing(returning) && !design.parked && nothing(next)) return design;
  const table = cases ?? EMPTY_TABLE;
  const kept: CaseTable = {
    ...table,
    fields: [
      ...table.fields.filter((f) => !isGone(f.place)),
      ...fresh(table.fields, returning.fields),
    ],
    rules: [...table.rules.filter((r) => !next.rules.includes(r)), ...returning.rules],
    pinned: [...table.pinned.filter((r) => !rowGone(r)), ...returning.pinned],
    ...(table.unknownIds && { unknownIds: table.unknownIds.filter((u) => !isGone(u.place)) }),
  };
  const { parked: _old, ...rest } = design;
  return {
    ...rest,
    ...((cases || returning.fields.length > 0 || returning.pinned.length > 0) && { cases: kept }),
    ...((design.checks || returning.checks.length > 0) && {
      checks: [
        ...(design.checks ?? []).filter((c) => !next.checks.includes(c)),
        ...returning.checks,
      ],
    }),
    ...(!nothing(next) && { parked: next }),
  };
}

const fresh = (have: readonly CaseField[], add: readonly CaseField[]): CaseField[] =>
  add.filter((f) => !have.some((h) => h.place === f.place));

/** The edited request with its design moved along: what a rename or a removal in the editor asks for. */
export function followEdit(before: ParsedCurl, after: ParsedCurl): ParsedCurl {
  const design = after.test_design;
  if (!design || before === after) return after;
  const then = listPlaces(before);
  const now = listPlaces(after);
  const names = now.map((p) => p.place);
  if (then.length === names.length && then.every((p, i) => p.place === names[i]) && !design.parked)
    return after;
  let next = design;
  const moves = renames(then, now);
  for (const { from, to } of moves) next = renamePlace(next, from, to);
  const here = new Set(names);
  const gone = new Set(
    then.map((p) => p.place).filter((p) => !here.has(p) && !moves.some((m) => inside(p, m.from)))
  );
  next = parkMissing(next, gone, here);
  return next === design ? after : { ...after, test_design: next };
}

/** What a design has at a place, for "touches 6 rows and 1 check". */
export function touches(
  design: TestDesign | undefined,
  place: Place
): { cases: number; checks: number } {
  const table = design?.cases;
  const field = table?.fields.find((f) => f.place === place);
  return {
    cases:
      (field ? field.good.length + field.bad.length + (field.required ? 1 : 0) : 0) +
      (table?.pinned.filter((r) => r.set.some((s) => s.place === place)).length ?? 0),
    checks: design?.checks?.filter((c) => mentions(c) === place).length ?? 0,
  };
}

/** A flow without the steps of requests that are gone, and without the links that needed them. */
export function withoutItems(flow: Flow, ids: ReadonlySet<string>): Flow {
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
