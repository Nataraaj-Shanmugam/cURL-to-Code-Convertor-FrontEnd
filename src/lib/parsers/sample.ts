/** Sample values that keep to the limits of their schema: a test that sends one should be accepted. */

type Schema = Record<string, unknown>;
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);

/** 0 where it is allowed, else the value nearest to it. */
export function sampleNumber(schema: Schema): number {
  const step = num(schema.multipleOf) ?? (schema.type === "integer" ? 1 : undefined);
  // OpenAPI 3.0 says exclusiveMinimum: true beside the limit, 3.1 gives the limit there.
  const side = (limit: unknown, exclusive: unknown) => {
    const at = num(exclusive) ?? num(limit);
    return at === undefined
      ? undefined
      : { at, open: exclusive === true || num(exclusive) !== undefined };
  };
  const low = side(schema.minimum, schema.exclusiveMinimum);
  const high = side(schema.maximum, schema.exclusiveMaximum);
  if (low && (low.at > 0 || (low.at === 0 && low.open))) {
    if (step) {
      const n = Math.ceil(low.at / step);
      return round((low.open && n * step === low.at ? n + 1 : n) * step);
    }
    if (!low.open) return low.at;
    return high && high.at - low.at <= 1 ? (low.at + high.at) / 2 : low.at + 1;
  }
  if (high && (high.at < 0 || (high.at === 0 && high.open))) {
    if (step) {
      const n = Math.floor(high.at / step);
      return round((high.open && n * step === high.at ? n - 1 : n) * step);
    }
    return high.open ? high.at - 1 : high.at;
  }
  return 0;
}

/** 0.1 * 3 is 0.30000000000000004 to JavaScript. */
const round = (n: number): number => Number(n.toPrecision(12));

/** The text with the length the schema asks for, and in the shape of its pattern where that is a simple one. */
export function sampleText(schema: Schema, usual: string): string {
  const least = num(schema.minLength) ?? 0;
  const most = num(schema.maxLength) ?? Infinity;
  if (typeof schema.pattern === "string") {
    const shaped = fromPattern(schema.pattern, least);
    if (shaped !== null && shaped.length >= least && shaped.length <= most) return shaped;
  }
  if (usual.length > most) return usual.slice(0, most);
  return usual.length < least
    ? usual.repeat(Math.ceil(least / usual.length)).slice(0, least)
    : usual;
}

const CLASSES: Record<string, string> = { d: "1", w: "a", s: " " };

/** A text for ^[A-Z]{3}-\d{4}$ and the like; null for a pattern with groups, choices or anything else. */
function fromPattern(pattern: string, least: number): string | null {
  let out = "";
  let at = 0;
  const body = pattern.replace(/^\^/, "").replace(/\$$/, "");
  while (at < body.length) {
    const atom = /^(?:\[((?:\\.|[^\]\\])+)\]|\\(.)|([^\\[\](){}|*+?.^$]))/s.exec(body.slice(at));
    if (!atom) return null;
    at += atom[0].length;
    const count = /^(?:\{(\d+)(?:,(\d*))?\}|([*+?]))/.exec(body.slice(at));
    if (count) at += count[0].length;
    const one =
      atom[1] !== undefined
        ? inClass(atom[1])
        : atom[2] !== undefined
          ? (CLASSES[atom[2]] ?? (/\w/.test(atom[2]) ? null : atom[2]))
          : atom[3]!;
    if (one === null) return null;
    const few = count?.[1] !== undefined ? Number(count[1]) : 1;
    const many =
      count?.[1] !== undefined
        ? count[2] === undefined
          ? few
          : count[2] === ""
            ? Infinity
            : Number(count[2])
        : count?.[3] && count[3] !== "?"
          ? Infinity
          : 1;
    if (few > 1000) return null;
    // The last atom that may repeat fills up to the shortest length allowed.
    const rest = at >= body.length ? least - out.length : 0;
    out += one.repeat(Math.max(few, Math.min(many, rest, 1000)));
  }
  try {
    return out && new RegExp(pattern, "u").test(out) ? out : null;
  } catch {
    return null;
  }
}

/** One character that [..] takes. */
function inClass(inside: string): string | null {
  try {
    const takes = new RegExp(`^[${inside}]$`, "u");
    return [..."aA1bBxX23456789_-. @/#!0cdefCDEF"].find((c) => takes.test(c)) ?? null;
  } catch {
    return null;
  }
}
