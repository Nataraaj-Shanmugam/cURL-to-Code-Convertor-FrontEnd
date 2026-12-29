/**
 * A body value as the code generators see it: JSON (or XML turned into the same shape) with numbers kept
 * exactly as written, and object keys kept in their original order.
 *
 * JavaScript numbers lose digits past 2^53 and cannot tell `1` from `1.0`, but the generated Java has to:
 * a field is Integer, Long, BigInteger, Double or BigDecimal depending on the literal. So numbers stay text.
 */

export type NumberKind = "int" | "float" | "decimal";

/** An exactly kept number. `int` has no fraction or exponent; `decimal` is a fraction a double would round. */
export interface ExactNumber {
  readonly kind: NumberKind;
  readonly text: string;
}

export type BodyValue = null | boolean | string | ExactNumber | BodyValue[] | BodyObject;

/** An object with its keys in source order (a plain JS object would move integer-like keys first). */
export class BodyObject {
  readonly entries = new Map<string, BodyValue>();
  set(key: string, value: BodyValue): void {
    this.entries.set(key, value);
  }
  get size(): number {
    return this.entries.size;
  }
}

export const isNumber = (v: BodyValue): v is ExactNumber =>
  typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof BodyObject);

export const isObject = (v: BodyValue): v is BodyObject => v instanceof BodyObject;

/** The type of a value, at the level the POJO generator compares list items ("same type"). */
export function valueType(v: BodyValue): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return "bool";
  if (typeof v === "string") return "str";
  if (Array.isArray(v)) return "list";
  if (v instanceof BodyObject) return "dict";
  return v.kind;
}

// ── numbers ──────────────────────────────────────────────────────────────────

interface DecimalParts {
  negative: boolean;
  /** Coefficient digits with no leading zeros ("" for zero). */
  digits: string;
  /** Value = digits * 10^exp. */
  exp: number;
}

const DECIMAL_TEXT = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

function decimalParts(text: string): DecimalParts | null {
  const m = DECIMAL_TEXT.exec(text.replace(/_/g, ""));
  if (!m) return null;
  const intPart = m[2] ?? "";
  const frac = m[3] ?? "";
  if (!intPart && !frac) return null;
  const all = (intPart + frac).replace(/^0+/, "");
  return { negative: m[1] === "-", digits: all, exp: Number(m[4] ?? 0) - frac.length };
}

/** Numeric equality of two decimal texts (1.10 equals 1.1; -0 equals 0). */
function sameDecimal(a: string, b: string): boolean {
  const x = decimalParts(a);
  const y = decimalParts(b);
  if (!x || !y) return false;
  const strip = (p: DecimalParts) => {
    const trimmed = p.digits.replace(/0+$/, "");
    return {
      negative: trimmed ? p.negative : false,
      digits: trimmed,
      exp: p.exp + (p.digits.length - trimmed.length),
    };
  };
  const p = strip(x);
  const q = strip(y);
  return p.digits === q.digits && (!p.digits || (p.exp === q.exp && p.negative === q.negative));
}

/**
 * Python's repr() of a float: the shortest digits that round-trip, in fixed notation (always with a fraction)
 * for decimal exponents -4..15, else d.ddde+XX.
 */
export function pyFloatRepr(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  if (value === 0) return Object.is(value, -0) ? "-0.0" : "0.0";
  const [mantissa, expText] = value.toExponential().split("e") as [string, string];
  const negative = mantissa.startsWith("-");
  const digits = mantissa.replace("-", "").replace(".", "");
  const exp = Number(expText);
  const sign = negative ? "-" : "";
  if (exp < -4 || exp >= 16) {
    const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    const e = Math.abs(exp).toString().padStart(2, "0");
    return `${sign}${m}e${exp < 0 ? "-" : "+"}${e}`;
  }
  if (exp < 0) return `${sign}0.${"0".repeat(-exp - 1)}${digits}`;
  const intDigits =
    digits.length > exp + 1 ? digits.slice(0, exp + 1) : digits.padEnd(exp + 1, "0");
  const frac = digits.slice(exp + 1) || "0";
  return `${sign}${intDigits}.${frac}`;
}

/** Python's str() of decimal.Decimal(text) (to-scientific-string). */
export function pyDecimalStr(text: string): string {
  const lower = text.trim().toLowerCase().replace(/_/g, "");
  if (/^[+-]?(inf|infinity)$/.test(lower)) return lower.startsWith("-") ? "-Infinity" : "Infinity";
  const p = decimalParts(lower);
  if (!p) return text;
  const coefficient = p.digits || "0";
  const sign = p.negative ? "-" : "";
  const adjusted = p.exp + coefficient.length - 1;
  if (p.exp <= 0 && adjusted >= -6) {
    if (p.exp === 0) return sign + coefficient;
    const point = coefficient.length + p.exp;
    return point > 0
      ? `${sign}${coefficient.slice(0, point)}.${coefficient.slice(point)}`
      : `${sign}0.${"0".repeat(-point)}${coefficient}`;
  }
  const rest = coefficient.slice(1);
  return `${sign}${coefficient[0]}${rest ? `.${rest}` : ""}E${adjusted >= 0 ? "+" : ""}${adjusted}`;
}

