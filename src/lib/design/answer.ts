/**
 * A response the user pastes: read here, turned into proposed checks, and then forgotten. Only field names, types
 * and the ticked checks with their expected values are kept.
 */
import type { ParsedCurl } from "@/types/curl";
import type { AnswerShape, Check, JsonType, SpecRules } from "@/types/design";
import { locateXml, pointerKey, pointerParts } from "@/lib/codegen/bodyText";
import {
  BodyObject,
  exactJson,
  parseJsonExact,
  sameJson,
  type BodyValue,
} from "@/lib/codegen/values";
import { holdsSecret, isSecretName } from "@/lib/utils/redaction";
import { hasRows } from "./cases";
import type { PastedAnswer } from "./flows";
import { listPlaces, typeOf } from "./places";

/** Refused above this size: a sample that long says no more than its first pages. */
export const LONGEST_ANSWER = 5 * 1024 * 1024;

export interface Answer {
  /** From `curl -i`; null when only a body was pasted. */
  status: number | null;
  headers: Array<[string, string]>;
  kind: "json" | "xml" | "text" | "empty";
  json?: BodyValue;
  body: string;
}

export type ReadAnswer = { answer: Answer } | { problem: string };

/** Reads a body, or the whole output of `curl -i` with its status line and headers. */
export function readAnswer(pasted: string): ReadAnswer {
  if (pasted.length > LONGEST_ANSWER)
    return { problem: "This response is over 5 MB. Paste a shorter one of the same kind." };
  let rest = pasted.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  let status: number | null = null;
  let headers: Array<[string, string]> = [];
  // After -L or a 100 Continue there are several heads; the last one belongs to the body.
  for (;;) {
    const head = /^\s*HTTP\/[\d.]+ (\d{3})[^\n]*\n((?:[!-9;-~]+:[^\n]*\n)*)(?:\n|$)/.exec(
      rest.endsWith("\n") ? rest : `${rest}\n`
    );
    if (!head) break;
    status = Number(head[1]);
    headers = head[2]!
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const colon = line.indexOf(":");
        return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
      });
    rest = rest.slice(head[0].length);
  }
  const body = rest.trim();
  if (!body)
    return status === null
      ? { problem: "There is nothing to read here yet." }
      : { answer: { status, headers, kind: "empty", body } };
  if (/^[[{"]|^(-?\d|true$|false$|null$)/.test(body)) {
    try {
      return { answer: { status, headers, kind: "json", json: parseJsonExact(body), body } };
    } catch (error) {
      if (/^[[{]/.test(body))
        return {
          problem: `This looks like JSON but can't be read: ${error instanceof Error ? error.message : "it is not complete"}. Paste the whole answer.`,
        };
    }
  }
  if (body.startsWith("<") && !/^<(!doctype html|html)/i.test(body) && locateXml(body).length)
    return { answer: { status, headers, kind: "xml", body } };
  return { answer: { status, headers, kind: "text", body } };
}

/** One line of the answer's tree. */
export interface AnswerLine {
  path: string;
  label: string;
  depth: number;
  type: JsonType | "null";
  /** JSON text of a plain value, hidden for a secret; null for objects and lists, and when no answer is at hand. */
  value: string | null;
  secret: boolean;
  /** For a list: how many items the sample had. */
  items?: number;
}

/** Lists show the fields of their first item: the others have the same ones or are looked at by "every item". */
const DEEPEST = 12;
const MOST_LINES = 2000;

const TOKEN_SHAPED = /^(eyJ[\w-]+\.|Bearer |[A-Za-z0-9+/_-]{32,}={0,2}$)/;
const isSecretValue = (name: string, value: BodyValue): boolean =>
  (value === null || typeof value !== "object" || !(value instanceof BodyObject)) &&
  !Array.isArray(value) &&
  (isSecretName(name) ||
    (typeof value === "string" && TOKEN_SHAPED.test(value) && !UUID.test(value)));

export function answerLines(answer: Answer): AnswerLine[] {
  const out: AnswerLine[] = [];
  const walk = (value: BodyValue, path: string, label: string, depth: number) => {
    if (out.length >= MOST_LINES || depth > DEEPEST) return;
    const type = typeOf(value) as JsonType | "null";
    const secret = isSecretValue(label, value);
    const plain = type !== "object" && type !== "list";
    out.push({
      path,
      label,
      depth,
      type,
      value: plain ? (secret ? '"••••••••"' : exactJson(value)) : null,
      secret,
      ...(Array.isArray(value) && { items: value.length }),
    });
    if (Array.isArray(value)) {
      if (value.length) walk(value[0]!, `${path}/0`, `${label}[0]`, depth + 1);
    } else if (value instanceof BodyObject)
      for (const [key, item] of value.entries)
        walk(item, `${path}/${pointerKey(key)}`, key, depth + 1);
  };
  if (answer.json !== undefined) walk(answer.json, "", "the answer", 0);
  return out;
}

/** The tree without its values, for an answer pasted before. */
export const shapeLines = (shape: AnswerShape): AnswerLine[] =>
  shape.fields.map(({ path, type }) => {
    const parts = pointerParts(path);
    const last = parts[parts.length - 1];
    return {
      path,
      type,
      label:
        last === undefined
          ? "the answer"
          : /^\d+$/.test(last)
            ? `${parts[parts.length - 2] ?? "the answer"}[${last}]`
            : last,
      depth: parts.length,
      value: null,
      secret: isSecretName(last ?? ""),
    };
  });

/** Field names and types, added to the ones of the samples before it. */
export function shapeOf(answer: Answer, before?: AnswerShape): AnswerShape {
  const fields = new Map((before?.fields ?? []).map((f) => [f.path, f.type]));
  for (const { path, type } of answerLines(answer)) {
    const known = fields.get(path);
    if (known === undefined || known === "null") fields.set(path, type);
  }
  return {
    fields: [...fields].map(([path, type]) => ({ path, type })),
    samples: (before?.samples ?? 0) + 1,
  };
}

// ── proposed checks ──────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const FORMATS = [
  ["uuid", UUID],
  ["date-time", /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:?\d{2})?$/],
  ["date", /^\d{4}-\d{2}-\d{2}$/],
  ["email", /^[^@\s]+@[^@\s]+\.[^@\s]+$/],
] as const;

/** Above this many fields only the first two levels are ticked by themselves. */
const TICKED_FIELDS = 30;

type NewCheck = Check extends infer C ? (C extends Check ? Omit<C, "id"> : never) : never;

export interface Proposal {
  check: NewCheck;
  /** The answer's line it belongs to; null for the answer as a whole. */
  path: string | null;
  ticked: boolean;
}

export const checkKey = (check: NewCheck | Check): string => {
  const { id: _, ...rest } = check as Check;
  return JSON.stringify(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1)));
};

