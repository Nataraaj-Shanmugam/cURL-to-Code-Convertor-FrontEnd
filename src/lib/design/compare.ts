/** What a new version of the API changes in a suite: its requests matched up, field by field, with what each touches. */
import type { ParsedCurl } from "@/types/curl";
import type { CaseField, FieldRule, Place, SpecRules, SuiteDesign } from "@/types/design";
import type { BatchItem } from "@/types/batch";
import { matchOperation, nameSpecPath, type SpecOperation } from "./spec";
import { EMPTY_TABLE } from "./cases";
import { newId } from "./importDesign";
import { parkMissing, renameInFlow, renamePlace, touches, withoutItems } from "./moves";
import { dropPlace, putPlace, renameField } from "./editRequest";
import { setValue } from "./setValue";
import { bodyKind, listPlaces, placePath, type PlaceInfo } from "./places";

export type FieldChange =
  | { kind: "gone"; place: Place; cases: number; checks: number; renamedTo?: Place }
  | { kind: "new"; place: Place; required: boolean }
  | { kind: "type"; place: Place; from: string; to: string }
  | { kind: "value"; place: Place }
  /** The API's description allows other values, or wants the field where it did not. */
  | { kind: "rules"; place: Place; what: string; cases: number; required?: boolean }
  /** Another kind of body altogether, with nothing in it to name. */
  | { kind: "body" };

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
  const all = incoming.map((_, i) => i);
  const alike = (item: BatchItem, among: readonly number[]) => {
    const operations = among.flatMap((i) => {
      const rules = incoming[i]!.parsed.test_design?.spec;
      return rules?.operation ? [{ ...operationOf(rules), index: i }] : [];
    });
    // A spec says which part of an address is a variable: /accounts/{id} is /accounts/acc-778 here.
    const own = operations.length ? matchOperation(item.parsed, operations) : null;
    if (own) return [(own as (typeof operations)[number]).index];
    return among.filter((i) => pattern(incoming[i]!.parsed) === pattern(item.parsed));
  };
  for (const item of items) {
    const fits = alike(item, left);
    const named = fits.filter((i) => incoming[i]!.name === item.name);
    const pick = named.length === 1 ? named[0] : fits.length === 1 ? fits[0] : undefined;
    if (pick !== undefined) {
      pairs.push({ item, next: incoming[pick]! });
      take(pick);
    } else open.push(item);
  }
  for (const item of open) {
    const free = alike(item, left);
    // A request that is in the suite twice, say with other data, is compared with the same new one.
    const fits = free.length ? free : alike(item, all);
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
    else if (fits.length === 1) {
      pairs.push({ item, next: incoming[fits[0]!]! });
      if (free.length) take(fits[0]!);
    } else if (byName.length === 1) {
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

/** How well the requests fit the suite: those that are the same count most, then those that go to one of its
 * hosts, and the fewest open {{variables}} decide between equals. */
export function fitOf(items: readonly BatchItem[], incoming: readonly Incoming[]): number {
  const same = compareSuites(items, incoming).changes.reduce(
    (sum, c) => sum + (c.kind === "same" ? 4 : c.kind === "values" ? 3 : 0),
    0
  );
  const hosts = new Set(items.map((i) => i.parsed.base_url));
  const known = incoming.filter((i) => hosts.has(i.parsed.base_url)).length;
  const open = incoming.reduce((sum, i) => sum + i.originalCurl.split("{{").length - 1, 0);
  return same + known - open / 1e6;
}

/** A spec says what an API takes, not what this request sends: its values and hosts are only samples. */
const isSpec = (parsed: ParsedCurl): boolean => !!parsed.test_design?.spec?.operation;

const operationOf = (rules: SpecRules): SpecOperation => {
  const [method = "", path = ""] = rules.operation.split(" ");
  return { name: rules.operation, method, path, rules };
};

/** Both sides with the variable parts of the address named: by the spec, then by this suite. */
function aligned(own: ParsedCurl, given: ParsedCurl): { own: ParsedCurl; next: ParsedCurl } {
  const spec = given.test_design?.spec;
  if (!spec?.operation) return { own, next: withOwnNames(given, own) };
  const named = nameSpecPath(given, spec.operation);
  const { pathValues: _sample, ...design } = named.test_design ?? {};
  const next = { ...named, test_design: design };
  const mine = matchOperation(own, [operationOf(spec)]) ? nameSpecPath(own, spec.operation) : own;
  return { own: mine, next: withOwnNames(next, mine) };
}

const varOf = (part: string): string | null => /^\{([^{}]+)\}$/.exec(part)?.[1] ?? null;

/**
 * The new address with the names this suite gave to its variable parts: /users/{userId} here and /users/{id} there
 * are the same part, and so are cases, checks and links of it.
 */
export function withOwnNames(next: ParsedCurl, own: ParsedCurl): ParsedCurl {
  const mine = parts(own);
  const theirs = parts(next);
  const slots = (list: readonly string[]) => list.flatMap((p, i) => (isId(p) ? [i] : []));
  const [a, b] = [slots(mine), slots(theirs)];
  const used = new Set<number>();
  const partner = (at: number): number | undefined => {
    const name = varOf(theirs[at]!);
    const free = a.filter((i) => !used.has(i));
    return (
      free.find((i) => name !== null && varOf(mine[i]!) === name) ??
      free.find((i) => mine[i - 1] === theirs[at - 1]) ??
      (a.length === b.length ? a[b.indexOf(at)] : undefined)
    );
  };
  const values: Record<string, string> = {};
  const sources = { ...next.test_design?.sources };
  const given = next.test_design?.pathValues ?? {};
  const out = theirs.map((part, i) => {
    if (!isId(part)) return part;
    const at = partner(i);
    if (at === undefined || used.has(at)) return part;
    used.add(at);
    const theirName = varOf(part);
    const name = varOf(mine[at]!);
    const value = theirName ? (given[theirName] ?? "") : decodeURIComponent(part);
    if (name) {
      if (value) values[name] = value;
      const source = theirName && theirName !== name && sources[`path ${theirName}`];
      if (source) {
        // Where the value comes from goes along with the name: a secret stays one.
        delete sources[`path ${theirName}`];
        sources[`path ${name}`] ??= source;
      }
      return mine[at]!;
    }
    // A plain ID here stays one.
    if (theirName && next.test_design?.sources?.[`path ${theirName}`]?.kind === "secret")
      return part;
    return theirName ? (value ? encodeURIComponent(value) : mine[at]!) : part;
  });
  const names = out.flatMap((p) => varOf(p) ?? []);
  for (const name of names) if (given[name] && !(name in values)) values[name] = given[name]!;
  const template = `/${out.join("/")}`;
  const { path_template: _t, path_parameters: _p, ...rest } = next;
  const { pathValues: _v, ...design } = next.test_design ?? {};
  return {
    ...rest,
    endpoint: `/${out
      .map((p) => {
        const name = varOf(p);
        return name && values[name] ? encodeURIComponent(values[name]!) : p;
      })
      .join("/")}`,
    ...(names.length && { path_template: template, path_parameters: names }),
    test_design: {
      ...design,
      ...(design.sources && { sources }),
      ...(names.length && { pathValues: values }),
    },
  };
}

export function compareRequest(
  item: BatchItem,
  given: ParsedCurl,
  versionKnown = false
): RequestChange {
  const { own, next } = aligned(item.parsed, given);
  const fromSpec = isSpec(next);
  const documented = new Set(own.test_design?.spec?.fields.map((f) => f.place));
  const before = listPlaces(own);
  const after = listPlaces(next);
  const now = new Map(after.map((p) => [p.place, p]));
  const then = new Map(before.map((p) => [p.place, p]));
  const design = own.test_design;
  const spec = next.test_design?.spec;
  const required = new Set((spec?.fields ?? []).filter((f) => f.required).map((f) => f.place));
  // The first item of a list speaks for all of them; how many there are is data.
  const isPart = (p: PlaceInfo) =>
    p.place !== "" && !(p.place.startsWith("/") && /\/([1-9]\d*)(\/|$)|\/0$/.test(p.place));
  // A spec seldom lists every header: one it never listed isn't gone.
  const leaves = (p: PlaceInfo) =>
    !fromSpec || !/^(header|cookie) /.test(p.place) || documented.has(p.place);
  const comes = (p: PlaceInfo) =>
    !fromSpec || !/^(header|cookie) /.test(p.place) || required.has(p.place);
  const otherBody = bodyKind(own) !== bodyKind(next) || then.get("")?.type !== now.get("")?.type;
  const gone = before.filter((p) => isPart(p) && !now.has(p.place) && leaves(p));
  // A part that is a variable there and plain here is the same address.
  const sameAddress = fixedPath(own, versionKnown) === fixedPath(next, versionKnown);
  const come = after.filter(
    (p) => isPart(p) && !then.has(p.place) && comes(p) && !(p.kind === "path" && sameAddress)
  );
  const fields: FieldChange[] = [];
  const top = (list: PlaceInfo[]) =>
    list.filter((p) => !list.some((o) => o !== p && p.place.startsWith(`${o.place}/`)));
  const taken = new Set<Place>();
  for (const p of top(gone)) {
    const sameSpot = top(come).filter(
      (c) => !taken.has(c.place) && c.kind === p.kind && c.type === p.type && c.parent === p.parent
    );
    const rename =
      !/^header authorization$/i.test(sameSpot[0]?.place ?? "") &&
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
    // What a hidden value was is not known for sure: a number that was left out of a file comes back as text.
    if ((p.secret || c.secret) && c.type !== "object" && p.type !== "object") continue;
    if (c.type !== p.type && p.type !== "null" && c.type !== "null")
      fields.push({ kind: "type", place: p.place, from: p.type, to: c.type });
    else if (
      !fromSpec &&
      c.type !== "object" &&
      c.type !== "list" &&
      c.json !== p.json &&
      !(c.kind === "path" && c.json === `""`) &&
      !p.secret &&
      !c.secret &&
      // {{email}} says nothing about the value.
      !c.json.includes("{{")
    ) {
      fields.push({ kind: "value", place: p.place });
      values++;
    }
  }
  const known = new Map((own.test_design?.spec?.fields ?? []).map((f) => [f.place, f]));
  for (const rule of spec?.fields ?? []) {
    const old = known.get(rule.place);
    const what = old && now.has(rule.place) ? ruleChanges(old, rule) : "";
    if (!what) continue;
    fields.push({
      kind: "rules",
      place: rule.place,
      what,
      cases: touches(design, rule.place).cases,
      ...(!!old!.required !== !!rule.required && { required: !!rule.required }),
    });
  }
  const real = fields.length - values;
  const path =
    // Moving to another version is a change of its own, to take over or not, also when nothing else is new.
    own.method !== next.method || fixedPath(own, false) !== fixedPath(next, false)
      ? `${next.method} ${next.path_template || next.endpoint}`
      : undefined;
  if (otherBody && !real) fields.push({ kind: "body" });
  // A new version's sample values are no reason to lose the ones this suite has.
  if (path && !real && !otherBody && own.method === next.method && sameAddress) fields.length = 0;
  if (real || path || otherBody)
    return { kind: "changed", item: item.id, name: item.name, next, fields, ...(path && { path }) };
  if (values) return { kind: "values", item: item.id, name: item.name, next, fields };
  return { kind: "same", item: item.id, name: item.name };
}

const LIMITS = [
  ["min", "the least"],
  ["max", "the most"],
  ["minLength", "the shortest length"],
  ["maxLength", "the longest length"],
  ["minItems", "the fewest entries"],
  ["maxItems", "the most entries"],
  ["multipleOf", "the step"],
  ["pattern", "the pattern"],
  ["format", "the format"],
] as const satisfies ReadonlyArray<readonly [keyof FieldRule, string]>;

/** "is now required, the most is 50 (was 100)", or nothing. */
function ruleChanges(old: FieldRule, now: FieldRule): string {
  const out: string[] = [];
  if (!old.required && now.required) out.push("is now required");
  if (old.required && !now.required) out.push("is no longer required");
  if (old.nullable !== undefined && !!old.nullable !== !!now.nullable)
    out.push(now.nullable ? "may be null now" : "may not be null any more");
  const [before, after] = [old.enum ?? [], now.enum ?? []];
  const left = before.filter((v) => !after.includes(v));
  const came = after.filter((v) => !before.includes(v));
  if (!before.length && after.length) out.push(`takes only ${after.join(", ")} now`);
  else if (before.length && !after.length) out.push("takes any value now");
  else {
    if (left.length) out.push(`no longer takes ${left.join(", ")}`);
    if (came.length) out.push(`also takes ${came.join(", ")}`);
  }
  for (const [key, name] of LIMITS)
    if (old[key] !== now[key])
      out.push(
        now[key] === undefined
          ? `${name} is open now (was ${old[key]})`
          : `${name} is ${now[key]}${old[key] === undefined ? "" : ` (was ${old[key]})`}`
      );
  for (const key of ["exclusiveMin", "exclusiveMax"] as const)
    if (!!old[key] !== !!now[key] && old[key === "exclusiveMin" ? "min" : "max"] !== undefined)
      out.push(
        `${key === "exclusiveMin" ? "the least" : "the most"} itself is ${now[key] ? "out" : "allowed"} now`
      );
  return out.join(", ");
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
  if (change.kind === "body") return "The body is of another kind";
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
    case "rules":
      return `${name}: ${change.what}${change.cases ? `. It has ${change.cases} ${change.cases === 1 ? "case value" : "case values"} here` : ""}`;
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
    const { next } = change;
    const { own } = aligned(item.parsed, next);
    let parsed = updated(own, next, change, kept);
    let design = own.test_design ?? {};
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
    const pathValues = parsed.test_design?.pathValues;
    design = {
      ...design,
      ...(pathValues ? { pathValues: { ...design.pathValues, ...pathValues } } : {}),
    };
    parsed = { ...parsed, test_design: design };
    const json = new Map(listPlaces(parsed).map((p) => [p.place, p.json]));
    const here = new Set(json.keys());
    const gone = new Set(
      listPlaces(own)
        .map((p) => p.place)
        .filter((p) => !here.has(p))
    );
    design = parkMissing(design, gone, here);
    // What came from the new version brings along where it comes from: a secret stays one.
    const before = new Map(listPlaces(own).map((p) => [p.place, p.json]));
    const brought = Object.entries(next.test_design?.sources ?? {}).filter(
      ([place]) =>
        here.has(place) && !design.sources?.[place] && before.get(place) !== json.get(place)
    );
    if (brought.length)
      design = { ...design, sources: { ...design.sources, ...Object.fromEntries(brought) } };
    const added = change.fields.flatMap((f): CaseField[] =>
      (f.kind === "new" || f.kind === "rules") && f.required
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
            ...table.fields.map((f) =>
              added.some((a) => a.place === f.place) ? { ...f, required: f.required || "spec" } : f
            ),
            ...added.filter((a) => !table.fields.some((f) => f.place === a.place)),
          ],
        },
      };
    }
    const optional = new Set(
      change.fields.flatMap((f) => (f.kind === "rules" && f.required === false ? [f.place] : []))
    );
    if (optional.size && design.cases)
      design = {
        ...design,
        cases: {
          ...design.cases,
          fields: design.cases.fields.map(({ required, ...f }) =>
            required && !(required === "spec" && optional.has(f.place)) ? { ...f, required } : f
          ),
        },
      };
    const spec = next.test_design?.spec;
    parsed = { ...parsed, test_design: { ...design, ...(spec && { spec }) } };
    return { ...item, parsed, baseline: parsed };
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

