/** Writes one value of a request, wherever it is, and hides the values the user keeps in a variable. */
import type { ParsedCurl } from "@/types/curl";
import type { Place, TestDesign } from "@/types/design";
import { formPairs, locateJson, locateXml } from "@/lib/codegen/bodyText";
import { numbered } from "@/lib/codegen/places";
import {
  BodyObject,
  exactJson,
  isNumber,
  jsonLosesDigits,
  parseJsonExact,
  type BodyValue,
} from "@/lib/codegen/values";
import { parseCurl } from "@/lib/curl/parser";
import { bodyText } from "@/lib/codegen/model";
import {
  REDACTED_PLACEHOLDER,
  collectSecretValues,
  redactParsedCurl,
  redactText,
} from "@/lib/utils/redaction";
import { listPlaces } from "./places";
import { plainText } from "./sources";

const splice = (text: string, start: number, end: number, put: string) =>
  text.slice(0, start) + put + text.slice(end);

const xmlEscape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The request with `json` (a JSON text) at a place. Everything outside a JSON body takes it as plain text. */
export function setValue(parsed: ParsedCurl, place: Place, json: string): ParsedCurl {
  const text = plainText(json);
  if (place === "") return withBody(parsed, json);
  if (place.startsWith("/")) {
    const body = bodyText(parsed.data);
    const span = locateJson(body).get(place);
    if (!span) return parsed;
    return withBody(parsed, splice(body, span.start, span.end, json));
  }
  const space = place.indexOf(" ");
  const kind = place.slice(0, space);
  const key = place.slice(space + 1);
  switch (kind) {
    case "header":
      return { ...parsed, headers: { ...parsed.headers, [key]: text } };
    case "cookie":
      return { ...parsed, cookies: { ...parsed.cookies, [key]: text } };
    case "path":
      return {
        ...parsed,
        test_design: {
          ...parsed.test_design,
          pathValues: { ...parsed.test_design?.pathValues, [key]: text },
        },
      };
    case "query": {
      const [, name = key, n = "1"] = /^(.*?)(?:#(\d+))?$/s.exec(key) ?? [];
      const old = parsed.query_params?.[name];
      const next = Array.isArray(old)
        ? old.map((v: unknown, i) => (i === Number(n) - 1 ? text : v))
        : text;
      return { ...parsed, query_params: { ...parsed.query_params, [name]: next } };
    }
    case "part":
      if (parsed.form_files && key in parsed.form_files)
        return { ...parsed, form_files: { ...parsed.form_files, [key]: text } };
      return { ...parsed, form_data: { ...parsed.form_data, [key]: text } };
    case "form": {
      const body = bodyText(parsed.data);
      const pairs = formPairs(body).filter((pair) => pair.rawName);
      const at = numbered(pairs.map((pair) => pair.name)).indexOf(key);
      const span = pairs[at]?.span;
      if (!span) return parsed;
      const eq = pairs[at]!.rawValue === null ? "=" : "";
      return withBody(parsed, splice(body, span.start, span.end, eq + encodeURIComponent(text)));
    }
    case "xml": {
      const body = bodyText(parsed.data);
      const spot = locateXml(body).find((s) => s.path === key);
      if (!spot?.inner) return parsed;
      return withBody(parsed, splice(body, spot.inner.start, spot.inner.end, xmlEscape(text)));
    }
    case "auth":
      return { ...parsed, auth_config: { ...parsed.auth_config, [key]: text } };
    default:
      return parsed;
  }
}

/** The values of a request by place; the user name of a sign-in can be a secret too, though it is no field. */
const valuesOf = (parsed: ParsedCurl): Array<{ place: Place; text: string; byName: boolean }> => [
  ...listPlaces(parsed).map((p) => ({
    place: p.place,
    text: plainText(p.json),
    // A part of the address that is a secret by its name is known only by its place.
    byName: p.kind === "path" && p.secret,
  })),
  ...(typeof parsed.auth_config?.user === "string"
    ? [{ place: "auth user", text: parsed.auth_config.user, byName: false }]
    : []),
];

/** The body as text, or as the object the editor shows when it was one and nothing in it would be lost. */
function withBody(parsed: ParsedCurl, body: string): ParsedCurl {
  const data =
    typeof parsed.data === "object" && !jsonLosesDigits(body) ? (JSON.parse(body) as object) : body;
  return {
    ...parsed,
    data,
    ...(typeof parsed.data_raw === "string" && { data_raw: body }),
  };
}

/** Places whose value the user keeps in an environment variable, with its name. */
export const chosenSecrets = (parsed: ParsedCurl): Array<{ place: Place; name: string }> =>
  Object.entries(parsed.test_design?.sources ?? {}).flatMap(([place, source]) =>
    source.kind === "secret" ? [{ place, name: source.name }] : []
  );

/** The values themselves, for everything that masks a request's secrets. */
export function chosenSecretValues(parsed: ParsedCurl): string[] {
  const chosen = new Set(chosenSecrets(parsed).map((c) => c.place));
  if (!chosen.size && !parsed.path_parameters?.length) return [];
  return valuesOf(parsed)
    .filter((p) => chosen.has(p.place) || p.byName)
    .map((p) => p.text)
    .filter((v) => v !== "" && v !== REDACTED_PLACEHOLDER);
}

const NAMED: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&(?:apos|#39);|'\\\\''|'\"'\"'",
  " ": "\\+",
  "\n": "\\\\+n",
  "\r": "\\\\+r",
  "\t": "\\\\+t",
};
const utf8 = new TextEncoder();

/**
 * A pattern for a value however it is written: as it is, escaped for JSON (once or twice), for a shell, for an address
 * or a form, or for XML. Only signs are ever escaped, so letters and digits stand for themselves.
 */
const anySpelling = (value: string): string =>
  (value.match(/\\+|\^+|`+|[^]/gu) ?? [])
    .map((run) => {
      if (/[A-Za-z0-9]/.test(run)) return run;
      const sign = String.fromCodePoint(run.codePointAt(0)!);
      const times = run.length / sign.length;
      const plain = sign.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
      const bytes = [...utf8.encode(sign)].map(
        (b) => `%${anyCase(b.toString(16).padStart(2, "0"))}`
      );
      const units = [...sign.split("")].map(
        (unit) => `\\\\+u${anyCase(unit.charCodeAt(0).toString(16).padStart(4, "0"))}`
      );
      // What escapes others is itself only doubled; a run of it is one step, however long.
      const own = /[\\^`]/.test(sign)
        ? `${plain}{${times},}`
        : `${NAMED[sign] ? `${NAMED[sign]}|` : ""}[\\\\^\`]*${plain}`;
      return `(?:${own}|(?:${bytes.join("")}){${times}}|(?:${units.join("")}){${times}})`;
    })
    .join("");