/** Python's float(text) syntax (underscores between digits allowed), finite numbers only. */
const PY_FLOAT =
  /^[+-]?(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/;

/**
 * A number with a fraction or exponent, as the 3.0 back end read it: a float when a double holds it exactly
 * (as written), otherwise a decimal, so the value is not rounded or turned into infinity.
 */
export function exactFloat(text: string): ExactNumber | null {
  const t = text.trim();
  if (!PY_FLOAT.test(t)) return null;
  const value = Number(t.replace(/_/g, ""));
  if (Number.isFinite(value) && sameDecimal(pyFloatRepr(value), t))
    return { kind: "float", text: t };
  return { kind: "decimal", text: t };
}

export const intValue = (n: ExactNumber): bigint =>
  BigInt(n.text.replace(/_/g, "").replace(/^\+/, ""));

export const floatValue = (n: ExactNumber): number => Number(n.text.replace(/_/g, ""));

/** Python str() of the number (what an f-string writes). */
export function pyNumberStr(n: ExactNumber): string {
  if (n.kind === "int") return intValue(n).toString();
  if (n.kind === "float") return pyFloatRepr(floatValue(n));
  return pyDecimalStr(n.text);
}

// ── JSON ─────────────────────────────────────────────────────────────────────

class JsonSyntaxError extends Error {}

/**
 * JSON.parse with numbers kept exact and key order kept. Throws on anything JSON.parse would reject
 * (and on NaN/Infinity, which only Python accepts).
 */
export function parseJsonExact(text: string): BodyValue {
  let i = 0;
  const ws = () => {
    while (i < text.length && " \t\n\r".includes(text[i]!)) i++;
  };
  const fail = (): never => {
    throw new JsonSyntaxError(`Invalid JSON at position ${i}`);
  };
  const value = (depth: number): BodyValue => {
    if (depth > 5000) fail();
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const obj = new BodyObject();
      ws();
      if (text[i] === "}") {
        i++;
        return obj;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail();
        const key = string();
        ws();
        if (text[i] !== ":") fail();
        i++;
        obj.set(key, value(depth + 1));
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return obj;
        }
        fail();
      }
    }
    if (c === "[") {
      i++;
      const arr: BodyValue[] = [];
      ws();
      if (text[i] === "]") {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(value(depth + 1));
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return arr;
        }
        fail();
      }
    }
    if (c === '"') return string();
    if (text.startsWith("true", i)) {
      i += 4;
      return true;
    }
    if (text.startsWith("false", i)) {
      i += 5;
      return false;
    }
    if (text.startsWith("null", i)) {
      i += 4;
      return null;
    }
    const m = /^-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 4096));
    if (!m) return fail();
    const numText = m[0];
    i += numText.length;
    if (!m[1] && !m[2]) return { kind: "int", text: numText };
    return exactFloat(numText) ?? fail();
  };
  const string = (): string => {
    // Find the closing quote, then let JSON.parse do the escapes (it rejects raw control characters, as Python does).
    const start = i;
    i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) fail();
    i++;
    try {
      return JSON.parse(text.slice(start, i)) as string;
    } catch {
      return fail();
    }
  };
  const result = value(0);
  ws();
  if (i !== text.length) fail();
  return result;
}

/**
 * Whether turning this JSON text into a JavaScript object would change it: a number JavaScript writes back
 * differently (an integer past 2^53, a fraction a double rounds, 10.0 or 1e2), or an integer-like key that a
 * JavaScript object moves ahead of the others. False for text that is not JSON.
 */
export function jsonLosesDigits(text: string): boolean {
  // Cheap pre-check: only a long digit run, a fraction or exponent, or an integer-like key (perhaps written
  // with \u escapes) can change.
  if (!/\d{16}|\d[.eE]|"(?:0|[1-9]\d*)"\s*:|\\u/.test(text)) return false;
  let value: BodyValue;
  try {
    value = parseJsonExact(text);
  } catch {
    return false;
  }
  const changes = (v: BodyValue): boolean => {
    if (Array.isArray(v)) return v.some(changes);
    if (v instanceof BodyObject) {
      const keys = [...v.entries.keys()];
      const jsOrder = Object.keys(Object.fromEntries(keys.map((k) => [k, 0])));
      if (jsOrder.some((k, i) => k !== keys[i])) return true;
      return [...v.entries.values()].some(changes);
    }
    if (v === null || typeof v !== "object") return false;
    if (v.kind === "decimal") return true;
    if (v.kind === "float") return String(Number(v.text)) !== v.text;
    const n = intValue(v);
    return n > BigInt(Number.MAX_SAFE_INTEGER) || n < -BigInt(Number.MAX_SAFE_INTEGER);
  };
  return changes(value);
}

