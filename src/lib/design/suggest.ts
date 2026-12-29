/**
 * Values to try for a field: from the spec's rules where there are some, which are placed at once, and from the
 * field's type and name otherwise, which wait for the user to say whether the API should take them.
 */
import type { BadValue, CaseField, CaseValue, FieldRule, GoodValue } from "@/types/design";
import { addNumbers, compareNumbers, sameJson } from "@/lib/codegen/values";
import { sameValue } from "./cases";
import type { PlaceInfo } from "./places";

export interface Suggestion {
  value: CaseValue;
  label: string;
  /** Why it is worth trying, in a few words. */
  hint: string;
}

const text = (value: string): CaseValue => ({ json: JSON.stringify(value) });
const raw = (json: string): CaseValue => ({ json });

/** Values worth trying that no rule says anything about. */
export function suggestValues(info: PlaceInfo, rule?: FieldRule): Suggestion[] {
  const out: Suggestion[] = [];
  const add = (value: CaseValue, label: string, hint: string) => out.push({ value, label, hint });
  const own = info.json;
  if (info.type === "file") {
    add({ file: "empty-file.txt" }, "empty file", "A file with nothing in it");
    return out;
  }
  if (info.type === "text" || info.type === "null") {
    const value = own.startsWith('"') ? (JSON.parse(own) as string) : "";
    const digits = /^\d+$/.test(value);
    add(text(""), "empty", "Text with nothing in it");
    add(text("   "), "only spaces", "Looks filled in, holds nothing");
    if (rule?.maxLength === undefined)
      add({ repeat: digits ? "9" : "a", count: 500 }, "very long", "500 characters");
    if (/^\d{4}-\d{2}-\d{2}/.test(value) || rule?.format?.startsWith("date")) {
      const rest = value.slice(10);
      add(text(`2026-02-30${rest}`), "impossible date", "30 February");
      add(text(`1990-01-01${rest}`), "date long past", "1 January 1990");
      add(text(`2099-12-31${rest}`), "date far ahead", "31 December 2099");
    } else if (/@/.test(value) || rule?.format === "email") {
      add(text("not-an-email"), "no email", "Text without an @");
    } else if (/^[0-9a-f]{8}-/i.test(value) || rule?.format === "uuid") {
      add(text("not-a-uuid"), "no UUID", "Text of another shape");
    } else if (digits) {
      add(text(`${value.slice(0, -1) || "1"}x`), "with a letter", "A letter among the digits");
    } else {
      add(text("Ünïcode नमस्ते 日本"), "other alphabets", "Letters beyond English");
    }
    if (info.kind === "body") add(raw("12345"), "a number", "Another type: a number");
  }
  if (info.type === "number") {
    if (rule?.min === undefined) {
      add(raw("0"), "zero", "Nothing at all");
      add(raw("-1"), "below zero", "A negative number");
    }
    if (rule?.max === undefined) add(raw("999999999999"), "very large", "Twelve nines");
    add(text(own), "as text", "The same digits in quotes");
  }
  if (info.type === "bool") {
    add(raw(own === "true" ? "false" : "true"), "the other value", "The opposite");
    add(text(own), "as text", "The same word in quotes");
  }
  if (info.type === "list") {
    add(raw("[]"), "empty list", "A list with no items");
    const first = info.holds ? null : firstItem(own);
    if (first) add(raw(`[${first},${first}]`), "same item twice", "Two copies of the first item");
  }
  if (info.type === "object") add(raw("{}"), "empty object", "No fields inside");
  return out.filter((s) => !sameValue(s.value, { json: own }));
}

function firstItem(list: string): string | null {
  try {
    const items = JSON.parse(list) as unknown[];
    // Digits past what JavaScript keeps would change, so such a list gets no copy.
    return items.length && !/\d{16}|\d\.\d*0\b/.test(list) ? JSON.stringify(items[0]) : null;
  } catch {
    return null;
  }
}

