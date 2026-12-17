/**
 * URL helpers that behave like Python's urllib.parse, which the 3.0 parser used.
 * WHATWG URL is not used on purpose: it percent-encodes `{id}` path templates and lowercases hosts.
 */
import { wellFormed } from "@/lib/curl/tokenizer";

export interface UrlParts {
  scheme: string;
  /** Everything between `//` and the path, credentials included. */
  netloc: string;
  path: string;
  query: string;
  fragment: string;
  /** Text before the last `@` of netloc, or null. */
  userinfo: string | null;
  /** netloc without credentials. */
  host: string;
}

const URL_SHAPE = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#([\s\S]*))?$/;

/** Splits an absolute URL. Returns null when it has no `scheme://`. */
export function splitUrl(url: string): UrlParts | null {
  const m = URL_SHAPE.exec(url);
  if (!m) return null;
  const netloc = m[2] ?? "";
  const at = netloc.lastIndexOf("@");
  return {
    scheme: (m[1] ?? "").toLowerCase(),
    netloc,
    path: m[3] ?? "",
    query: m[4] ?? "",
    fragment: m[5] ?? "",
    userinfo: at >= 0 ? netloc.slice(0, at) : null,
    host: at >= 0 ? netloc.slice(at + 1) : netloc,
  };
}

/** Splits userinfo into user and password (password null when there is no colon). */
export function splitUserinfo(userinfo: string): { user: string; password: string | null } {
  const colon = userinfo.indexOf(":");
  return colon < 0 ? { user: userinfo, password: null } : { user: userinfo.slice(0, colon), password: userinfo.slice(colon + 1) };
}

const PERCENT_RUN = /(?:%[0-9A-Fa-f]{2})+/g;
const decoder = new TextDecoder("utf-8");

/** Python's unquote: decodes %XX runs as UTF-8, replacing bad bytes; leaves malformed escapes as they are. */
export function unquote(text: string): string {
  if (!text.includes("%")) return text;
  return text.replace(PERCENT_RUN, (run) => {
    const bytes = new Uint8Array(run.length / 3);
    for (let k = 0; k < bytes.length; k++) bytes[k] = parseInt(run.slice(k * 3 + 1, k * 3 + 3), 16);
    return decoder.decode(bytes);
  });
}

/** Python's unquote_plus: `+` is a space. */
export function unquotePlus(text: string): string {
  return unquote(text.replace(/\+/g, " "));
}

/** Python's quote(text) with safe="/": encodes everything but letters, digits, `_.-~` and `/`. */
export function quote(text: string): string {
  return encodeURIComponent(wellFormed(text))
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%2F/g, "/");
}

/**
 * Python's parse_qs(query, keep_blank_values=True), with a single value unwrapped.
 * Blank values are kept (`?a=&b` gives a: "", b: ""); the 3.0 parser dropped them.
 */
export function parseQuery(query: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const field of query.split("&")) {
    if (!field) continue;
    const eq = field.indexOf("=");
    const name = unquotePlus(eq < 0 ? field : field.slice(0, eq));
    const value = eq < 0 ? "" : unquotePlus(field.slice(eq + 1));
    const prev = Object.prototype.hasOwnProperty.call(out, name) ? out[name] : undefined;
    if (prev === undefined) putKey(out, name, value);
    else if (Array.isArray(prev)) prev.push(value);
    else putKey(out, name, [prev, value]);
  }
  return out;
}

/** Sets an own property, so a key such as `__proto__` from user input stays plain data. */
export function putKey<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}
