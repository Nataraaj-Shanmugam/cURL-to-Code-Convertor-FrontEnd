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
const PLAIN_PART =
  /^([a-z]{0,15}([-_.][a-z]{1,15})*\d{0,2}|\d{4}-\d{2}(-\d{2})?(-[a-z]+)?|v?\d{1,3}(\.\d{1,3})*)$/i;

/** Too short, a plain word or a plain address: found in another command, it is most likely not the secret. */
const saysNothing = (value: string): boolean => {
  const address = /^\w+:\/\/[^/?#@]*([^?#@]*)$/.exec(value);
  return (
    value.length < 8 ||
    /^[a-z]{1,15}$/i.test(value) ||
    (!!address && address[1]!.split("/").every((part) => PLAIN_PART.test(part)))
  );
};

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

interface Address {
  /** In small letters, without the usual port. */
  host: string;
  path: string[];
  query: Array<[string, string]>;
}

function addressOf(text: string): Address | null {
  const read =
    /^(?:\w+:\/\/(?:[^/?#@]*@)?([\w.-]+(?::\d+)?)|([\w-]+(?:\.[\w-]+)+(?::\d+)?)(?=\/))([^?#]*)(?:\?([^#]*))?/.exec(
      text
    );
  if (!read) return null;
  return {
    host: (read[1] ?? read[2]!).toLowerCase().replace(/:(80|443)$/, ""),
    path: read[3]!.split("/"),
    query: (read[4] ?? "").split("&").map((pair) => {
      const at = pair.indexOf("=");
      return at < 0 ? [pair, ""] : [decoded(pair.slice(0, at)), decoded(pair.slice(at + 1))];
    }),
  };
}

/** A part of a secret address where the request itself calls that address. */
interface AddressPart extends KnownSecret {
  /** Where it stands in the path: found there however short it is. */
  index?: number;
}

/**
 * The secret parts of an address, for a command that calls it: its path and query are the request's own there, so the
 * address as a whole is nowhere. On another path of the same host, only a part that can't be a plain ID counts.
 */
function partsOf({ name, value }: KnownSecret, called: Address | null): AddressPart[] {
  const own = called && !saysNothing(value) ? addressOf(value) : null;
  if (!own || own.host !== called!.host) return [];
  while (own.path.length > 1 && !own.path[own.path.length - 1]) own.path.pop();
  const same = own.path.every((part, i) => decoded(part) === decoded(called!.path[i] ?? ""));
  const at = own.path.flatMap((part, index) => (PLAIN_PART.test(part) ? [] : [index]));
  // Not application/json, a version or a date.
  const given = own.query
    .map(([, text]) => text)
    .filter((text) => !text.split("/").every((piece) => PLAIN_PART.test(piece)));
  // Numbered before any is left out: a part has one name in every command.
  const names = [...new Set([...at.map((index) => decoded(own.path[index]!)), ...given])];
  const named = (text: string): KnownSecret => {
    const n = names.indexOf(text);
    return { name: `${name}Part${n ? n + 1 : ""}`, value: text };
  };
  const strong = (text: string) => text.length >= 12 && /\d/.test(text) && /[a-z]/i.test(text);
  return [
    ...at
      .map((index) => ({ ...named(decoded(own.path[index]!)), ...(same && { index }) }))
      .filter((p) => same || strong(p.value)),
    ...given.filter((text) => (same ? text.length >= 8 : strong(text))).map(named),
  ];
}

/** Half of an emoji can't be encoded. */
const encodedOrSame = (text: string): string => {
  try {
    return encodeURIComponent(text);
  } catch {
    return text;
  }
};

/** How a value can be written: as it is, in an address, in JSON, and each between single quotes. */
const spellings = (value: string): string[] => {
  const encoded = encodedOrSame(value);
  const forms = [value, JSON.stringify(value).slice(1, -1), encoded];
  forms.push(
    forms[2]!.replace(/%20/g, "+"),
    forms[2]!.replace(/%../g, (hex) => hex.toLowerCase()),
    // As browsers and shells write it: every sign encoded, "!" in Chrome's $'…', and between double quotes.
    forms[2]!.replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`),
    forms[1]!.replace(/!/g, "\\u0021"),
    value.replace(/[$`"\\]/g, "\\$&")
  );
  // PHP writes / as \/ in JSON.
  if (value.includes("/")) forms.push(forms[1]!.replace(/\//g, "\\/"));
  return [...new Set(forms.flatMap((f) => [f, f.replace(/'/g, "'\\''")]))];
};

const plain = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A number is not found in a longer one. */
const pattern = (value: string): string =>
  /^\d+$/.test(value) ? `(?<![\\d.])${value}(?!\\d|\\.\\d)` : plain(value);

interface Told {
  secret: KnownSecret;
  forms: string[];
  /** Any of the forms. */
  found: RegExp;
}

const made = new WeakMap<KnownSecret, Told | null>();
function told(secret: AddressPart): Told | null {
  let known = made.get(secret);
  if (known === undefined) {
    const { value, index } = secret;
    // An address is the same one with another query, and without its https.
    const address = /^\w+:\/\/[^?#]*/.exec(value)?.[0];
    const forms =
      saysNothing(value) && index === undefined
        ? []
        : [
            value,
            ...(address && !saysNothing(address)
              ? [address, address.replace(/^\w+:\/\/|\/$/g, "")]
              : []),
          ].flatMap(spellings);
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
  const called = addressOf(`${base}${parsed.endpoint ?? ""}`);
  const parts = known.flatMap((s) => partsOf(s, called));
  // The request can repeat such a part in its body or a header.
  const all = telling([...known, ...parts.map(({ name, value }) => ({ name, value }))]);
  // Most commands hold none of them.
  if (!all.length && !parts.length) return { parsed, used: [] };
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

  const sources: Record<Place, Source> = {};
  for (const part of pathParts(out)) {
    if (part.name) continue;
    const here = parts.find((p) => p.index === part.index);
    if (here) used.add(here);
    const secret = here ?? secretIn(part.value);
    if (!secret) continue;
    const base = linkName(secret.name) + (part.value === secret.value ? "" : "Part");
    const taken = new Set((out.path_parameters ?? []).map(String));
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}${n}`;
    out = namePathPart(out, part.index, name);
    sources[`path ${name}`] = {
      kind: "secret",
      name: settingName(part.value === secret.value ? secret.name : name),
    };
  }

  for (const p of listPlaces(out)) {
    if (p.type !== "text" && p.type !== "number") continue;
    const text = placeText(p.json);
    const secret = secretIn(text);
    if (!secret || sources[p.place] || out.test_design?.sources?.[p.place]) continue;
    // A place that is secret by its name is already looked after; of an address, only what follows such a name is.
    if (p.secret && !text.includes("://")) continue;
    const name = text === secret.value ? secret.name : `${secret.name} ${p.label}`;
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
            /(^|&)([^&=]+)(?=[=&]|$)/g,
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
  const port = /^(?:\w+:\/\/)?(?:[^/?#]*@)?([^/?#]*)/.exec(baseUrl)?.[1] ?? "";
  const hosts = port ? [port, port.replace(/:\d+$/, "")] : [];
  const forms = [...names.keys()].sort((a, b) => b.length - a.length);
  // A {{name}} that is there already stays whole.
  const any = new RegExp(["\\{\\{[\\w.$ -]*\\}\\}", ...forms.map(pattern)].join("|"), "g");
  return text.replace(any, (whole, at: number) => {
    const name = names.get(whole) ?? names.get(whole.replace(/^\{\{\s*|\s*\}\}$/g, ""));
    return name === undefined || hosts.includes(wordAt(text, at, at + whole.length))
      ? whole
      : `{{${name}}}`;
  });
}

/** A command that can't be read, without them: also the parts of an address that it seems to call. */
export function withoutKnown(command: string, known: readonly KnownSecret[]): string {
  const called = addressOf(/\w+:\/\/[^\s'"^]+/.exec(command)?.[0] ?? "");
  const parts = known.flatMap((s) => partsOf(s, called));
  return withNames(command, [...known, ...parts]);
}

/** api.acme.com around the "acme" from `start` to `end`. */
const wordAt = (text: string, start: number, end: number): string =>
  /[\w.-]*$/.exec(text.slice(Math.max(0, start - 300), start))![0] +
  text.slice(start, end) +
  /^[\w.-]*/.exec(text.slice(end, end + 300))![0];
