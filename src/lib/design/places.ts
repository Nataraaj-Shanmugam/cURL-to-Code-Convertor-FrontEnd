/**
 * Every value of a request that a data case, a source or a flow link can point at, with the name ("place") it
 * goes by: a JSON Pointer in the body, or "header X-Channel", "query limit", "path userId", "form tag#2"…
 */
import type { ParsedCurl } from "@/types/curl";
import type { JsonType, Place } from "@/types/design";
import {
  bodyText,
  detectFormat,
  filePieces,
  isFormUrlencoded,
  isMultipart,
} from "@/lib/codegen/model";
import {
  atPointer,
  formPairs,
  locateXml,
  pointerKey,
  pointerParts,
  secretPlaces,
  secretXmlPlaces,
} from "@/lib/codegen/bodyText";
import { numbered, plainName } from "@/lib/codegen/places";
import {
  BodyObject,
  exactJson,
  isNumber,
  parseJsonExact,
  type BodyValue,
} from "@/lib/codegen/values";
import { isSecretCookie, isSecretHeaderName, isSecretName } from "@/lib/utils/redaction";

export type PlaceType = JsonType | "null" | "file";

export interface PlaceInfo {
  place: Place;
  kind: "body" | "query" | "path" | "header" | "cookie" | "form" | "part" | "xml";
  /** What the row, the column and the case names call it: "email", "X-Channel". */
  label: string;
  /** The place of the object or list it sits in; "" for the top of the body and everything outside a JSON body. */
  parent: Place;
  type: PlaceType;
  /** The request's own value as JSON text; a header, a path value and a form field are JSON strings. */
  json: string;
  secret: boolean;
  /** A secret stands somewhere inside this object or list. */
  holds?: boolean;
  /** Why this value can't be left out of the request, or undefined when it can. */
  alwaysSent?: string;
}

export type BodyKind = "none" | "json" | "form" | "xml" | "multipart" | "text" | "file";

/** What the request's body is, as far as its values can be told apart. */
export function bodyKind(parsed: ParsedCurl): BodyKind {
  if (isMultipart(parsed)) return "multipart";
  const text = bodyText(parsed.data);
  if (!text) return "none";
  if (filePieces(parsed)) return "file";
  if (isFormUrlencoded(parsed)) return "form";
  if (jsonBody(parsed) !== undefined) return "json";
  if (detectFormat(parsed) === "xml" && locateXml(text).length) return "xml";
  return "text";
}

/** The JSON body with every digit kept; undefined when the body isn't a JSON object, list or value. */
export function jsonBody(parsed: ParsedCurl): BodyValue | undefined {
  if (parsed.data === undefined || parsed.data === null || parsed.data === "") return undefined;
  if (isFormUrlencoded(parsed) || isMultipart(parsed) || filePieces(parsed)) return undefined;
  try {
    return parseJsonExact(bodyText(parsed.data));
  } catch {
    return undefined;
  }
}

export function typeOf(value: BodyValue): PlaceType {
  if (value === null) return "null";
  if (typeof value === "string") return "text";
  if (typeof value === "boolean") return "bool";
  if (isNumber(value)) return "number";
  return Array.isArray(value) ? "list" : "object";
}

/** A body with more values than this lists its first ones only. */
const MOST = 3000;

export function listPlaces(parsed: ParsedCurl): PlaceInfo[] {
  const sources = parsed.test_design?.sources;
  const given = placesOf(parsed);
  // A value the user keeps in a variable is as secret as one whose name says so.
  const found = sources
    ? given.map((p) => (sources[p.place]?.kind === "secret" ? { ...p, secret: true } : p))
    : given;
  const holders = new Set<Place>();
  for (const p of found)
    if (p.secret && p.kind === "body")
      for (let at = p.place; at;) {
        at = at.slice(0, at.lastIndexOf("/"));
        holders.add(at);
      }
  if (holders.size) for (const p of found) if (holders.has(p.place)) p.holds = true;
  return found;
}

