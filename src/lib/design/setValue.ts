/** Writes one value of a request, wherever it is, and hides the values the user keeps in a variable. */
import type { ParsedCurl } from "@/types/curl";
import type { Place } from "@/types/design";
import { formPairs, locateJson, locateXml } from "@/lib/codegen/bodyText";
import { numbered } from "@/lib/codegen/places";
import { jsonLosesDigits } from "@/lib/codegen/values";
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
    default:
      return parsed;
  }
}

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
  if (!chosen.size) return [];
  return listPlaces(parsed)
    .filter((p) => chosen.has(p.place))
    .map((p) => plainText(p.json))
    .filter((v) => v !== "" && v !== REDACTED_PLACEHOLDER);
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A text (an address, a command) without these values, however short they are: only whole words are taken out. */
export function maskValues(
  text: string,
  values: readonly string[],
  mark: string = REDACTED_PLACEHOLDER
): string {
  const forms = [...new Set(values.flatMap((v) => [v, encodeURIComponent(v)]))]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (!forms.length) return text;
  return text.replace(
    new RegExp(`(?<![\\w-])(?:${forms.map(escaped).join("|")})(?![\\w-])`, "g"),
    () => mark
  );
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
  mark: (name: string) => string = () => REDACTED_PLACEHOLDER
): ParsedCurl {
  const chosen = chosenSecrets(redacted);
  if (!chosen.length) return redacted;
  const values = new Map(listPlaces(redacted).map((p) => [p.place, plainText(p.json)]));
  const hidden = chosen.reduce((out, { place, name }) => {
    const value = values.get(place);
    if (!value) return out;
    const next = value.includes(REDACTED_PLACEHOLDER)
      ? value.split(REDACTED_PLACEHOLDER).join(mark(name))
      : mark(name);
    return next === value ? out : setValue(out, place, JSON.stringify(next));
  }, redacted);
  // The whole address repeats what the request's own fields say.
  const url = chosen.reduce((text, { place, name }) => {
    const value = values.get(place);
    return value && place.startsWith("query ") ? maskValues(text, [value], mark(name)) : text;
  }, hidden.url ?? "");
  return url === (hidden.url ?? "") ? hidden : { ...hidden, url };
}

/** The request as it may be shown, copied or saved: without secrets, the ones the user chose included. */
export const safeRequest = (parsed: ParsedCurl, placeholder: string = REDACTED_PLACEHOLDER) =>
  hideChosen(redactParsedCurl(parsed, { placeholder }), () => placeholder);