/**
 * The user's own request with the differences that were shown, and nothing else: its host, its sign-in and its other
 * values stay as they are.
 */
function updated(
  own: ParsedCurl,
  next: ParsedCurl,
  change: Extract<RequestChange, { fields: FieldChange[] }>,
  kept: ReadonlySet<Place>
): ParsedCurl {
  const fromSpec = isSpec(next);
  const mine = new Map(listPlaces(own).map((p) => [p.place, p]));
  const theirs = new Map(listPlaces(next).map((p) => [p.place, p]));
  let out: ParsedCurl = own;
  if (bodyKind(own) !== bodyKind(next) || mine.get("")?.type !== theirs.get("")?.type) {
    const type = Object.entries(next.headers ?? {}).filter(([n]) => /^content-type$/i.test(n));
    const headers = Object.entries(own.headers ?? {}).filter(([n]) => !/^content-type$/i.test(n));
    const body = Object.fromEntries(
      BODY_FIELDS.flatMap((key) => (next[key] === undefined ? [] : [[key, next[key]]]))
    );
    out = Object.fromEntries(
      Object.entries(own).filter(([key]) => !(BODY_FIELDS as readonly string[]).includes(key))
    ) as unknown as ParsedCurl;
    out = { ...out, ...body, headers: Object.fromEntries([...headers, ...type]) };
  }
  if (own.method !== next.method || fixedPath(own, false) !== fixedPath(next, false)) {
    const { path_template: _t, path_parameters: _p, ...rest } = out;
    const names = (next.path_parameters ?? []).map(String);
    const known = own.test_design?.pathValues ?? {};
    const given = next.test_design?.pathValues ?? {};
    const pathValues = Object.fromEntries(
      names.flatMap((n) => (known[n] || given[n] ? [[n, (known[n] || given[n])!]] : []))
    );
    out = {
      ...rest,
      method: next.method,
      endpoint: (next.path_template ?? next.endpoint ?? "/").replace(
        /\{([^{}]+)\}/g,
        (whole, name: string) => (pathValues[name] ? encodeURIComponent(pathValues[name]) : whole)
      ),
      ...(names.length && { path_template: next.path_template, path_parameters: names }),
      test_design: { ...own.test_design, pathValues },
    };
  }
  // XML has no single place to add an element at, so its new form is taken whole and gets the values it had here.
  const xml = change.fields.some(
    (f) =>
      f.kind !== "body" && f.kind !== "value" && f.kind !== "rules" && f.place.startsWith("xml ")
  );
  if (xml && bodyKind(own) === "xml" && bodyKind(next) === "xml") {
    const moved = new Map(
      change.fields.flatMap((f) =>
        f.kind === "gone" && f.renamedTo && kept.has(f.place) ? [[f.place, f.renamedTo]] : []
      )
    );
    const shown = new Set(change.fields.flatMap((f) => (f.kind === "value" ? [f.place] : [])));
    out = {
      ...out,
      data: next.data,
      ...(out.data_raw !== undefined && { data_raw: next.data_raw }),
    };
    for (const p of mine.values())
      if (p.kind === "xml" && p.type !== "object" && !shown.has(p.place))
        out = setValue(out, moved.get(p.place) ?? p.place, p.json);
  }
  // The last of several with one name goes first, so the ones before it keep their number.
  const order = (f: FieldChange) =>
    f.kind === "gone" ? -Number(/#(\d+)$/.exec(f.place)?.[1] ?? 1) : 0;
  const fields = [...change.fields].sort(
    (a, b) => Number(b.kind === "gone") - Number(a.kind === "gone") || order(a) - order(b)
  );
  for (const field of fields) {
    if (field.kind === "body" || field.kind === "rules" || (xml && field.place.startsWith("xml ")))
      continue;
    const { place } = field;
    if (field.kind === "gone") {
      const value = mine.get(place)?.json;
      const to = field.renamedTo && kept.has(place) ? field.renamedTo : undefined;
      if (to?.startsWith("/") && !has(out, to)) {
        out = renameField(out, place, to);
        continue;
      }
      out = dropPlace(out, place);
      if (to && value !== undefined) out = putPlace(out, to, value, next);
    } else if (field.kind !== "new" || !fromSpec || field.required) {
      const value = theirs.get(place)?.json;
      if (value === undefined || (field.kind === "new" && has(out, place))) continue;
      out = putPlace(out, place, value, next);
      if (!place.startsWith("/") || has(out, place)) continue;
      // An empty list, or null where an object belongs, has no room for it: the new one takes its place.
      let at = place;
      while (at && !has(out, at)) at = at.slice(0, at.lastIndexOf("/"));
      const room = theirs.get(at)?.json;
      if (
        room !== undefined &&
        /^(\[\s*\]|\{\s*\}|null)$/.test(listPlaces(out).find((p) => p.place === at)?.json ?? "")
      )
        out = setValue(out, at, room);
    }
  }
  const url = `${out.base_url ?? ""}${out.endpoint ?? ""}`;
  return { ...out, ...(typeof out.url === "string" && { url }) };
}

const has = (parsed: ParsedCurl, place: Place) => listPlaces(parsed).some((p) => p.place === place);

const BODY_FIELDS = [
  "data",
  "data_raw",
  "data_type",
  "form_data",
  "form_data_types",
  "form_data_literal",
  "form_files",
  "form_file_types",
  "data_binary_files",
  "data_file",
] as const satisfies ReadonlyArray<keyof ParsedCurl>;