function placesOf(parsed: ParsedCurl): PlaceInfo[] {
  const out: PlaceInfo[] = [];
  const text = (
    kind: PlaceInfo["kind"],
    key: string,
    value: unknown,
    secret: boolean,
    more: Partial<PlaceInfo> = {}
  ) =>
    out.push({
      place: `${kind} ${key}`,
      kind,
      label: plainName(key),
      parent: "",
      type: "text",
      json: JSON.stringify(value === null || value === undefined ? "" : String(value)),
      secret,
      ...more,
    });

  const values = parsed.test_design?.pathValues ?? {};
  for (const name of (parsed.path_parameters ?? []).map(String))
    text("path", name, values[name] ?? "", isSecretName(name), {
      alwaysSent: "The address needs a value here, so it can't be left out.",
    });

  const pairs = Object.entries(parsed.query_params ?? {}).flatMap(([key, value]) =>
    (Array.isArray(value) ? value : [value]).map((v) => [key, v] as const)
  );
  const keys = numbered(pairs.map(([key]) => key));
  pairs.forEach(([key, value], i) => text("query", keys[i]!, value, isSecretName(key)));

  for (const [name, value] of Object.entries(parsed.headers ?? {})) {
    const lower = name.toLowerCase();
    text("header", name, value, isSecretHeaderName(name), {
      ...(lower === "content-type" && {
        alwaysSent:
          "Without Content-Type the library sends one of its own, so it can't be left out.",
      }),
    });
  }
  for (const [name, value] of Object.entries(parsed.cookies ?? {}))
    text("cookie", name, value, isSecretCookie(name, value));

  switch (bodyKind(parsed)) {
    case "json":
      out.push(...jsonPlaces(jsonBody(parsed)!));
      break;
    case "form": {
      const given = formPairs(bodyText(parsed.data)).filter((pair) => pair.rawName);
      const formKeys = numbered(given.map((pair) => pair.name));
      given.forEach((pair, i) => text("form", formKeys[i]!, pair.value, isSecretName(pair.name)));
      break;
    }
    case "multipart": {
      const literal = new Set(parsed.form_data_literal ?? []);
      for (const [name, value] of Object.entries(parsed.form_data ?? {}))
        if (typeof value === "string" && value.startsWith("@") && !literal.has(name))
          text("part", name, value.slice(1).split(";")[0], false, { type: "file" });
        else text("part", name, value, isSecretName(name));
      for (const [name, value] of Object.entries(parsed.form_files ?? {}))
        text("part", name, String(value).split(";")[0], false, { type: "file" });
      break;
    }
    case "xml": {
      const body = bodyText(parsed.data);
      const secrets = new Set(secretXmlPlaces(body).map(({ spot }) => spot.path));
      for (const spot of locateXml(body).slice(0, MOST)) {
        const path = spot.path;
        text("xml", path, spot.value ?? "", secrets.has(path), {
          label: path.split("/").pop()!.replace(/^@/, "").replace(/^.*:/, ""),
          parent: `xml ${path.slice(0, path.lastIndexOf("/"))}`,
          ...(spot.value === null && { type: "object" as const }),
          ...(!/\/.+\//.test(path) &&
            !path.includes("@") && { alwaysSent: "An XML body needs its outer element." }),
        });
      }
    }
  }
  return out;
}

function jsonPlaces(body: BodyValue): PlaceInfo[] {
  const out: PlaceInfo[] = [];
  const secrets = new Set(secretPlaces(body).map(({ pointer }) => pointer));
  const walk = (value: BodyValue, place: Place, label: string, parent: Place) => {
    if (out.length >= MOST) return;
    out.push({
      place,
      kind: "body",
      label,
      parent,
      type: typeOf(value),
      json: exactJson(value),
      secret: secrets.has(place),
      ...(place === "" && { alwaysSent: "This is the whole body." }),
    });
    if (Array.isArray(value))
      value.forEach((item, i) => walk(item, `${place}/${i}`, `${label}[${i}]`, place));
    else if (value instanceof BodyObject)
      for (const [key, item] of value.entries)
        walk(item, `${place}/${pointerKey(key)}`, key, place);
  };
  walk(body, "", "body", "");
  return out;
}

/** What a place is called on screen when it isn't in the request (a spec's optional field, a parked column). */
export function placeLabel(place: Place): string {
  if (place === "") return "body";
  if (!place.startsWith("/")) {
    const name = plainName(place.slice(place.indexOf(" ") + 1));
    return place.startsWith("xml ") ? name.split("/").pop()!.replace(/^@/, "") : name;
  }
  const parts = pointerParts(place);
  const last = parts.length - 1;
  return /^\d+$/.test(parts[last]!) && last > 0
    ? `${parts[last - 1]}[${parts[last]}]`
    : parts[last]!;
}

/** The whole path in words: contact.email, items[0].sku, X-Channel (header). */
export function placePath(place: Place): string {
  if (place === "") return "body";
  if (!place.startsWith("/")) {
    const space = place.indexOf(" ");
    const kind = place.slice(0, space);
    const name = place.slice(space + 1);
    return kind === "xml" ? name : `${name} (${kind})`;
  }
  return pointerParts(place)
    .map((part, i) => (/^\d+$/.test(part) ? `[${part}]` : i ? `.${part}` : part))
    .join("");
}

/** The value at a body place as JSON text, or null when the body has none there. */
export function bodyJsonAt(parsed: ParsedCurl, place: Place): string | null {
  const value = atPointer(jsonBody(parsed), place);
  return value === undefined ? null : exactJson(value);
}
