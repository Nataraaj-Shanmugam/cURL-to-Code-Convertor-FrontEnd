/**
 * Values that an imported file calls secret, found again in a command the file does not know: another one they were
 * pasted into, or the same one after an edit. The host is left alone.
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

/** /services/v2/chat-hooks: parts of an address that say what it is, not who may use it. */
const PLAIN_PART = /^[a-z]*([-_.][a-z]+)*\d{0,2}$/i;

/** Too short, a plain word or a plain address: found in another command, it is most likely not the secret. */
const saysNothing = (value: string): boolean => {
  const address = /^\w+:\/\/[^/?#@]*([^?#@]*)$/.exec(value);
  return (
    value.length < 8 ||
    /^[a-z]{1,15}$/i.test(value) ||
    (!!address && address[1]!.split("/").every((part) => PLAIN_PART.test(part)))
  );
};

/** The ones that can be told, the longest first. The secret part of an address is one without the address too. */
const telling = (known: readonly KnownSecret[]): KnownSecret[] =>
  known
    .flatMap((s) => [
      s,
      ...(/^\w+:\/\//.test(s.value)
        ? s.value
            .split(/[/?#&=]/)
            .slice(3)
            .filter((part) => !PLAIN_PART.test(part))
            .map((value) => ({ name: `${s.name}Part`, value }))
        : []),
    ])
    .filter((s) => !saysNothing(s.value))
    .sort((a, b) => b.value.length - a.value.length);

const plain = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A number is not found in a longer one. */
const pattern = (value: string): string =>
  /^\d+$/.test(value) ? `(?<!\\d)${value}(?!\\d)` : plain(value);

const holds = (text: string, { value }: KnownSecret): boolean =>
  text.includes(value) && new RegExp(pattern(value)).test(text);

export function withKnownSecrets(
  parsed: ParsedCurl,
  known: readonly KnownSecret[]
): { parsed: ParsedCurl; used: KnownSecret[] } {
  const all = telling(known);
  // Most commands hold none of them.
  if (!all.length) return { parsed, used: [] };
  const used = new Set<KnownSecret>();
  /** The first of the secrets in a text; each of them is noted. */
  const secretIn = (text: string): KnownSecret | undefined => {
    const found = all.filter((s) => holds(text, s));
    found.forEach((s) => used.add(s));
    return found[0];
  };

  let out = parsed;
  for (const part of pathParts(parsed)) {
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

  // A body that is only text has no places, nor has a name: {{name}} goes in, and the ready list says what is missing.
  const named = (text: string): string =>
    secretIn(text) ? withNames(text, [...used], parsed.base_url) : text;
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return named(value);
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [named(k), walk(v)]));
  };
  const renamed = <T extends object>(section: T): T =>
    Object.fromEntries(Object.entries(section).map(([k, v]) => [named(k), v])) as T;
  const kind = bodyKind(out);
  if (kind === "text" || kind === "json") {
    const before = bodyText(out.data);
    const data =
      kind === "text" ? named(before) : before.replace(/"(?:[^"\\]|\\.)*"(?=\s*:)/g, named);
    if (data !== before)
      out = { ...out, data, ...(out.data_raw !== undefined && { data_raw: data }) };
  }
  const { test_design, ...sections } = out;
  for (const [key, section] of Object.entries(sections)) {
    if (!section || typeof section !== "object" || PLACED.has(key)) continue;
    const now = KEYED.has(key) ? renamed(section) : walk(section);
    if (JSON.stringify(now) === JSON.stringify(section)) continue;
    out = { ...out, [key]: now };
    if (key === "query_params")
      out = { ...out, url: withNames(String(out.url ?? ""), [...used], out.base_url) };
  }
  return { parsed: test_design ? { ...out, test_design } : out, used: [...used] };
}

/** The values here are places, which have a source by now; only a name can still be a secret. */
const KEYED = new Set(["headers", "cookies", "query_params", "form_data"]);
/** The body, the path and the sign-in are looked after above. */
const PLACED = new Set(["data", "path_parameters", "auth_config"]);

/** How a value can be written in a command: as it is, in an address, in JSON, and each between single quotes. */
const spellings = (value: string): string[] => {
  const forms = [value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value)];
  forms.push(
    forms[2]!.replace(/%20/g, "+"),
    forms[2]!.replace(/%../g, (hex) => hex.toLowerCase())
  );
  return [...new Set(forms.flatMap((f) => [f, f.replace(/'/g, "'\\''")]))].sort(
    (a, b) => b.length - a.length
  );
};

/** The text with {{name}} for each of these values; the request's own `host` stays as it is. */
export const withNames = (
  text: string,
  secrets: readonly KnownSecret[],
  baseUrl: string | undefined = ""
): string => {
  const host = baseUrl
    .replace(/^\w+:\/\//, "")
    .replace(/^.*@/, "")
    .replace(/[:/].*$/, "");
  return telling(secrets).reduce(
    (before, { name, value }) =>
      spellings(value).reduce(
        (now, form) =>
          now.includes(form)
            ? now.replace(new RegExp(pattern(form), "g"), (whole, at: number) =>
                host && wordAt(now, at, at + whole.length) === host ? whole : `{{${name}}}`
              )
            : now,
        before
      ),
    text
  );
};

/** api.acme.com around the "acme" from `start` to `end`. */
const wordAt = (text: string, start: number, end: number): string =>
  /[\w.-]*$/.exec(text.slice(Math.max(0, start - 300), start))![0] +
  text.slice(start, end) +
  /^[\w.-]*/.exec(text.slice(end, end + 300))![0];
