/**
 * Values inside a body's text: where each JSON value or XML element stands, so one can be replaced by an
 * environment variable or a value made while the test runs, with the rest of the text sent exactly as given.
 */
import { REDACTED_PLACEHOLDER, redactFieldValue } from "@/lib/utils/redaction";
import { BodyObject, isNumber, type BodyValue } from "./values";

/** How a value is written into the text around it. */
export type BodyEncoding =
  /** Inside a JSON string: quotes are part of the text around it. */
  | "json"
  /** A JSON number, or any value as JSON. */
  | "raw"
  | "form"
  | "xml";

export interface BodyHole<V> {
  value: V;
  encoding: BodyEncoding;
}

export type BodyPiece<V> = string | BodyHole<V>;

export interface Span {
  start: number;
  end: number;
}

/** Escapes a key for a JSON Pointer. */
export const pointerKey = (key: string | number): string =>
  String(key).replace(/~/g, "~0").replace(/\//g, "~1");

export const pointerParts = (pointer: string): string[] =>
  pointer === ""
    ? []
    : pointer
        .slice(1)
        .split("/")
        .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));

/** The JSON value at `pointer`, or undefined. */
export function atPointer(value: BodyValue | undefined, pointer: string): BodyValue | undefined {
  let node = value;
  for (const part of pointerParts(pointer)) {
    if (node instanceof BodyObject) node = node.entries.get(part);
    else if (Array.isArray(node)) node = /^\d+$/.test(part) ? node[Number(part)] : undefined;
    else return undefined;
  }
  return node;
}

/**
 * Where each value of valid JSON `text` stands, by JSON Pointer; a string's span includes its quotes. A key given
 * twice keeps its last place, the one a JSON reader keeps.
 */
export function locateJson(text: string): Map<string, Span> {
  const spans = new Map<string, Span>();
  let i = 0;
  const ws = () => {
    while (i < text.length && " \t\n\r".includes(text[i]!)) i++;
  };
  const string = (): string => {
    const start = i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    i++;
    return text.slice(start, i);
  };
  const value = (pointer: string) => {
    ws();
    const start = i;
    const c = text[i];
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      i++;
      ws();
      for (let n = 0; text[i] !== close; n++) {
        if (i >= text.length) throw new Error("Invalid JSON");
        let key = String(n);
        if (c === "{") {
          key = JSON.parse(string()) as string;
          ws();
          i++; // :
        }
        value(`${pointer}/${pointerKey(key)}`);
        ws();
        if (text[i] === ",") {
          i++;
          ws();
        }
      }
      i++;
    } else if (c === '"') string();
    else while (i < text.length && !/[\s,\]}]/.test(text[i]!)) i++;
    spans.set(pointer, { start, end: i });
  };
  value("");
  return spans;
}

export interface XmlSpot {
  /** "/order/item[2]/sku", or "/order/@id" for an attribute. */
  path: string;
  /** The whole element, or the attribute with the space before it. */
  outer: Span;
  /** The text inside the element's tags, or inside the attribute's quotes. */
  inner: Span;
  /** The value, with entities read; null for an element that holds other elements. */
  value: string | null;
}

const XML_ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const xmlDecode = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, ref: string) =>
    ref[0] === "#"
      ? String.fromCodePoint(
          ref[1]!.toLowerCase() === "x" ? parseInt(ref.slice(2), 16) : Number(ref.slice(1))
        )
      : (XML_ENTITIES[ref] ?? m)
  );