const anyCase = (hex: string) => hex.replace(/[a-f]/g, (d) => `[${d}${d.toUpperCase()}]`);

/**
 * A text (an address, a command) without these values, in every spelling. A short one is taken out only where it stands
 * as a word of its own.
 */
export function maskValues(
  text: string,
  values: readonly string[],
  mark: string = REDACTED_PLACEHOLDER,
  /** For texts of the user's own: the password 123456 is no part of the number 1234567890. */
  whole = false
): string {
  const all = [...new Set(values)].filter(Boolean).sort((a, b) => b.length - a.length);
  return all.reduce((out, value) => without(out, value, mark, whole), text);
}

/** A pattern has a longest length, and a file as text can be far longer, so it is matched in pieces. */
const PIECE = 400;

/** Where a word starts, also after an escaped sign: %20, \\u0020 or \\n. */
const STARTS = "(?:(?<![A-Za-z0-9])|(?<=%[0-9A-Fa-f]{2}|\\\\u[0-9A-Fa-f]{4}|\\\\[nrt]))";

function without(text: string, value: string, mark: string, whole = false): string {
  if (value.length < 6)
    return text.replace(new RegExp(`(?<![\\w-])${anySpelling(value)}(?![\\w-])`, "g"), () => mark);
  // Zq7-kP2 is found inside a word too: nothing ordinary holds it.
  if (
    whole &&
    /^(?:(?=.*\d)[\d\s+().:/_-]{1,19}|(?=.{1,9}$)(?:[a-z]+|[A-Z]+|[A-Z][a-z]+)\d*)$/.test(value)
  )
    return text.replace(
      new RegExp(`${STARTS}${anySpelling(value)}(?![A-Za-z0-9])`, "g"),
      () => mark
    );
  if (value.length <= PIECE) return text.replace(new RegExp(anySpelling(value), "g"), () => mark);
  const pieces = value.match(new RegExp(`[^]{1,${PIECE}}`, "gu"))!;
  const first = new RegExp(anySpelling(pieces[0]!), "g");
  const rest: RegExp[] = [];
  let out = "";
  let last = 0;
  for (let m = first.exec(text); m; m = first.exec(text)) {
    let end = first.lastIndex;
    const whole = pieces.slice(1).every((piece, i) => {
      const next = (rest[i] ??= new RegExp(anySpelling(piece), "y"));
      next.lastIndex = end;
      if (!next.test(text)) return false;
      end = next.lastIndex;
      return true;
    });
    if (!whole) continue;
    out += text.slice(last, m.index) + mark;
    first.lastIndex = last = end;
  }
  return last ? out + text.slice(last) : text;
}

