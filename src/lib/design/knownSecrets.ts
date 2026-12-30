/**
 * Values that an imported file calls secret, found again in a command the file does not know: another one they were
 * pasted into, or the same one after an edit. The request's own host is left alone.
 */
import type { ParsedCurl } from "@/types/curl";
import type { Place, Source } from "@/types/design";
import { bodyText } from "@/lib/codegen/model";
import { linkName, placeText, settingName } from "./importDesign";
import { bodyKind, listPlaces } from "./places";
import { namePathPart, pathParts } from "./sources";

export interface KnownSecret {
  name: string;
  value: string;
}

/** /services/v2/chat-hooks/2016-06-01: parts of an address that say what it is, not who may use it. */
const PLAIN_PART = /^([a-z]*\d{0,2}|\d{1,4})([-_.]([a-z]+\d{0,2}|\d{1,4}))*$/i;

/** Too short, a plain word or a plain address: found in another command, it is most likely not the secret. */
const saysNothing = (value: string): boolean => {
  const address = /^\w+:\/\/[^/?#@]*([^?#@]*)$/.exec(value);
  return (
    value.length < 8 ||
    /^[a-z]{1,15}$/i.test(value) ||
    (!!address && address[1]!.split("/").every((part) => PLAIN_PART.test(part)))
  );
};

/** "a.com:8080" of an address, without a user name. */
const hostOf = (address: string): string =>
  /^(?:\w+:\/\/)?(?:[^/?#]*@)?([^/?#]*)/.exec(address)?.[1] ?? "";

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The secret parts of an address, for a command that calls it: its path and query are the request's own there. */
function partsOf({ name, value }: KnownSecret, baseUrl: string): KnownSecret[] {
  if (!/^\w+:\/\//.test(value) || hostOf(value) !== hostOf(baseUrl)) return [];
  const parts = value
    .split(/[/?#&=]/)
    .slice(3)
    .filter((part) => !PLAIN_PART.test(part))
    .map(decoded);
  return [...new Set(parts)].map((part, i) => ({
    name: `${name}Part${i ? i + 1 : ""}`,
    value: part,
  }));
}

/** How a value can be written: as it is, in an address, in JSON, and each between single quotes. */
const spellings = (value: string): string[] => {
  const forms = [value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value)];
  forms.push(
    forms[2]!.replace(/%20/g, "+"),
    forms[2]!.replace(/%../g, (hex) => hex.toLowerCase()),
    // As browsers and shells write it: every sign encoded, "!" in Chrome's $'…', and between double quotes.
    forms[2]!.replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`),
    forms[1]!.replace(/!/g, "\\u0021"),
    value.replace(/[$`"\\]/g, "\\$&")
  );
  return [...new Set(forms.flatMap((f) => [f, f.replace(/'/g, "'\\''")]))];
};

const plain = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A number is not found in a longer one. */
const pattern = (value: string): string =>
  /^\d+$/.test(value) ? `(?<!\\d)${value}(?!\\d)` : plain(value);

interface Told {
  secret: KnownSecret;
  forms: string[];
  /** Any of the forms. */
  found: RegExp;
}

const made = new WeakMap<KnownSecret, Told | null>();
function told(secret: KnownSecret): Told | null {
  let known = made.get(secret);
  if (known === undefined) {
    const forms = saysNothing(secret.value) ? [] : spellings(secret.value);
    known = forms.length
      ? { secret, forms, found: new RegExp(forms.map(pattern).join("|")) }
      : null;
    made.set(secret, known);
  }
  return known;
}

/** The ones that can be told, the longest first. */
const telling = (known: readonly KnownSecret[]): Told[] =>
  known.flatMap((s) => told(s) ?? []).sort((a, b) => b.secret.value.length - a.secret.value.length);

const holds = (text: string, { forms, found }: Told): boolean =>
  forms.some((form) => text.includes(form)) && found.test(text);

/** The values here are places, which get a source; only a name can still be a secret. */
const KEYED = new Set(["headers", "cookies", "query_params", "form_data"]);
/** The body, the path and the sign-in are looked after on their own. */
const PLACED = new Set(["data", "path_parameters", "auth_config", "test_design"]);

export function withKnownSecrets(
  parsed: ParsedCurl,
  known: readonly KnownSecret[]
): { parsed: ParsedCurl; used: KnownSecret[] } {
  const base = String(parsed.base_url ?? "");
  const all = telling(known.flatMap((s) => [s, ...partsOf(s, base)]));
  // Most commands hold none of them.
  if (!all.length) return { parsed, used: [] };
  const used = new Set<KnownSecret>();
  /** The first of the secrets in a text; each of them is noted. */
  const secretIn = (text: string): KnownSecret | undefined => {
    const found = all.filter((s) => holds(text, s));
    found.forEach((s) => used.add(s.secret));
    return found[0]?.secret;
  };
  // What is no place of its own, a name or a body that is only text, gets {{name}}. First, since places go by names.
  const named = (text: string): string =>
    secretIn(text) ? withNames(text, [...used], base) : text;
  let out = withNamedParts(parsed, named);
  if (out.query_params !== parsed.query_params)
    out = { ...out, url: withNames(String(out.url ?? ""), [...used], base) };

  for (const part of pathParts(out)) {
    const secret = part.name ? undefined : secretIn(part.value);
    if (!secret) continue;
    const base = linkName(secret.name) + (part.value === secret.value ? "" : "Part");
    const taken = new Set((out.path_parameters ?? []).map(String));
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}${n}`;
    out = namePathPart(out, part.index, name);
  }

  const sources: Record<Place, Source> = {};
  for (const p of listPlaces(out)) {
    if (p.type !== "text" && p.type !== "number") continue;
    const text = placeText(p.json);
    const secret = secretIn(text);
    // A place that is secret by its name, or that has a source, is already looked after.
    if (!secret || p.secret || out.test_design?.sources?.[p.place]) continue;
    const name =
      text === secret.value
        ? secret.name
        : p.kind === "path"
          ? p.label
          : `${secret.name} ${p.label}`;
    sources[p.place] = { kind: "secret", name: settingName(name) };
  }
  // A password is one by its place; the shown command gets its name.
  Object.values(out.auth_config ?? {}).forEach((v) => typeof v === "string" && secretIn(v));
  const user = out.auth_config?.user;
  const own = typeof user === "string" ? secretIn(user) : undefined;
  if (own)
    sources["auth user"] = {
      kind: "secret",
      name: settingName(user === own.value ? own.name : `${own.name} user`),
    };
  if (Object.keys(sources).length)
    out = {
      ...out,
      test_design: { ...out.test_design, sources: { ...sources, ...out.test_design?.sources } },
    };
  return { parsed: out, used: [...used] };
}

/** The request with `named` on all that is no place: names, options, a body that is only text. */
function withNamedParts(parsed: ParsedCurl, named: (text: string) => string): ParsedCurl {
  let out = parsed;
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return named(value);
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [named(k), walk(v)]));
  };
  const renamed = (section: object) =>
    Object.fromEntries(Object.entries(section).map(([k, v]) => [named(k), v]));
  for (const [key, section] of Object.entries(parsed)) {
    if (!section || typeof section !== "object" || PLACED.has(key)) continue;
    const now = KEYED.has(key) ? renamed(section) : walk(section);
    if (JSON.stringify(now) !== JSON.stringify(section)) out = { ...out, [key]: now };
  }
  const kind = bodyKind(parsed);
  if (kind !== "text" && kind !== "json" && kind !== "form") return out;
  const before = bodyText(parsed.data);
  const data =
    kind === "text"
      ? named(before)
      : kind === "json"
        ? before.replace(/"(?:[^"\\]|\\.)*"(?=\s*:)/g, named)
        : before.replace(
            /(^|&)([^&=]+)(?==)/g,
            (_all, and: string, name: string) => and + named(name)
          );
  return data === before
    ? out
    : { ...out, data, ...(out.data_raw !== undefined && { data_raw: data }) };
}

/** The text with {{name}} for each of these values; the request's own host stays as it is. */
export function withNames(
  text: string,
  secrets: readonly KnownSecret[],
  baseUrl: string | undefined = ""
): string {
  const names = new Map<string, string>();
  for (const { secret, forms } of telling(secrets))
    for (const form of forms)
      if (!names.has(form) && text.includes(form)) names.set(form, secret.name);
  if (!names.size) return text;
  const port = hostOf(baseUrl);
  const hosts = port ? [port, port.replace(/:\d+$/, "")] : [];
  const forms = [...names.keys()].sort((a, b) => b.length - a.length);
  // A {{name}} that is there already stays whole.
  const any = new RegExp(["\\{\\{[^{}]*\\}\\}", ...forms.map(pattern)].join("|"), "g");
  return text.replace(any, (whole, at: number) => {
    const name = names.get(whole);
    return name === undefined || hosts.includes(wordAt(text, at, at + whole.length))
      ? whole
      : `{{${name}}}`;
  });
}

/** api.acme.com around the "acme" from `start` to `end`. */
const wordAt = (text: string, start: number, end: number): string =>
  /[\w.-]*$/.exec(text.slice(Math.max(0, start - 300), start))![0] +
  text.slice(start, end) +
  /^[\w.-]*/.exec(text.slice(end, end + 300))![0];