/** Elements and attributes of well-formed XML, in document order. The second <item> of a parent is item[2]. */
export function locateXml(text: string): XmlSpot[] {
  const spots: XmlSpot[] = [];
  const stack: Array<{ spot: XmlSpot; counts: Map<string, number>; leaf: boolean }> = [];
  const root = new Map<string, number>();
  const tags =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?[^>]*>|<(\/?)([^\s/>]+)((?:"[^"]*"|'[^']*'|[^"'>])*?)(\/?)>/g;
  for (let m = tags.exec(text); m; m = tags.exec(text)) {
    if (m[2] === undefined) continue;
    const at = m.index;
    const end = at + m[0].length;
    if (m[1]) {
      const open = stack.pop();
      if (!open) break;
      open.spot.outer.end = end;
      open.spot.inner.end = at;
      if (open.leaf)
        open.spot.value = xmlDecode(
          text
            .slice(open.spot.inner.start, at)
            .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, t: string) => t.replace(/&/g, "&amp;"))
            .replace(/<!--[\s\S]*?-->/g, "")
        );
      continue;
    }
    const parent = stack[stack.length - 1];
    if (parent) parent.leaf = false;
    const counts = parent?.counts ?? root;
    const n = (counts.get(m[2]) ?? 0) + 1;
    counts.set(m[2], n);
    const path = `${parent?.spot.path ?? ""}/${m[2]}${n > 1 ? `[${n}]` : ""}`;
    const spot: XmlSpot = {
      path,
      outer: { start: at, end },
      inner: { start: end, end },
      value: m[4] ? "" : null,
    };
    spots.push(spot);
    const attrsAt = at + 1 + m[2].length;
    for (const a of (m[3] ?? "").matchAll(/(\s+)([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
      const start = attrsAt + a.index;
      const attrEnd = start + a[0].length;
      const inside = (a[4] ?? a[5])!;
      spots.push({
        path: `${path}/@${a[2]}`,
        outer: { start, end: attrEnd },
        inner: { start: attrEnd - 1 - inside.length, end: attrEnd - 1 },
        value: xmlDecode(inside),
      });
    }
    if (!m[4]) stack.push({ spot, counts: new Map(), leaf: true });
  }
  return spots;
}

/** `text` cut at `spans` (which don't overlap), with a hole at each. */
export function cutHoles<V>(
  text: string,
  spans: Array<{ span: Span; hole: BodyHole<V> }>
): Array<BodyPiece<V>> {
  const out: Array<BodyPiece<V>> = [];
  let at = 0;
  for (const { span, hole } of [...spans].sort((a, b) => a.span.start - b.span.start)) {
    if (span.start < at) continue; // inside a hole already cut
    if (span.start > at) out.push(text.slice(at, span.start));
    out.push(hole);
    at = span.end;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const PROBE = "\u0000";

/** A count of language-model tokens (max_tokens: 1000) is a setting, whatever the word "token" says. */
const TOKEN_COUNT = /tokens$/i;

const plain = (v: BodyValue): unknown => {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(plain);
  if (v instanceof BodyObject) {
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [k, item] of v.entries) out[k] = plain(item);
    return { ...out };
  }
  return Number(v.text);
};

/**
 * The values of a JSON body that the secret rules mask, by JSON Pointer, with the name each one's variable is
 * made from: the nearest key above it.
 */
export function secretPlaces(
  value: BodyValue | undefined
): Array<{ pointer: string; name: string }> {
  if (value === undefined || value === null || typeof value !== "object" || isNumber(value))
    return [];
  const before = plain(value);
  const after = redactFieldValue("data", before, { placeholder: PROBE });
  const out: Array<{ pointer: string; name: string }> = [];
  const walk = (a: unknown, b: unknown, pointer: string, name: string) => {
    // A saved suite holds [REDACTED] in the place of a secret: it stays one until it has a value again.
    if (a === REDACTED_PLACEHOLDER) {
      out.push({ pointer, name: name || "SECRET" });
      return;
    }
    if (a === b) return;
    if (Array.isArray(a) && Array.isArray(b))
      a.forEach((item, i) => walk(item, b[i], `${pointer}/${i}`, name));
    else if (a && b && typeof a === "object" && typeof b === "object")
      for (const key of Object.keys(a))
        walk(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
          `${pointer}/${pointerKey(key)}`,
          key
        );
    else if (typeof a !== "number" || !TOKEN_COUNT.test(name))
      out.push({ pointer, name: name || "SECRET" });
  };
  walk(before, after, "", "");
  return out;
}

/** The elements and attributes of an XML body whose names or values the secret rules mask. */
export function secretXmlPlaces(text: string): Array<{ spot: XmlSpot; name: string }> {
  return locateXml(text).flatMap((spot) => {
    if (!spot.value?.trim()) return [];
    const name = /([^/@[\]]+)(?:\[\d+\])?$/.exec(spot.path)![1]!.replace(/^.*:/, "");
    if (spot.value === REDACTED_PLACEHOLDER) return [{ spot, name }];
    const masked = redactFieldValue("data", { [name]: spot.value }, { placeholder: PROBE });
    return (masked as Record<string, unknown>)[name] === spot.value ? [] : [{ spot, name }];
  });
}

export interface FormPair {
  /** As written: still encoded. */
  rawName: string;
  /** Null for a piece with no "=". */
  rawValue: string | null;
  name: string;
  value: string;
  span: Span;
}

const formDecode = (text: string): string => {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
};

/** The pairs of an application/x-www-form-urlencoded body, with where each value stands. */
export function formPairs(text: string): FormPair[] {
  let at = 0;
  return text.split("&").map((piece) => {
    const start = at;
    at += piece.length + 1;
    const eq = piece.indexOf("=");
    const rawName = eq < 0 ? piece : piece.slice(0, eq);
    const rawValue = eq < 0 ? null : piece.slice(eq + 1);
    return {
      rawName,
      rawValue,
      name: formDecode(rawName),
      value: formDecode(rawValue ?? ""),
      span: { start: eq < 0 ? start + piece.length : start + eq + 1, end: start + piece.length },
    };
  });
}