/**
 * The command as it was pasted, without the secrets the user chose. They can have been edited or deleted since, so the
 * values the command itself holds at those places go too. Null when one of them can't be found in the text to hide it.
 */
export function hideInOriginal(
  /** Hides the usual secrets. */
  hide: (command: string) => string,
  original: string,
  parsed: ParsedCurl,
  mark: string = REDACTED_PLACEHOLDER
): string | null {
  const places = valuesOf(parsed).filter((p) => p.byName);
  const chosen = new Set([
    ...chosenSecrets(parsed).map((c) => c.place),
    ...places.map((p) => p.place),
  ]);
  if (!chosen.size) return hide(original);
  let then: string[];
  try {
    const pasted = parseCurl(original);
    const template = (parsed.path_template ?? "").split("/");
    const path = (pasted.endpoint ?? "").split("/");
    then = [
      ...valuesOf(pasted)
        .filter((p) => chosen.has(p.place))
        .map((p) => p.text),
      ...template.flatMap((part, i) => {
        const name = /^\{(.+)\}$/.exec(part)?.[1];
        return name && chosen.has(`path ${name}`) ? [decodeURIComponentSafe(path[i] ?? "")] : [];
      }),
    ].filter((v) => v !== "" && !v.includes(REDACTED_PLACEHOLDER));
  } catch {
    return null;
  }
  if (then.some((value) => without(original, value, "") === original)) return null;
  const values = [...then, ...chosenSecretValues(parsed)];
  const addresses = values.filter((v) => v.includes("://"));
  return maskValues(hide(maskValues(original, addresses, mark)), values, mark);
}

