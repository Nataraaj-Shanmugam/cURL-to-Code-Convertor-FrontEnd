/** The "Not placed" values of a data table: worth trying, and waiting for the user to say which group they belong to. */
import type { ParsedCurl } from "@/types/curl";
import type { CaseField } from "@/types/design";
import { requiredValues, sameValue } from "./cases";
import { listPlaces, type PlaceInfo } from "./places";
import { ruleFor } from "./spec";
import { suggestValues, type Suggestion } from "./suggest";

export function waitingValues(
  parsed: ParsedCurl,
  field: CaseField,
  info: PlaceInfo | undefined
): Suggestion[] {
  if (!info) return [];
  const rule = ruleFor(parsed.test_design?.spec, field.place);
  const placed = [
    ...requiredValues(field, info, !!rule?.nullable),
    ...field.good,
    ...field.bad,
  ].map((v) => v.value);
  return suggestValues(info, rule).filter(
    ({ value }) =>
      !placed.some((v) => sameValue(v, value)) && !field.dismissed?.includes(JSON.stringify(value))
  );
}

/** How many of them the whole table has. */
export function notPlaced(parsed: ParsedCurl): number {
  const fields = parsed.test_design?.cases?.fields ?? [];
  if (!fields.length) return 0;
  const places = new Map(listPlaces(parsed).map((p) => [p.place, p]));
  return fields.reduce((n, f) => n + waitingValues(parsed, f, places.get(f.place)).length, 0);
}
