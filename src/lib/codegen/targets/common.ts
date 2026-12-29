/**
 * What every generator besides REST Assured shares: the headers a request really sends (Content-Type, bearer
 * token and cookies folded in), the URL split around path parameters, the body to send, .env.example, the
 * warnings for features a target cannot express, and value printers that keep JSON numbers exact.
 */
import { isSecretHeaderName, redactHeaderValue, redactUrlString } from "@/lib/utils/redaction";
import { hasSecret, valText, type RequestModel, type SecretPart, type Val } from "../model";
import { pointerKey } from "../bodyText";
import { BodyObject, intValue, isNumber, type BodyValue } from "../values";
import type { TargetFile, TestCase } from "./info";

/** Joins adjacent literal pieces of a value. */
export function mergeVal(v: Val): Val {
  const out: Array<string | SecretPart> = [];
  for (const p of v) {
    const last = out[out.length - 1];
    if (typeof p === "string" && typeof last === "string") out[out.length - 1] = last + p;
    else if (p !== "") out.push(p);
  }
  return out.length ? out : [""];
}

const FORM_URLENCODED = "application/x-www-form-urlencoded";

/**
 * The Content-Type a target sends. A multipart body gets the library's own (it carries the boundary); a header
 * that was given is sent as given, and so is the one of a multipart body that was written out by hand. A body with no header gets JSON when it is JSON (or a .json file), XML when
 * it is XML (or an .xml file), and otherwise what curl itself sends for -d: application/x-www-form-urlencoded.
 */
export function requestContentType(model: RequestModel): string | null {
  if (model.multipart && model.parts.length) return null;
  if (model.contentType) return model.contentType;
  const b = model.body;
  if (b.kind === "none") return null;
  if (model.form) return FORM_URLENCODED;
  if (model.detectedFormat === "xml") return "application/xml";
  if (b.kind === "text") return b.value !== undefined ? "application/json" : FORM_URLENCODED;
  const files = b.pieces.filter((p) => p.file).map((p) => p.text.toLowerCase());
  if (files.length && files.every((f) => f.endsWith(".json"))) return "application/json";
  if (files.length && files.every((f) => f.endsWith(".xml"))) return "application/xml";
  return FORM_URLENCODED;
}

/**
 * Headers in the order they are sent: Content-Type, the request's own headers, Authorization for a bearer
 * token (unless one is given), and one Cookie header with the -b cookies.
 */
export function requestHeaders(model: RequestModel): Array<[string, Val]> {
  const out: Array<[string, Val]> = [];
  const type = requestContentType(model);
  if (type) out.push(["Content-Type", [type]]);
  const has = (name: string) => model.headers.some(([n]) => n.toLowerCase() === name);
  for (const [name, value] of model.headers) {
    if (name.toLowerCase() === "cookie" && model.cookies.length) continue;
    out.push([name, value]);
  }
  if (model.bearer && !has("authorization"))
    out.push(["Authorization", mergeVal(["Bearer ", ...model.bearer])]);
  if (model.cookies.length) {
    const pieces: Array<string | SecretPart> = [];
    const given = model.headers.find(([n]) => n.toLowerCase() === "cookie");
    if (given) pieces.push(...given[1], "; ");
    model.cookies.forEach(([name, value], i) => {
      if (i) pieces.push("; ");
      pieces.push(`${name}=`, ...value);
    });
    out.push(["Cookie", mergeVal(pieces)]);
  }
  return out;
}

/** "Name: value" for a log line, with a secret value, or a secret inside it (a URL's ?token=), hidden. */
export const loggedHeader = (name: string, value: Val): string =>
  `${name}: ${
    isSecretHeaderName(name) || hasSecret(value)
      ? "****"
      : String(redactHeaderValue(name, valText(value), { placeholder: "****" }))
  }`;

/** The method and address for a log line; the query is left out. */
export const loggedRequest = (m: RequestModel): string =>
  redactUrlString(`${m.method} ${m.baseUrl}${m.endpoint}`, { placeholder: "****" });