const bare = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

export interface ProposeContext {
  parsed: ParsedCurl;
  spec?: SpecRules;
  /** The status of the answer when only its body was pasted. */
  status?: number;
}

/** What could be checked about this answer, with the checks that are safe to assume already ticked. */
export function proposeChecks(
  answer: Answer,
  { parsed, spec, status }: ProposeContext
): Proposal[] {
  const out: Proposal[] = [];
  const add = (path: string | null, check: NewCheck, ticked: boolean) =>
    out.push({ path, check, ticked });
  const rows = hasRows(parsed.test_design?.cases);

  const type = answer.headers.find(([n]) => n.toLowerCase() === "content-type")?.[1];
  if (type && answer.kind !== "empty")
    add(null, { kind: "header", name: "Content-Type", value: type.split(";")[0]!.trim() }, true);
  else if (!answer.headers.length && answer.kind === "json")
    add(null, { kind: "header", name: "Content-Type", value: "application/json" }, false);
  if (answer.kind === "empty") {
    add(null, { kind: "empty" }, true);
    return out;
  }
  const isGraphql =
    /graphql/i.test(parsed.endpoint ?? "") ||
    /"query"\s*:\s*"\s*(query|mutation|\{)/.test(String(parsed.data ?? ""));
  if (answer.kind === "json" && isGraphql) add(null, { kind: "noErrors" }, true);
  const documented = String(answer.status ?? status ?? "");
  const schemaKey = spec?.responses && schemaStatus(spec.responses, documented);
  if (schemaKey) add(null, { kind: "schema", status: schemaKey }, true);
  if (answer.kind === "xml") {
    const spots = locateXml(answer.body);
    spots.forEach((spot, i) => {
      if (/\[\d+\]/.test(spot.path)) return;
      add(spot.path, { kind: "xmlThere", path: spot.path }, i < TICKED_FIELDS);
      const label = spot.path.split("/").pop()!.replace(/^@/, "").replace(/^.*:/, "");
      if (spot.value !== null && isSecretValue(label, spot.value)) return;
      if (spot.value !== null && /^[A-Z][A-Z0-9_]{1,19}$|^(true|false)$/.test(spot.value))
        add(spot.path, { kind: "xmlEquals", path: spot.path, value: spot.value }, !rows);
    });
    return out;
  }
  if (answer.kind === "text") {
    const line = answer.body.split("\n")[0]!.slice(0, 80);
    if (!holdsSecret(line)) add(null, { kind: "contains", text: line }, false);
    return out;
  }

  const places = listPlaces(parsed).filter(
    (p) => !p.secret && p.type !== "object" && p.type !== "list"
  );
  const lines = answerLines(answer);
  const many = lines.length > TICKED_FIELDS;
  const required = requiredFields(spec, documented);
  for (const line of lines) {
    const { path, type: kind, value, secret } = line;
    const near = !many || line.depth <= 2;
    const inList = pointerParts(path).some((p) => /^\d+$/.test(p));
    if (path === "") {
      if (kind !== "null") add(path, { kind: "type", path, type: kind }, true);
      continue;
    }
    // One item of a list says nothing about where it stands: its fields are checked on every item.
    if (inList) {
      const parts = path.split("/");
      const at = parts.findIndex((p, i) => i > 0 && /^\d+$/.test(p));
      const list = parts.slice(0, at).join("/");
      const item = parts.slice(at + 1).join("/");
      if (kind !== "null" && !/(^|\/)\d+(\/|$)/.test(item))
        add(path, { kind: "every", path: list, item: item && `/${item}`, type: kind }, false);
      continue;
    }
    if (secret || kind === "null") {
      add(path, { kind: "there", path }, near && !rows);
      continue;
    }
    // With a case table the sample belongs to one row, so a field may be missing for another.
    const sure = !rows || required.has(path);
    add(path, { kind: "type", path, type: kind, ...(!sure && { optional: true }) }, near);
    if (value !== null) {
      const text = value.startsWith('"') ? (JSON.parse(value) as string) : null;
      const sent = places.find(
        (p) =>
          bare(p.label) === bare(line.label) &&
          (sameJson(p.json, value) || (p.kind !== "body" && JSON.parse(p.json) === (text ?? value)))
      );
      if (sent) add(path, { kind: "sent", path, place: sent.place }, near);
      const format = text === null ? undefined : FORMATS.find(([, shape]) => shape.test(text));
      if (format) add(path, { kind: "format", path, format: format[0] }, near && !rows);
      const stable =
        kind === "bool" ||
        (text !== null && /^[A-Z][A-Z0-9_]{1,19}$/.test(text) && !/^\w*\d{4,}/.test(text));
      add(path, { kind: "equals", path, value }, near && stable && !sent && !rows);
    }
    if (kind === "list") add(path, { kind: "length", path, value: line.items ?? 0 }, false);
  }
  return out;
}

