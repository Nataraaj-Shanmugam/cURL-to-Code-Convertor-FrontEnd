import type { ParsedCurl } from "@/types/curl";
import type { SuiteDesign } from "@/types/design";
import { expandCases, hasRows, type ExpandedCases } from "@/lib/design/cases";
import { requestCredentials } from "@/lib/design/credentials";
import { listPlaces, placeLabel, type PlaceInfo } from "@/lib/design/places";
import { isSecretName } from "@/lib/utils/redaction";
import { rejectedStatus } from "@/lib/design/status";
import { defaultStatusForMethod } from "@/lib/utils/codegenValidation";

export const statusOf = (parsed: ParsedCurl): number[] =>
  parsed.test_design?.status ?? [Number(defaultStatusForMethod(parsed.method)) || 200];

const places = new WeakMap<ParsedCurl, PlaceInfo[]>();
/** listPlaces, worked out once for each version of a request. */
export function placesOf(parsed: ParsedCurl): PlaceInfo[] {
  let list = places.get(parsed);
  if (!list) places.set(parsed, (list = listPlaces(parsed)));
  return list;
}

const expanded = new WeakMap<ParsedCurl, { key: string; rows: ExpandedCases }>();

/** The rows of a request's data cases, or null when it has none. Worked out once for each version of the request. */
export function rowsOf(parsed: ParsedCurl, suite: SuiteDesign): ExpandedCases | null {
  const design = parsed.test_design;
  if (!design?.cases || !hasRows(design.cases)) return null;
  const key = suite.badValueStatus.join();
  const known = expanded.get(parsed);
  if (known?.key === key) return known.rows;
  const rows = expandCases(design.cases, {
    places: placesOf(parsed),
    status: statusOf(parsed),
    badValueStatus: rejectedStatus(design, suite),
    nullable: new Set((design.spec?.fields ?? []).filter((f) => f.nullable).map((f) => f.place)),
    credentials: requestCredentials(parsed).places,
  });
  expanded.set(parsed, { key, rows });
  return rows;
}

export const caseCount = (parsed: ParsedCurl, suite: SuiteDesign): number => {
  const rows = rowsOf(parsed, suite);
  return rows ? rows.accepted.length + rows.rejected.length : 0;
};

export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const TYPES: Record<string, PlaceInfo["type"]> = {
  string: "text",
  integer: "number",
  number: "number",
  boolean: "bool",
  object: "object",
  array: "list",
};

/** Fields the spec knows and the request doesn't send: a row can still send them. */
export function missingPlaces(parsed: ParsedCurl): PlaceInfo[] {
  const spec = parsed.test_design?.spec;
  if (!spec) return [];
  const here = new Set(placesOf(parsed).map((p) => p.place));
  const variant = spec.variants?.[spec.variant ?? 0]?.fields ?? [];
  return [...spec.fields, ...variant].flatMap((rule) => {
    const { place } = rule;
    if (here.has(place) || place === "") return [];
    const parent = place.startsWith("/") ? place.slice(0, place.lastIndexOf("/")) : "";
    // A path value belongs to the address, and a field needs its object in the body.
    if (place.startsWith("path ") || (place.startsWith("/") && !here.has(parent))) return [];
    const kind = place.startsWith("/") ? "body" : (place.split(" ")[0] as PlaceInfo["kind"]);
    return [
      {
        place,
        kind,
        label: placeLabel(place),
        parent,
        type: place.startsWith("/") ? (TYPES[rule.type ?? "string"] ?? "text") : "text",
        json: rule.example ?? '""',
        secret: isSecretName(placeLabel(place)),
      },
    ];
  });
}

/** What is known about a place, whether the request sends it or only the spec names it. */
export const infoOf = (parsed: ParsedCurl, place: string): PlaceInfo | undefined =>
  placesOf(parsed).find((p) => p.place === place) ??
  missingPlaces(parsed).find((p) => p.place === place);