/** What a value breaks of its rule, or null: "below 1". */
export function brokenRule(rule: FieldRule, json: string): string | null {
  const plain = json.startsWith('"') ? (JSON.parse(json) as string) : json;
  if (/\{\{|^null$/.test(plain)) return null;
  // Outside a JSON body every value is text: size=20 is the 20 of the list.
  if (rule.enum?.length)
    return rule.enum.some((v) => v === json || (rule.type !== "string" && v === plain))
      ? null
      : "not one of the allowed values";
  if (rule.type === "integer" || rule.type === "number") {
    for (const side of ["min", "max"] as const) {
      const limit = rule[side];
      if (limit === undefined) continue;
      const by = compareNumbers(plain, limit) * (side === "min" ? 1 : -1);
      if (by < 0 || (by === 0 && (side === "min" ? rule.exclusiveMin : rule.exclusiveMax)))
        return `${side === "min" ? "below" : "above"} ${limit}`;
    }
    return null;
  }
  if (rule.type !== "string") return null;
  const length = [...plain].length;
  if (rule.minLength !== undefined && length < rule.minLength)
    return `shorter than ${rule.minLength} characters`;
  if (rule.maxLength !== undefined && length > rule.maxLength)
    return `longer than ${rule.maxLength} characters`;
  try {
    if (rule.pattern && !new RegExp(rule.pattern, "u").test(plain)) return "of another shape";
  } catch {
    // A pattern of another language says nothing here.
  }
  return null;
}

/** The step just outside a limit: 1 for whole numbers, multipleOf when the spec has one, else one unit in the last digit. */
function stepOf(rule: FieldRule, limit: string): string {
  if (rule.multipleOf) return rule.multipleOf;
  if (rule.type === "integer") return "1";
  const decimals = Math.max(
    ...[limit, rule.example ?? ""].map((n) => /^-?\d+\.(\d+)$/.exec(n)?.[1]!.length ?? 0)
  );
  return decimals ? `0.${"0".repeat(decimals - 1)}1` : "1";
}

const negative = (n: string) => (n.startsWith("-") ? n.slice(1) : `-${n}`);

/** What the spec says should work and should be rejected, for one place. The request's own value is left out. */
export function ruleValues(
  rule: FieldRule,
  info?: PlaceInfo
): { good: GoodValue[]; bad: BadValue[] } {
  const good: GoodValue[] = [];
  const bad: BadValue[] = [];
  const outside = !rule.place.startsWith("/");
  // Outside a JSON body every value is text on its way out.
  const value = (json: string): CaseValue =>
    outside && !json.startsWith('"') ? { json: JSON.stringify(json) } : { json };
  const addGood = (v: CaseValue) => {
    if (info && "json" in v && sameJson(v.json, info.json)) return;
    if (!good.some((g) => sameValue(g.value, v))) good.push({ value: v });
  };
  const addBad = (v: CaseValue, label: string) => {
    if (!bad.some((b) => sameValue(b.value, v)) && !good.some((g) => sameValue(g.value, v)))
      bad.push({ value: v, label });
  };

  if (rule.enum) {
    rule.enum.filter((v) => v !== "null").forEach((v) => addGood(value(v)));
    addBad(
      rule.type === "string" || outside ? text("NOT_IN_LIST") : raw("-999"),
      "not in the list"
    );
  }
  if (rule.nullable && !outside) addGood(raw("null"));
  const numeric = rule.type === "integer" || rule.type === "number";
  if (numeric && !rule.enum) {
    for (const side of ["min", "max"] as const) {
      const limit = rule[side];
      if (limit === undefined) continue;
      const step = stepOf(rule, limit);
      const out = side === "min" ? negative(step) : step;
      const open = side === "min" ? rule.exclusiveMin : rule.exclusiveMax;
      const other = side === "min" ? rule.max : rule.min;
      const inside = open ? addNumbers(limit, negative(out)) : limit;
      const fits =
        other === undefined ||
        (side === "min" ? compareNumbers(inside, other) <= 0 : compareNumbers(inside, other) >= 0);
      if (fits) addGood(value(inside));
      addBad(
        value(open ? limit : addNumbers(limit, out)),
        side === "min" ? "below the lowest" : "above the highest"
      );
    }
    addBad(text("not-a-number"), "not a number");
    if (rule.type === "integer") addBad(value("1.5"), "a fraction");
  }
  if (rule.type === "string" && !rule.enum && !rule.pattern && !rule.format) {
    const sample = info?.json.startsWith('"') ? (JSON.parse(info.json) as string) : "a";
    const unit = /^\d+$/.test(sample) ? "1" : "a";
    const long = (count: number): CaseValue =>
      count > 200 ? { repeat: unit, count } : text(unit.repeat(count));
    if (rule.minLength) {
      addGood(long(rule.minLength));
      addBad(long(rule.minLength - 1), rule.minLength === 1 ? "empty" : "too short");
    }
    if (rule.maxLength !== undefined && rule.maxLength < 100_000) {
      addGood(long(rule.maxLength));
      addBad(long(rule.maxLength + 1), "too long");
    }
  } else if (
    rule.type === "string" &&
    rule.maxLength !== undefined &&
    rule.maxLength < 100_000 &&
    !rule.enum
  )
    addBad({ repeat: "a", count: rule.maxLength + 1 }, "too long");
  if (rule.pattern && !rule.enum) {
    const broken = breakPattern(rule, info);
    if (broken !== null) addBad(text(broken), "wrong shape");
  }
  if (rule.format && !rule.enum && !rule.pattern) {
    const wrong = {
      uuid: "not-a-uuid",
      email: "not-an-email",
      date: "2026-02-30",
      "date-time": "yesterday",
    }[rule.format];
    if (wrong) addBad(text(wrong), `no ${rule.format}`);
  }
  if (rule.type === "boolean" && !rule.enum) {
    addGood(value("true"));
    addGood(value("false"));
    addBad(text("maybe"), "not true or false");
  }
  if (rule.type === "array" && !outside) {
    // A copy would carry the secrets inside along, into the code.
    const item = info && !info.holds && firstItem(info.json);
    if (rule.minItems)
      addBad(
        raw(
          rule.minItems === 1 || !item
            ? "[]"
            : `[${Array(rule.minItems - 1)
                .fill(item)
                .join(",")}]`
        ),
        "too few items"
      );
    if (rule.maxItems !== undefined && rule.maxItems < 200 && item)
      addBad(
        raw(
          `[${Array(rule.maxItems + 1)
            .fill(item)
            .join(",")}]`
        ),
        "too many items"
      );
  }
  return { good, bad };
}

/** The example with one character changed so that the pattern refuses it; null when no single change does. */
function breakPattern(rule: FieldRule, info?: PlaceInfo): string | null {
  let pattern: RegExp;
  try {
    pattern = new RegExp(rule.pattern!, "u");
  } catch {
    return null;
  }
  const sample = [rule.example, info?.json]
    .filter((json): json is string => !!json?.startsWith('"'))
    .map((json) => JSON.parse(json) as string)
    .find((s) => pattern.test(s));
  if (!sample) return pattern.test("") ? null : "";
  for (let i = sample.length - 1; i >= 0; i--)
    for (const c of "#x0")
      if (!pattern.test(sample.slice(0, i) + c + sample.slice(i + 1)))
        return sample.slice(0, i) + c + sample.slice(i + 1);
  return pattern.test("") ? null : "";
}

/** `field` with the spec's values added; what the user put there or turned down stays as it is. */
export function withRule(field: CaseField, rule: FieldRule, info?: PlaceInfo): CaseField {
  const { good, bad } = ruleValues(rule, info);
  const known = [...field.good, ...field.bad].map((v) => v.value);
  const dismissed = field.dismissed ?? [];
  const isNew = ({ value }: { value: CaseValue }) =>
    !known.some((k) => sameValue(k, value)) && !dismissed.includes(JSON.stringify(value));
  return {
    ...field,
    required: field.required ?? (rule.required ? "spec" : undefined),
    good: [...field.good, ...good.filter(isNew)],
    bad: [...field.bad, ...bad.filter(isNew)],
  };
}