/** The documented schema for a status: the status itself, its range ("2XX"), or "default" for a refusal. */
export function schemaStatus(
  responses: Record<string, unknown>,
  status: string
): string | undefined {
  const range = `${status[0] ?? "2"}XX`;
  const keys = Object.keys(responses);
  return (
    keys.find((k) => k === status) ??
    keys.find((k) => k.toUpperCase() === range) ??
    (/^[45]/.test(status) ? keys.find((k) => k === "default") : undefined) ??
    (status ? undefined : keys.find((k) => k.startsWith("2")))
  );
}

/** Fields the spec's response schema promises, at any depth outside lists. */
function requiredFields(spec: SpecRules | undefined, status: string): Set<string> {
  const out = new Set<string>();
  const key = spec?.responses && schemaStatus(spec.responses, status);
  if (!key) return out;
  const root = spec!.responses![key] as Record<string, unknown>;
  const walk = (node: unknown, path: string, depth: number) => {
    let schema = node as Record<string, unknown> | undefined;
    if (typeof schema?.$ref === "string")
      schema = (root.definitions as Record<string, never> | undefined)?.[
        schema.$ref.replace("#/definitions/", "").replace(/~1/g, "/").replace(/~0/g, "~")
      ];
    if (!schema || depth > 8) return;
    const names = Array.isArray(schema.required) ? (schema.required as string[]) : [];
    for (const name of names) {
      const child = `${path}/${pointerKey(name)}`;
      out.add(child);
      walk((schema.properties as Record<string, unknown> | undefined)?.[name], child, depth + 1);
    }
    for (const part of (schema.allOf as unknown[]) ?? []) walk(part, path, depth + 1);
  };
  walk(root, "", 0);
  return out;
}

