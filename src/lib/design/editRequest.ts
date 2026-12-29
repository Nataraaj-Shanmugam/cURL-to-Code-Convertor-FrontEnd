/** Adds, renames and removes single values of a request; the rest of it stays as it was typed. */
import type { ParsedCurl } from "@/types/curl";
import type { Place } from "@/types/design";
import { locateJson, pointerKey, pointerParts } from "@/lib/codegen/bodyText";
import { bodyText, isFormUrlencoded } from "@/lib/codegen/model";
import { jsonLosesDigits } from "@/lib/codegen/values";
import { setValue } from "./setValue";
import { plainText } from "./sources";

const isBody = (place: Place) => place.startsWith("/");
const nameOf = (place: Place) => place.slice(place.indexOf(" ") + 1).replace(/#\d+$/, "");
/** Which one of several with the same name: "query tag#2" is the second. */
const indexOf = (place: Place) => Number(/#(\d+)$/.exec(place)?.[1] ?? 1) - 1;
const kindOf = (place: Place) => place.slice(0, place.indexOf(" "));

const parentOf = (place: Place) => place.slice(0, place.lastIndexOf("/"));

function withBody(parsed: ParsedCurl, body: string): ParsedCurl {
  const asObject = typeof parsed.data === "object" && parsed.data !== null;
  return {
    ...parsed,
    data: asObject && !jsonLosesDigits(body) ? (JSON.parse(body) as object) : body,
    ...(typeof parsed.data_raw === "string" && { data_raw: body }),
  };
}

/** A place inside a list stands for the same field of every item: /lines/0/sku and /lines/1/sku. */
function everywhere(body: string, place: Place): Place[] {
  const spans = locateJson(body);
  let found: Place[] = [""];
  for (const part of place.split("/").slice(1)) {
    found = found.flatMap((at) => {
      const span = spans.get(at);
      if (!/^\d+$/.test(part) || !span || body[span.start] !== "[") return [`${at}/${part}`];
      const items: Place[] = [];
      for (let i = 0; spans.has(`${at}/${i}`); i++) items.push(`${at}/${i}`);
      return items;
    });
  }
  return found;
}

/** Where a member of an object stands, its name included. */
function memberStart(body: string, valueStart: number): number {
  let i = valueStart - 1;
  while (/[\s:]/.test(body[i]!)) i--;
  do i--;
  while (body[i] !== '"' || /(?:^|[^\\])(?:\\\\)*\\$/.test(body.slice(0, i)));
  return i;
}

function dropMember(body: string, place: Place): string {
  const span = locateJson(body).get(place);
  if (!span) return body;
  let start = /^\d+$/.test(pointerParts(place).pop()!) ? span.start : memberStart(body, span.start);
  let end = span.end;
  const after = /^\s*,/.exec(body.slice(end));
  if (after) {
    end += after[0].length;
    end += /^\s*/.exec(body.slice(end))![0].length;
  } else start = body.slice(0, start).replace(/\s*,\s*$/, "").length;
  return body.slice(0, start) + body.slice(end);
}

function addMember(body: string, place: Place, json: string): string {
  const spans = locateJson(body);
  const known = spans.get(place);
  if (known) return body.slice(0, known.start) + json + body.slice(known.end);
  const parent = spans.get(parentOf(place));
  if (!parent || body[parent.start] !== "{") return body;
  const inner = body.slice(parent.start + 1, parent.end - 1);
  const member = `${JSON.stringify(pointerParts(place).pop())}: ${json}`;
  if (!inner.trim()) return `${body.slice(0, parent.start)}{${member}}${body.slice(parent.end)}`;
  const text = inner.trimEnd();
  const line = /^\s*\n\s*/.exec(inner)?.[0];
  return (
    body.slice(0, parent.start + 1) +
    `${text},${line ?? " "}${member}${inner.slice(text.length)}` +
    body.slice(parent.end - 1)
  );
}

const without = <T>(record: Record<string, T> | undefined, name: string) =>
  record && Object.fromEntries(Object.entries(record).filter(([key]) => key !== name));

export function dropPlace(parsed: ParsedCurl, place: Place): ParsedCurl {
  if (isBody(place)) {
    const body = bodyText(parsed.data);
    return withBody(parsed, everywhere(body, place).reduce(dropMember, body));
  }
  const name = nameOf(place);
  switch (kindOf(place)) {
    case "header":
      return { ...parsed, headers: without(parsed.headers, name) };
    case "cookie":
      return { ...parsed, cookies: without(parsed.cookies, name) };
    case "query":
      return { ...parsed, query_params: withoutOne(parsed.query_params, name, indexOf(place)) };
    case "part":
      return {
        ...parsed,
        form_data: without(parsed.form_data, name),
        form_files: without(parsed.form_files, name),
      };
    case "form": {
      let n = -1;
      return withBody(
        parsed,
        bodyText(parsed.data)
          .split("&")
          .filter((pair) => pairName(pair) !== name || ++n !== indexOf(place))
          .join("&")
      );
    }
    default:
      return parsed;
  }
}

const pairName = (pair: string) => new URLSearchParams(pair).keys().next().value;

function withoutOne(record: ParsedCurl["query_params"], name: string, index: number) {
  const values = record?.[name];
  if (!Array.isArray(values)) return without(record, name);
  const left = values.filter((_: unknown, i: number) => i !== index);
  return left.length
    ? { ...record, [name]: left.length === 1 ? (left[0] as unknown) : left }
    : without(record, name);
}

/** A field of a JSON body under another name, in every item of a list; its value and its position stay. */
export function renameField(parsed: ParsedCurl, from: Place, to: Place): ParsedCurl {
  const name = JSON.stringify(pointerParts(to).pop());
  const body = bodyText(parsed.data);
  return withBody(
    parsed,
    everywhere(body, from).reduce((text, place) => {
      const span = locateJson(text).get(place);
      if (!span) return text;
      const start = memberStart(text, span.start);
      return (
        text.slice(0, start) +
        text.slice(start, span.start).replace(/^"(?:[^"\\]|\\.)*"/, () => name) +
        text.slice(span.start)
      );
    }, body)
  );
}

/** The value at a place that may be new; `like` is a request that has it, for a file part. */
export function putPlace(
  parsed: ParsedCurl,
  place: Place,
  json: string,
  like?: ParsedCurl
): ParsedCurl {
  if (isBody(place)) {
    const body = bodyText(parsed.data);
    return withBody(
      parsed,
      everywhere(body, parentOf(place)).reduce(
        (text, at) => addMember(text, `${at}/${pointerKey(pointerParts(place).pop()!)}`, json),
        body
      )
    );
  }
  const name = nameOf(place);
  switch (kindOf(place)) {
    case "part":
      return like?.form_files && name in like.form_files
        ? { ...parsed, form_files: { ...parsed.form_files, [name]: like.form_files[name]! } }
        : { ...parsed, form_data: { ...parsed.form_data, [name]: plainText(json) } };
    case "form": {
      if (!isFormUrlencoded(parsed)) return parsed;
      const pair = new URLSearchParams([[name, plainText(json)]]).toString();
      const body = bodyText(parsed.data);
      return body.split("&").filter((p) => pairName(p) === name).length > indexOf(place)
        ? setValue(parsed, place, json)
        : withBody(parsed, body ? `${body}&${pair}` : pair);
    }
    case "query": {
      const old = parsed.query_params?.[name];
      const list = old === undefined ? [] : Array.isArray(old) ? old : [old];
      if (indexOf(place) < list.length) return setValue(parsed, place, json);
      const next = [...list, plainText(json)];
      return {
        ...parsed,
        query_params: { ...parsed.query_params, [name]: next.length === 1 ? next[0] : next },
      };
    }
    default:
      return setValue(parsed, place, json);
  }
}