/** The request's name without its secrets: one made from the address repeats a part that is kept in a variable. */
export function safeName(item: { name: string; parsed: ParsedCurl }): string {
  const known = [...collectSecretValues(item.parsed), ...chosenSecretValues(item.parsed)];
  const values = item.parsed.test_design?.pathValues ?? {};
  // A short one is only known by its place: /users/123.
  const parts = new Set(
    listPlaces(item.parsed).flatMap((p) =>
      p.kind === "path" && p.secret ? [values[p.label] ?? ""] : []
    )
  );
  return redactText(item.name, { knownSecrets: known })
    .split(/(?<=\/)|(?=\/)/)
    .map((part) => {
      const [, text = "", rest = ""] = /^([^\s?#]*)(.*)$/s.exec(part)!;
      return text && (parts.has(text) || parts.has(decodeURIComponentSafe(text)))
        ? REDACTED_PLACEHOLDER + rest
        : part;
    })
    .join("");
}

/**
 * The request without the addresses that are secret as a whole. Before the usual rules run: they take the ?sig= out of
 * one, and what is left of it can no longer be told.
 */
export function withoutAddresses(parsed: ParsedCurl): ParsedCurl {
  const chosen = new Set(chosenSecrets(parsed).map((c) => c.place));
  if (!chosen.size) return parsed;
  const found = valuesOf(parsed).filter((p) => chosen.has(p.place) && p.text.includes("://"));
  if (!found.length) return parsed;
  const out = found.reduce(
    (now, { place }) => setValue(now, place, JSON.stringify(REDACTED_PLACEHOLDER)),
    parsed
  );
  return {
    ...out,
    ...(out.url && {
      url: maskValues(
        out.url,
        found.filter((p) => p.place.startsWith("query ")).map((p) => p.text)
      ),
    }),
  };
}

const decodeURIComponentSafe = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * The redacted request with those values taken out too: the usual rules don't know that they are secret. Where they
 * did, the text around the value stays ("Bearer ").
 */
export function hideChosen(
  redacted: ParsedCurl,
  /** The request as it is: what its cases and checks repeat is hidden there as well. */
  whole: ParsedCurl,
  mark: (name: string) => string = () => REDACTED_PLACEHOLDER,
  placeholder: string = REDACTED_PLACEHOLDER
): ParsedCurl {
  const texts = [
    ...new Set([
      ...chosenSecretValues(whole),
      // One that is secret by its name can be a word like any other when it is short.
      ...collectSecretValues(whole).filter((v) => v.length >= 6),
    ]),
  ].filter((v) => !v.includes(REDACTED_PLACEHOLDER));
  const clean = (parsed: ParsedCurl): ParsedCurl =>
    texts.length && parsed.test_design
      ? {
          ...parsed,
          test_design: hideInDesign(parsed.test_design, texts, placeholder) as TestDesign,
        }
      : parsed;
  const chosen = chosenSecrets(redacted);
  if (!chosen.length) return clean(redacted);
  const values = new Map(valuesOf(redacted).map((p) => [p.place, p.text]));
  const hidden = chosen.reduce((out, { place, name }) => {
    const value = values.get(place);
    if (!value) return out;
    // Not of an address: what is left of it can be secret too.
    const next =
      value.includes(REDACTED_PLACEHOLDER) && !value.includes("://")
        ? value.split(REDACTED_PLACEHOLDER).join(mark(name))
        : mark(name);
    return next === value ? out : setValue(out, place, JSON.stringify(next));
  }, redacted);
  // The whole address repeats what the request's own fields say.
  const url = chosen.reduce((text, { place, name }) => {
    const value = values.get(place);
    return value && place.startsWith("query ") ? maskValues(text, [value], mark(name)) : text;
  }, hidden.url ?? "");
  const out = url === (hidden.url ?? "") ? hidden : { ...hidden, url };
  return clean(out);
}

/** Places and names say where a value stands, not what it is. */
const ABOUT = new Set(["place", "path", "sources", "secretNames", "secretRaw", "kind", "spec"]);

/** The design without values that its cases, checks and notes repeat. */
function hideInDesign(node: unknown, values: readonly string[], placeholder: string): unknown {
  if (typeof node === "string") {
    if (/^\s*[[{]/.test(node))
      try {
        return exactJson(hideInJson(parseJsonExact(node), values, placeholder));
      } catch {
        // Not JSON: a text like any other.
      }
    return maskValues(
      node,
      values.filter((v) => v.length >= 4),
      placeholder,
      true
    );
  }
  if (Array.isArray(node)) return node.map((item) => hideInDesign(item, values, placeholder));
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      ABOUT.has(key) ? value : hideInDesign(value, values, placeholder),
    ])
  );
}

function hideInJson(value: BodyValue, values: readonly string[], placeholder: string): BodyValue {
  if (Array.isArray(value)) return value.map((item) => hideInJson(item, values, placeholder));
  if (value instanceof BodyObject) {
    const out = new BodyObject();
    for (const [key, item] of value.entries) out.set(key, hideInJson(item, values, placeholder));
    return out;
  }
  const text = typeof value === "string" ? value : isNumber(value) ? value.text : "";
  if (values.includes(text)) return placeholder;
  return typeof value === "string"
    ? maskValues(
        value,
        values.filter((v) => v.length >= 4),
        placeholder,
        true
      )
    : value;
}

/** The request as it may be shown, copied or saved: without secrets, the ones the user chose included. */
export const safeRequest = (parsed: ParsedCurl, placeholder: string = REDACTED_PLACEHOLDER) =>
  hideChosen(redactParsedCurl(parsed, { placeholder }), parsed, () => placeholder, placeholder);