/**
 * The checks after a second sample, say for another account type: a field that both have is there, one that only
 * one has is optional, and a value that differs is one of the two.
 */
export function mergeSample(
  checks: readonly Check[],
  answer: Answer,
  before: AnswerShape
): Check[] {
  const now = new Map(answerLines(answer).map((l) => [l.path, l]));
  const known = new Set(before.fields.map((f) => f.path));
  return checks.flatMap((check): Check | [] => {
    if (
      !("path" in check) ||
      check.kind === "absent" ||
      check.kind === "xmlThere" ||
      check.kind === "xmlEquals"
    )
      return check;
    const line = now.get(check.path);
    if (check.kind === "type") {
      const { optional: _, ...sure } = check;
      if (!line) return { ...sure, optional: true };
      return line.type === check.type && known.has(check.path) ? sure : check;
    }
    // What the second answer doesn't have can't be asked of every answer.
    if (!line) return [];
    if ((check.kind === "equals" || check.kind === "oneOf") && line.value && !line.secret) {
      const values = check.kind === "equals" ? [check.value] : check.values;
      if (values.some((v) => sameJson(v, line.value!))) return check;
      return { id: check.id, kind: "oneOf", path: check.path, values: [...values, line.value] };
    }
    return check;
  });
}

/** The answer as the flow's link finder reads it. */
export const forLinks = (answer: Answer): PastedAnswer => ({
  values: everyValue(answer.json),
  headers: answer.headers,
});

function everyValue(root: BodyValue | undefined): PastedAnswer["values"] {
  const out: PastedAnswer["values"] = [];
  const walk = (value: BodyValue, path: string) => {
    if (out.length >= MOST_LINES) return;
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}/${i}`));
    else if (value instanceof BodyObject)
      for (const [key, v] of value.entries) walk(v, `${path}/${pointerKey(key)}`);
    else if (value !== null && typeof value !== "boolean")
      out.push({ path, text: typeof value === "string" ? value : exactJson(value) });
  };
  if (root !== undefined) walk(root, "");
  return out;
}

const TYPE_WORDS = {
  text: "text",
  number: "a number",
  bool: "true or false",
  object: "an object",
  list: "a list",
};
const at = (path: string) =>
  path.slice(1).replace(/\//g, ".").replace(/~1/g, "/").replace(/~0/g, "~") || "the answer";

/** A check in words, as the Checks tab lists it. */
export function checkText(check: NewCheck | Check): string {
  switch (check.kind) {
    case "there":
      return `${at(check.path)} is there`;
    case "absent":
      return `${at(check.path)} is not there`;
    case "type":
      return check.optional
        ? `${at(check.path)}, if it is there, is ${TYPE_WORDS[check.type]}`
        : `${at(check.path)} is ${TYPE_WORDS[check.type]}`;
    case "sent":
      return `${at(check.path)} equals the ${/^(\/|$)/.test(check.place) ? at(check.place) : check.place} that was sent`;
    case "equals":
      return `${at(check.path)} is ${check.value}`;
    case "oneOf":
      return `${at(check.path)} is one of ${check.values.join(", ")}`;
    case "format":
      return `${at(check.path)} is ${{ uuid: "a UUID", date: "a date", "date-time": "a date and time", email: "an email address" }[check.format]}`;
    case "above":
    case "below":
      return `${at(check.path)} is ${check.kind} ${check.value}`;
    case "length":
      return `${at(check.path)} has ${check.value} ${check.value === 1 ? "item" : "items"}`;
    case "every":
      return `every item of ${at(check.path)}${check.item ? ` has ${at(check.item)}, ${TYPE_WORDS[check.type]}` : ` is ${TYPE_WORDS[check.type]}`}`;
    case "contains":
      return `the answer contains "${check.text}"`;
    case "header":
      return `header ${check.name} is ${check.value}`;
    case "noErrors":
      return "the answer has no errors";
    case "empty":
      return "the answer is empty";
    case "time":
      return `the answer takes less than ${check.ms} ms`;
    case "schema":
      return `the whole answer has the shape your API's description gives for ${check.status}`;
    case "xmlThere":
      return `${check.path} is there`;
    case "xmlEquals":
      return `${check.path} is "${check.value}"`;
  }
}