export type UrlPiece = { text: string } | { param: string };

/** The path (no host, no query) with each {param} as a piece of its own. */
export function urlPieces(model: RequestModel): UrlPiece[] {
  const url = model.endpoint;
  if (!model.pathParams.length) return [{ text: url }];
  const out: UrlPiece[] = [];
  const re = new RegExp(
    `\\{(${model.pathParams.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\}`,
    "g"
  );
  let last = 0;
  for (const m of url.matchAll(re)) {
    if (m.index! > last) out.push({ text: url.slice(last, m.index) });
    out.push({ param: m[1]! });
    last = m.index! + m[0].length;
  }
  if (last < url.length) out.push({ text: url.slice(last) });
  return out;
}

/** What a path parameter starts with: the value the request came with, or a placeholder for the user to replace. */
export const pathParamValue = (
  model: RequestModel,
  name: string
): { value: string; todo: boolean } => {
  const given = Object.prototype.hasOwnProperty.call(model.pathValues, name)
    ? model.pathValues[name]
    : undefined;
  return given === undefined
    ? { value: `${name}Value`, todo: true }
    : { value: given, todo: false };
};

/** Hosts of the tests, each once: the setting's name and its default. */
export function testHosts(tests: readonly TestCase[]): Array<[string, string]> {
  return [...new Map(tests.map((t) => [t.model.baseSetting, t.model.baseUrl]))];
}

/** Environment variables every test reads, each once, in first-use order. */
export function testSecrets(tests: readonly TestCase[]): SecretPart[] {
  const seen = new Map<string, SecretPart>();
  for (const t of tests) for (const s of t.model.secrets) if (!seen.has(s.env)) seen.set(s.env, s);
  return [...seen.values()];
}

/** The lines of .env.example for the hosts: comments, since each has a default. */
export const hostLines = (hosts: ReadonlyArray<readonly [string, string]>): string[] =>
  hosts.length
    ? [
        "",
        "# Settings with a default. Remove the # to run the tests against another environment.",
        ...hosts.map(([name, url]) => `# ${name}=${url}`),
      ]
    : [];

/** The .env.example file: variable names only, never the values from the cURL command. */
export function envFile(tests: readonly TestCase[]): TargetFile | null {
  const secrets = testSecrets(tests);
  if (!secrets.length) return null;
  return {
    tab: "env",
    label: ".env.example",
    name: ".env.example",
    content: [
      "# Secrets the generated tests read. Set each one as an environment variable, or copy this file",
      "# to .env in the folder you run the tests from and fill in the values. Never commit real values.",
      ...secrets.map((s) => `${s.env}=`),
      ...hostLines(testHosts(tests)),
      "",
    ].join("\n"),
    hint: "The tests read these secrets from environment variables, or from a .env file in the folder you run them from: copy this file to .env and fill in the values. Keep .env out of version control.",
  };
}

/** Warnings for what the model holds that `target` cannot do, prefixed per test when there are several. */
export function modelWarnings(
  tests: readonly TestCase[],
  extra: (t: TestCase) => string[]
): string[] {
  const out: string[] = [];
  for (const t of tests) {
    const prefix = tests.length > 1 ? `${t.title ?? t.name}: ` : "";
    for (const w of [...t.model.warnings, ...extra(t)]) out.push(prefix + w);
  }
  return out;
}

/** The file names a `-d @file` body reads, as a warning. */
export function fileBodyWarning(model: RequestModel, how: string): string | null {
  if (model.body.kind !== "files") return null;
  const files = model.body.pieces.filter((p) => p.file).map((p) => `'${p.text}'`);
  return `The request body comes from ${files.join(", ")} (-d @file). The generated test reads the file at run time: put it where the test runs, or change the path. curl removes CR/LF from -d @file content; ${how} sends the file unchanged.`;
}

/** The base name of a path, for a multipart file part. */
export const baseName = (path: string): string => path.split(/[\\/]/).pop() || path;

// ── names ────────────────────────────────────────────────────────────────────