/** A value from a JS object (the editor sends a JSON body as an object), read the way the back end read it. */
export function fromJs(value: unknown): BodyValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (Number.isInteger(value) && Math.abs(value) < 1e21)
      return { kind: "int", text: String(value) };
    return { kind: "float", text: String(value) };
  }
  if (Array.isArray(value)) return value.map(fromJs);
  if (typeof value === "object") {
    const obj = new BodyObject();
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) obj.set(k, fromJs(v));
    return obj;
  }
  return String(value);
}

/** Python json.dumps(value, ensure_ascii=False): ", " and ": " separators, floats in Python's repr. */
export function pyJsonDumps(value: BodyValue): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(pyJsonDumps).join(", ")}]`;
  if (value instanceof BodyObject) {
    return `{${[...value.entries].map(([k, v]) => `${JSON.stringify(k)}: ${pyJsonDumps(v)}`).join(", ")}}`;
  }
  return value.kind === "decimal" ? value.text : pyNumberStr(value);
}

/** Python repr() of a string: single quotes unless the text has a ' and no ". */
function pyStrRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (ch === "\\") out += "\\\\";
    else if (ch === quote) out += `\\${quote}`;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 0x20 || code === 0x7f) out += `\\x${code.toString(16).padStart(2, "0")}`;
    else out += ch;
  }
  return quote + out + quote;
}

/** Python str() of a value (what the 3.0 back end wrote when a String field got a non-string value). */
export function pyStr(value: BodyValue, nested = false): string {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "string") return nested ? pyStrRepr(value) : value;
  if (Array.isArray(value)) return `[${value.map((v) => pyStr(v, true)).join(", ")}]`;
  if (value instanceof BodyObject) {
    return `{${[...value.entries].map(([k, v]) => `${pyStrRepr(k)}: ${pyStr(v, true)}`).join(", ")}}`;
  }
  return value.kind === "decimal" && nested
    ? `Decimal('${pyDecimalStr(value.text)}')`
    : pyNumberStr(value);
}

/** The value as compact JSON text, every number as it is written. */
export function exactJson(value: BodyValue): string {
  if (value === null || typeof value === "boolean") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(exactJson).join(",")}]`;
  if (value instanceof BodyObject)
    return `{${[...value.entries].map(([k, v]) => `${JSON.stringify(k)}:${exactJson(v)}`).join(",")}}`;
  return value.text;
}

/** Text that is the same for equal JSON values: numbers by value (10.50 is 10.5), object keys in any order. */
export function canonicalJson(value: BodyValue): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value instanceof BodyObject)
    return `{${[...value.entries]
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .sort()
      .join(",")}}`;
  if (value === null || typeof value !== "object") return exactJson(value);
  const parts = decimalParts(value.text);
  if (!parts) return value.text;
  const digits = parts.digits.replace(/0+$/, "");
  if (!digits) return "0";
  return `${parts.negative ? "-" : ""}${digits}e${parts.exp + parts.digits.length - digits.length}`;
}

/** Whether two JSON texts hold equal values; text that is not JSON equals only itself. */
export function sameJson(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return canonicalJson(parseJsonExact(a)) === canonicalJson(parseJsonExact(b));
  } catch {
    return false;
  }
}

/** a compared with b as numbers: negative, zero or positive. Both are JSON number texts. */
export function compareNumbers(a: string, b: string): number {
  const [x, y] = [decimalParts(a), decimalParts(b)];
  if (!x || !y) return NaN;
  const low = Math.min(x.exp, y.exp);
  const big = (p: DecimalParts) =>
    BigInt(p.digits || "0") * 10n ** BigInt(p.exp - low) * (p.negative ? -1n : 1n);
  const difference = big(x) - big(y);
  return difference > 0n ? 1 : difference < 0n ? -1 : 0;
}

/** a + b, written plainly, for JSON number texts of ordinary size. */
export function addNumbers(a: string, b: string): string {
  const [x, y] = [decimalParts(a)!, decimalParts(b)!];
  const low = Math.min(x.exp, y.exp, 0);
  const big = (p: DecimalParts) =>
    BigInt(p.digits || "0") * 10n ** BigInt(p.exp - low) * (p.negative ? -1n : 1n);
  const sum = big(x) + big(y);
  const digits = (sum < 0n ? -sum : sum).toString().padStart(1 - low, "0");
  const text = low ? `${digits.slice(0, low)}.${digits.slice(low)}` : digits;
  return `${sum < 0n ? "-" : ""}${text}`;
}
