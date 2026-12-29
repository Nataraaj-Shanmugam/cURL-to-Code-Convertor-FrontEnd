/** Values that may be a real person's: shown before a suite is saved to a file that others will read. */
import type { BatchItem } from "@/types/batch";
import type { ParsedCurl } from "@/types/curl";
import type { CaseTable, CaseValue, Place, SuiteDesign } from "@/types/design";
import { listPlaces } from "./places";
import { setValue } from "./setValue";
import { pathParts, plainText } from "./sources";

export interface PersonalValue {
  item: string;
  place: Place;
  value: string;
  kind: "email" | "phone" | "card" | "long number";
  madeUp: string;
}

const KINDS: Array<[PersonalValue["kind"], RegExp, (value: string) => string]> = [
  [
    "email",
    /^[^@\s]+@(?!example\.(com|org|net)$)[^@\s]+\.[^@\s]+$/i,
    () => "test.user@example.com",
  ],
  [
    "phone",
    /^\+?\d[\d ().-]{8,16}\d$/,
    (v) => v.replace(/\d/g, (_, i: number) => (i < 3 ? v[i]! : "0")),
  ],
  [
    "long number",
    /^\d{9,}$/,
    (v) => "1234567890".repeat(Math.ceil(v.length / 10)).slice(0, v.length),
  ],
];

/** The number every payment provider's test system knows. */
const TEST_CARD = "4111111111111111";

/** Card numbers pass this sum; an order number seldom does. */
function luhn(digits: string): boolean {
  let sum = 0;
  [...digits].reverse().forEach((d, i) => {
    const n = Number(d) * (i % 2 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  });
  return sum % 10 === 0;
}

export function personalKind(value: string): Pick<PersonalValue, "kind" | "madeUp"> | null {
  const digits = value.replace(/[ -]/g, "");
  if (digits === TEST_CARD) return null;
  if (/^\d{13,19}$/.test(digits) && luhn(digits) && !/^(\d)\1+$/.test(digits))
    return { kind: "card", madeUp: TEST_CARD };
  if (/^(.)\1*$|^1234567890/.test(digits)) return null;
  for (const [kind, shape, make] of KINDS) {
    if (!shape.test(value) || /^\d{4}-\d{2}-\d{2}/.test(value)) continue;
    // A plain number is a phone only with a plus or some spacing.
    if (kind === "phone" && /^\d+$/.test(value)) continue;
    const madeUp = make(value);
    return madeUp === value ? null : { kind, madeUp };
  }
  return null;
}

const caseValues = (table: CaseTable): Array<{ place: Place; value: CaseValue }> => [
  ...table.fields.flatMap((f) =>
    [...f.good, ...f.bad].map((v) => ({ place: f.place, value: v.value }))
  ),
  ...table.pinned.flatMap((row) => row.set),
];

/** One line per value and request, however often the request holds it. */
export function personalValues(items: readonly BatchItem[]): PersonalValue[] {
  return items.flatMap(({ id, parsed }) => {
    const design = parsed.test_design;
    const found = new Map<string, PersonalValue>();
    const look = (place: Place, json: string) => {
      const value = plainText(json);
      const known = personalKind(value);
      if (known && !found.has(value)) found.set(value, { item: id, place, value, ...known });
    };
    for (const p of listPlaces(parsed)) {
      const kind = design?.sources?.[p.place]?.kind;
      if (p.secret || kind === "secret" || p.type === "object" || p.type === "list") continue;
      look(p.place, p.json);
    }
    for (const { place, value } of design?.cases ? caseValues(design.cases) : [])
      if ("json" in value) look(place, value.json);
    for (const check of design?.checks ?? []) {
      if (check.kind === "equals") look(check.path, check.value);
      if (check.kind === "oneOf") check.values.forEach((v) => look(check.path, v));
    }
    for (const part of pathParts(parsed)) if (!part.name) look("", JSON.stringify(part.value));
    return [...found.values()];
  });
}

/** An address with another value for the parts that are exactly this one. */
const inAddress = (text: string | undefined, value: string, madeUp: string) =>
  text
    ?.split("/")
    .map((part) => (part === value || part === encodeURIComponent(value) ? madeUp : part))
    .join("/");

/** The request with a made-up value wherever it had this one, its data cases and checks included. */
export function replacePersonal(parsed: ParsedCurl, value: string, madeUp: string): ParsedCurl {
  const next = (json: string) => (json.startsWith('"') ? JSON.stringify(madeUp) : madeUp);
  const fits = (json: string) => !/^[[{]/.test(json) && plainText(json) === value;
  const placed = listPlaces(parsed)
    .filter((p) => fits(p.json))
    .reduce((acc, p) => setValue(acc, p.place, next(p.json)), parsed);
  const checks = placed.test_design?.checks?.map((check) =>
    check.kind === "equals" && fits(check.value)
      ? { ...check, value: next(check.value) }
      : check.kind === "oneOf" && check.values.some(fits)
        ? { ...check, values: check.values.map((v) => (fits(v) ? next(v) : v)) }
        : check
  );
  const address = (key: "endpoint" | "url" | "path_template") => {
    const text = inAddress(placed[key], value, madeUp);
    return text !== placed[key] && { [key]: text };
  };
  const out: ParsedCurl = {
    ...placed,
    ...address("endpoint"),
    ...address("url"),
    ...address("path_template"),
    ...(checks && { test_design: { ...placed.test_design, checks } }),
  };
  const table = out.test_design?.cases;
  if (!table) return out;
  const swap = <T extends { value: CaseValue }>(v: T): T =>
    "json" in v.value && fits(v.value.json) ? { ...v, value: { json: next(v.value.json) } } : v;
  return {
    ...out,
    test_design: {
      ...out.test_design,
      cases: {
        ...table,
        fields: table.fields.map((f) => ({ ...f, good: f.good.map(swap), bad: f.bad.map(swap) })),
        // A row's id holds its values, and so does the list of the ones that were deleted.
        pinned: table.pinned.map((row) => ({
          ...row,
          id: row.id.split(value).join(madeUp),
          name: row.name.split(value).join(madeUp),
          set: row.set.map(swap),
        })),
        deleted: table.deleted.map((id) => id.split(value).join(madeUp)),
      },
    },
  };
}

/** The same in the environments, and in what a collection was imported with. */
export function replacePersonalIn(
  suite: SuiteDesign,
  swaps: ReadonlyMap<string, string>
): SuiteDesign {
  const texts = JSON.stringify([suite.environments, suite.collections]);
  if (![...swaps.keys()].some((value) => texts.includes(JSON.stringify(value)))) return suite;
  const swap = (values: Record<string, string>) =>
    Object.fromEntries(Object.entries(values).map(([k, v]) => [k, swaps.get(v) ?? v]));
  const each = <T, U>(record: Record<string, T>, change: (one: T) => U) =>
    Object.fromEntries(Object.entries(record).map(([k, v]) => [k, change(v)]));
  return {
    ...suite,
    environments: suite.environments.map((e) => ({ ...e, values: swap(e.values) })),
    ...(suite.collections && {
      collections: each(suite.collections, (imported) => each(imported, swap)),
    }),
  };
}