/** ApiTest -> api_test; testGetUser -> test_get_user. */
export function snakeCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

/** ApiTest -> api-test. */
export const kebabCase = (name: string): string => snakeCase(name).replace(/_/g, "-");

// ── exact numbers ────────────────────────────────────────────────────────────

const MAX_SAFE = 2n ** 53n - 1n;

/** True when every number in `value` reads back unchanged as a JavaScript (double) number. */
export function numbersFitDouble(value: BodyValue, depth = 0): boolean {
  if (depth > 200) return false;
  if (value === null || typeof value !== "object") return true;
  if (Array.isArray(value)) return value.every((v) => numbersFitDouble(v, depth + 1));
  if (value instanceof BodyObject)
    return [...value.entries.values()].every((v) => numbersFitDouble(v, depth + 1));
  if (!isNumber(value)) return true;
  if (value.kind === "int") {
    const n = intValue(value);
    return n <= MAX_SAFE && n >= -MAX_SAFE;
  }
  return value.kind === "float" && Number.isFinite(Number(value.text));
}

/** True when no number in `value` is a decimal fraction a double would round (Python ints are exact). */
export function numbersFitPython(value: BodyValue, depth = 0): boolean {
  if (depth > 200) return false;
  if (value === null || typeof value !== "object") return true;
  if (Array.isArray(value)) return value.every((v) => numbersFitPython(v, depth + 1));
  if (value instanceof BodyObject)
    return [...value.entries.values()].every((v) => numbersFitPython(v, depth + 1));
  return !isNumber(value) || value.kind !== "decimal";
}

/** Counts the values in `value`, up to `limit` (a large body stays a string). */
export function countValues(value: BodyValue, limit: number): number {
  let count = 0;
  const stack: BodyValue[] = [value];
  while (stack.length && count <= limit) {
    const item = stack.pop()!;
    count++;
    if (item instanceof BodyObject) stack.push(...item.entries.values());
    else if (Array.isArray(item)) stack.push(...item);
  }
  return count;
}

/** Above this many values a JSON body is sent as its text, not written out as a literal. */
export const MAX_LITERAL_VALUES = 400;

interface LiteralSyntax {
  string(text: string): string;
  key(text: string): string;
  null: string;
  bool(b: boolean): string;
  /** One level of indentation. */
  step: string;
}

const NO_HOLES: ReadonlyMap<string, string> = new Map();

/** A multi-line object/array literal for `value`, starting at `indent`; short lists of plain values stay on one line. */
export function literal(
  value: BodyValue,
  indent: string,
  syntax: LiteralSyntax,
  /** Expressions written in place of the values at these JSON Pointers. */
  holes: ReadonlyMap<string, string> = NO_HOLES
): string {
  const scalar = (v: BodyValue): string | null => {
    if (v === null) return syntax.null;
    if (typeof v === "boolean") return syntax.bool(v);
    if (typeof v === "string") return syntax.string(v);
    if (isNumber(v)) return v.text;
    return null;
  };
  const write = (v: BodyValue, pad: string, at: string): string => {
    const plain = holes.get(at) ?? scalar(v);
    if (plain !== null) return plain;
    const inner = pad + syntax.step;
    if (Array.isArray(v)) {
      if (!v.length) return "[]";
      const items = v.map((item, i) => holes.get(`${at}/${i}`) ?? scalar(item));
      if (items.every((i) => i !== null)) {
        const line = `[${items.join(", ")}]`;
        if (line.length <= 72) return line;
      }
      return `[\n${v.map((item, i) => `${inner}${write(item, inner, `${at}/${i}`)}`).join(",\n")},\n${pad}]`;
    }
    const obj = v as BodyObject;
    if (!obj.size) return "{}";
    const lines = [...obj.entries].map(
      ([k, item]) => `${inner}${syntax.key(k)}: ${write(item, inner, `${at}/${pointerKey(k)}`)}`
    );
    return `{\n${lines.join(",\n")},\n${pad}}`;
  };
  return write(value, indent, "");
}
