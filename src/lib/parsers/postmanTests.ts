/**
 * Postman test scripts, read and never run: the common checks become checks of the generated test, a stored value
 * becomes something a later request can take, and everything else is kept as a comment above the test.
 */
import type { Check, KeptNote, LinkSource } from "@/types/design";
import type { PostmanEvent } from "@/types/import";
import { pointerKey } from "@/lib/codegen/bodyText";
import type { Proposal } from "@/lib/design/answer";
import { redactText } from "@/lib/utils/redaction";

type NewCheck = Proposal["check"];

export interface ScriptResult {
  checks: NewCheck[];
  /** Statuses the script allows. */
  status: number[] | null;
  /** Response schemas written in the script, for a "schema" check. */
  schema: unknown;
  /** Values the script stores for later requests. */
  stored: Array<{ name: string; source: LinkSource }>;
  notes: KeptNote[];
  /** Checks turned into checks, and checks kept as comments. */
  converted: number;
  kept: number;
}

// ── reading the script ───────────────────────────────────────────────────────

/** Where the bracket opened at `at` closes; strings, templates, regular expressions and comments are stepped over. */
function closing(code: string, at: number): number {
  const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const open: string[] = [];
  for (let i = at; i < code.length; i++) {
    const c = code[i]!;
    const skipped = skip(code, i);
    if (skipped > i) {
      i = skipped - 1;
      continue;
    }
    if (pairs[c]) open.push(pairs[c]);
    else if (c === open[open.length - 1]) {
      open.pop();
      if (!open.length) return i;
    }
  }
  return -1;
}

/** The end of the string, comment or regular expression that starts at `i`; `i` itself when none does. */
function skip(code: string, i: number): number {
  const c = code[i]!;
  if (c === '"' || c === "'" || c === "`") {
    for (let j = i + 1; j < code.length; j++) {
      if (code[j] === "\\") j++;
      else if (code[j] === c) return j + 1;
    }
    return code.length;
  }
  if (c === "/" && code[i + 1] === "/") {
    const end = code.indexOf("\n", i);
    return end < 0 ? code.length : end;
  }
  if (c === "/" && code[i + 1] === "*") {
    const end = code.indexOf("*/", i + 2);
    return end < 0 ? code.length : end + 2;
  }
  if (c === "/" && /[(,=:[!&|?{};\n]\s*$/.test(code.slice(Math.max(0, i - 20), i))) {
    const m = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/.exec(code.slice(i));
    if (m) return i + m[0].length;
  }
  return i;
}

/** The statements of a block, comments left out. */
function statements(code: string): string[] {
  const out: string[] = [];
  let now = "";
  const flush = () => {
    if (now.trim()) out.push(now.trim());
    now = "";
  };
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    const end = skip(code, i);
    if (end > i) {
      if (!/^\/[/*]/.test(code.slice(i, i + 2))) now += code.slice(i, end);
      i = end - 1;
      continue;
    }
    if ("([{".includes(c)) {
      const close = closing(code, i);
      if (close < 0) {
        now += code.slice(i);
        break;
      }
      now += code.slice(i, close + 1);
      i = close;
      // `if (…) {…}` and `function f() {…}` end with their block.
      if (c === "{" && /^(if|for|while|function|try|switch|else)\b/.test(now.trim())) flush();
      continue;
    }
    if (c === ";") flush();
    else if (
      c === "\n" &&
      now.trim() &&
      !/[.,+\-*/=&|?:<>]\s*$/.test(now) &&
      !/^\s*[.,+\-*/=&|?:)\]}]/.test(code.slice(i + 1).replace(/^(\s*\/\/[^\n]*\n)+/, ""))
    )
      flush();
    else now += c;
  }
  flush();
  return out;
}

/** A JavaScript literal: strings in any quotes, bare keys, trailing commas. Undefined when it is anything else. */
export function readLiteral(source: string): { value: unknown } | undefined {
  let i = 0;
  const fail = Symbol("not a literal");
  const space = () => {
    while (i < source.length && (/\s/.test(source[i]!) || /^\/[/*]/.test(source.slice(i, i + 2))))
      i = /\s/.test(source[i]!) ? i + 1 : skip(source, i);
  };
  const text = (): string => {
    const end = skip(source, i);
    const raw = source.slice(i, end);
    i = end;
    if (raw[0] === "`" && raw.includes("${")) throw fail;
    return raw
      .slice(1, -1)
      .replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, e: string) =>
        e.length > 1
          ? String.fromCharCode(parseInt(e.slice(1), 16))
          : ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", "0": "\0" }[e] ?? e)
      );
  };
  const value = (): unknown => {
    space();
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") return text();
    if (c === "[") {
      const out: unknown[] = [];
      i++;
      for (space(); source[i] !== "]"; space()) {
        out.push(value());
        space();
        if (source[i] === ",") i++;
        else if (source[i] !== "]") throw fail;
      }
      i++;
      return out;
    }
    if (c === "{") {
      const out: Array<[string, unknown]> = [];
      i++;
      for (space(); source[i] !== "}"; space()) {
        const word = /^[\w$]+/.exec(source.slice(i))?.[0];
        const key = word ?? (/["']/.test(source[i] ?? "") ? text() : null);
        if (key === null) throw fail;
        if (word) i += word.length;
        space();
        if (source[i++] !== ":") throw fail;
        out.push([key, value()]);
        space();
        if (source[i] === ",") i++;
        else if (source[i] !== "}") throw fail;
      }
      i++;
      return Object.fromEntries(out);
    }
    const word = /^(-?\d[\d.]*(?:[eE][+-]?\d+)?|true|false|null)(?![\w$])/.exec(
      source.slice(i)
    )?.[0];
    if (!word) throw fail;
    i += word.length;
    return JSON.parse(word);
  };
  try {
    const out = value();
    space();
    return i >= source.length ? { value: out } : undefined;
  } catch {
    return undefined;
  }
}

// ── turning a statement into a check ─────────────────────────────────────────

const STATUS_NAMES: Record<string, number> = {
  ok: 200,
  created: 201,
  accepted: 202,
  "no content": 204,
  "bad request": 400,
  unauthorized: 401,
  forbidden: 403,
  "not found": 404,
  conflict: 409,
  "unprocessable entity": 422,
};

const TYPES: Record<string, "text" | "number" | "bool" | "object" | "list"> = {
  string: "text",
  number: "number",
  boolean: "bool",
  object: "object",
  array: "list",
};

/** What a script's names stand for: a place in the answer, or a literal. */
interface Names {
  paths: Map<string, string>;
  values: Map<string, string>;
}

const JSON_BODY =
  /^(?:pm\.response\.json\(\)|JSON\.parse\((?:responseBody|pm\.response\.text\(\))\))/;

/** The place in the answer an expression reads: jsonData.items[0].id is /items/0/id. */
function pathOf(expression: string, names: Names): string | null {
  const source = expression.trim();
  let rest: string;
  let path = "";
  const json = JSON_BODY.exec(source);
  if (json) rest = source.slice(json[0].length);
  else {
    const name = /^[A-Za-z_$][\w$]*/.exec(source)?.[0];
    const known = name === undefined ? undefined : names.paths.get(name);
    if (known === undefined) return null;
    path = known;
    rest = source.slice(name!.length);
  }
  while (rest) {
    const m =
      /^\??\.([A-Za-z_$][\w$]*)(?!\s*\()/.exec(rest) ??
      /^\[\s*(\d+)\s*\]/.exec(rest) ??
      /^\[\s*"([^"\\]*)"\s*\]/.exec(rest) ??
      /^\[\s*'([^'\\]*)'\s*\]/.exec(rest);
    if (!m) return null;
    path += `/${pointerKey(m[1]!)}`;
    rest = rest.slice(m[0].length);
  }
  return path;
}

interface Converted {
  checks: NewCheck[];
  status?: number[];
  schema?: unknown;
}

const one = (check: NewCheck): Converted => ({ checks: [check] });

function convertStatement(statement: string, names: Names): Converted | null {
  const code = statement.replace(/^\s*return\s+/, "").trim();
  const literal = (source: string) => readLiteral(names.values.get(source.trim()) ?? source);
  const number = (source: string): number | null => {
    const value = literal(source)?.value;
    return typeof value === "number" ? value : null;
  };

  const onResponse = /^pm\.response\.to\.(?:have|be)\.(\w+)(?:\(([\s\S]*)\))?$/.exec(code);
  if (onResponse) {
    const [, word, argument = ""] = onResponse;
    const args = splitArguments(argument);
    switch (word) {
      case "status": {
        const value = literal(argument)?.value;
        const status =
          typeof value === "number" ? value : STATUS_NAMES[String(value).toLowerCase()];
        return status ? { checks: [], status: [status] } : null;
      }
      case "ok":
        return { checks: [], status: [200] };
      case "json":
        return one({ kind: "header", name: "Content-Type", value: "application/json" });
      case "header": {
        const [name, value] = args.map((a) => literal(a)?.value);
        return typeof name === "string" && typeof value === "string"
          ? one({ kind: "header", name, value })
          : null;
      }
      case "jsonBody": {
        if (!args.length)
          return one({ kind: "header", name: "Content-Type", value: "application/json" });
        const path = literal(args[0]!)?.value;
        if (typeof path !== "string") return null;
        const pointer = pathOf(`$body.${path}`, { ...names, paths: new Map([["$body", ""]]) });
        if (pointer === null) return null;
        if (args.length === 1) return one({ kind: "there", path: pointer });
        const value = literal(args[1]!);
        return value
          ? one({ kind: "equals", path: pointer, value: JSON.stringify(value.value) })
          : null;
      }
      case "jsonSchema": {
        const schema = literal(args[0] ?? "");
        return schema && typeof schema.value === "object"
          ? { checks: [], schema: schema.value }
          : null;
      }
      default:
        return null;
    }
  }

  if (code.startsWith("pm.expect(")) {
    const close = closing(code, "pm.expect".length);
    if (close < 0) return null;
    const [subject = ""] = splitArguments(code.slice("pm.expect(".length, close));
    return convertExpect(subject.trim(), code.slice(close + 1).replace(/\s*\n\s*/g, ""), names);
  }
  const has = /^responseBody\.has\(([\s\S]+)\)$/.exec(code);
  if (has) {
    const text = literal(has[1]!)?.value;
    return typeof text === "string" ? one({ kind: "contains", text }) : null;
  }
  const valid = /^tv4\.validate\(([\s\S]+)\)$/.exec(code);
  if (valid) {
    const [body = "", schema = ""] = splitArguments(valid[1]!);
    const given = literal(schema);
    return pathOf(body, names) === "" && given ? { checks: [], schema: given.value } : null;
  }

  // The old style compares by hand: responseCode.code === 200
  const compared = /^([\s\S]+?)\s*(===?|<=?|>=?)\s*([\s\S]+)$/.exec(code);
  if (!compared) return null;
  const [, left = "", operator = "", right = ""] = compared;
  if (/^(responseCode\.code|pm\.response\.code)$/.test(left.trim())) {
    const status = number(right);
    return operator.startsWith("==") && status ? { checks: [], status: [status] } : null;
  }
  if (/^(responseTime|pm\.response\.responseTime)$/.test(left.trim())) {
    const ms = number(right);
    return operator === "<" && ms ? one({ kind: "time", ms }) : null;
  }
  const length = /^([\s\S]+)\.length$/.exec(left.trim());
  const path = pathOf(length ? length[1]! : left, names);
  const value = literal(right);
  if (path === null || !value) return null;
  if (length)
    return operator.startsWith("==") && typeof value.value === "number"
      ? one({ kind: "length", path, value: value.value })
      : null;
  if (operator.startsWith("=="))
    return one({ kind: "equals", path, value: JSON.stringify(value.value) });
  if (typeof value.value !== "number" || operator.length > 1) return null;
  return one({ kind: operator === ">" ? "above" : "below", path, value: String(value.value) });
}

/** pm.expect(subject)chain, such as pm.expect(jsonData.id).to.be.a("string"). */
function convertExpect(subject: string, chain: string, names: Names): Converted | null {
  const last = /^((?:\.\w+)*)\.(\w+)(?:\(([\s\S]*)\))?$/.exec(chain);
  if (!last) return null;
  const word = last[2]!;
  // "include.keys" asks for these keys; "have.keys" also says there are no others, which no check does.
  const some = word === "keys" && /\.(include|contain)s?\b/.test(last[1]!);
  const words = last[1]!
    .split(".")
    .filter((w) => w && !/^(to|be|have|has|is|been|and|that|deep)$/.test(w))
    .filter((w) => !(some && /^(all|(include|contain)s?)$/.test(w)));
  const argument = last[3];
  const args = argument === undefined ? [] : splitArguments(argument);
  const literal = (source: string | undefined) =>
    source === undefined ? undefined : readLiteral(names.values.get(source.trim()) ?? source);
  const value = literal(args[0]);
  const not = words.length === 1 && words[0] === "not";
  if (words.length && !not) return null;

  if (/^pm\.response\.code$|^responseCode\.code$/.test(subject)) {
    if (not) return null;
    if (/^(equal|equals|eq|eql|eqls)$/.test(word) && typeof value?.value === "number")
      return { checks: [], status: [value.value] };
    if (
      word === "oneOf" &&
      Array.isArray(value?.value) &&
      value.value.every((v) => typeof v === "number")
    )
      return { checks: [], status: value.value as number[] };
    return null;
  }
  if (/^pm\.response\.responseTime$|^responseTime$/.test(subject))
    return !not && /^(below|lessThan|lt)$/.test(word) && typeof value?.value === "number"
      ? one({ kind: "time", ms: value.value })
      : null;
  if (/^pm\.response\.text\(\)$|^responseBody$/.test(subject))
    return !not &&
      /^(include|includes|contain|contains|string)$/.test(word) &&
      typeof value?.value === "string"
      ? one({ kind: "contains", text: value.value })
      : null;
  const header = /^(?:pm\.response\.headers\.get|postman\.getResponseHeader)\(([\s\S]+)\)$/.exec(
    subject
  );
  if (header) {
    const name = readLiteral(header[1]!)?.value;
    if (not || typeof name !== "string" || typeof value?.value !== "string") return null;
    const exact = /^(equal|equals|eq|eql|eqls)$/.test(word);
    const partly =
      /^(include|includes|contain|contains)$/.test(word) && /^content-type$/i.test(name);
    return exact || partly ? one({ kind: "header", name, value: value.value }) : null;
  }

  const length = /^([\s\S]+)\.length$/.exec(subject);
  const path = pathOf(length ? length[1]! : subject, names);
  if (path === null) return null;
  if (length) {
    if (not || typeof value?.value !== "number") return null;
    if (/^(equal|equals|eq|eql|eqls)$/.test(word))
      return one({ kind: "length", path, value: value.value });
    return null;
  }
  if (not) return word === "undefined" ? one({ kind: "there", path }) : null;
  switch (word) {
    case "equal":
    case "equals":
    case "eq":
    case "eql":
    case "eqls":
      return value ? one({ kind: "equals", path, value: JSON.stringify(value.value) }) : null;
    case "true":
    case "false":
    case "null":
      return one({ kind: "equals", path, value: word });
    case "exist":
      return one({ kind: "there", path });
    case "a":
    case "an": {
      const type = TYPES[String(value?.value)];
      return type ? one({ kind: "type", path, type }) : null;
    }
    case "property": {
      if (typeof value?.value !== "string") return null;
      const child = `${path}/${pointerKey(value.value)}`;
      if (args.length === 1) return one({ kind: "there", path: child });
      const expected = literal(args[1]);
      return expected
        ? one({ kind: "equals", path: child, value: JSON.stringify(expected.value) })
        : null;
    }
    case "keys": {
      if (!some) return null;
      const keys = args.flatMap((a) => {
        const v = readLiteral(a)?.value;
        return Array.isArray(v) ? v : [v];
      });
      return keys.length && keys.every((k) => typeof k === "string")
        ? {
            checks: keys.map((k) => ({
              kind: "there" as const,
              path: `${path}/${pointerKey(k as string)}`,
            })),
          }
        : null;
    }
    case "length":
    case "lengthOf":
      return typeof value?.value === "number"
        ? one({ kind: "length", path, value: value.value })
        : null;
    case "above":
    case "greaterThan":
    case "gt":
    case "below":
    case "lessThan":
    case "lt":
      return typeof value?.value === "number"
        ? one({
            kind: /^(above|greaterThan|gt)$/.test(word) ? "above" : "below",
            path,
            value: String(value.value),
          })
        : null;
    case "oneOf":
      return Array.isArray(value?.value)
        ? one({ kind: "oneOf", path, values: value.value.map((v) => JSON.stringify(v)) })
        : null;
    default:
      return null;
  }
}

function splitArguments(source: string): string[] {
  const out: string[] = [];
  let now = "";
  for (let i = 0; i < source.length; i++) {
    const end = skip(source, i);
    const c = source[i]!;
    const to = end > i ? end : "([{".includes(c) ? closing(source, i) + 1 : 0;
    if (to > i) {
      now += source.slice(i, to);
      i = to - 1;
    } else if (c === ",") {
      out.push(now.trim());
      now = "";
    } else now += c;
  }
  if (now.trim()) out.push(now.trim());
  return out;
}

// ── whole scripts ────────────────────────────────────────────────────────────

const SET =
  /^(?:pm\.(?:environment|collectionVariables|globals|variables)\.set|postman\.set(?:Environment|Global)Variable)\(([\s\S]*)\)$/;
const DECLARED = /^(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/;

const scriptText = (event: PostmanEvent): string => {
  const exec = event.script?.exec;
  return Array.isArray(exec) ? exec.join("\n") : String(exec ?? "");
};

const tidy = (code: string): string => {
  const lines = redactText(code).replace(/\t/g, "  ").split("\n");
  const indent = Math.min(
    ...lines
      .slice(1)
      .filter((l) => l.trim())
      .map((l) => /^ */.exec(l)![0].length)
  );
  return lines
    .map((l, i) => (i && Number.isFinite(indent) ? l.slice(indent) : l))
    .join("\n")
    .trim();
};

/** The test scripts that apply to one request: the collection's, its folders' and its own, in that order. */
export function convertTestScripts(events: readonly PostmanEvent[]): ScriptResult {
  const out: ScriptResult = {
    checks: [],
    status: null,
    schema: undefined,
    stored: [],
    notes: [],
    converted: 0,
    kept: 0,
  };
  const names: Names = { paths: new Map(), values: new Map() };
  const declare = (statement: string, into: Names): boolean => {
    const m = DECLARED.exec(statement);
    if (!m) return false;
    const path = pathOf(m[2]!, into);
    if (path !== null) into.paths.set(m[1]!, path);
    else into.values.set(m[1]!, m[2]!.trim());
    return true;
  };
  const store = (statement: string, into: Names): boolean => {
    const m = SET.exec(statement);
    if (!m) return false;
    const [name = "", value = ""] = splitArguments(m[1]!);
    const key = readLiteral(name)?.value;
    const from = /^(?:pm\.response\.headers\.get)\(([\s\S]+)\)$/.exec(value);
    const cookie = /^pm\.cookies\.get\(([\s\S]+)\)$/.exec(value);
    const path = pathOf(value.replace(/\.toString\(\)$/, ""), into);
    const word = readLiteral((from ?? cookie)?.[1] ?? "")?.value;
    if (typeof key !== "string") return false;
    if (typeof word === "string")
      out.stored.push({ name: key, source: { kind: from ? "header" : "cookie", name: word } });
    else if (path) out.stored.push({ name: key, source: { kind: "body", path } });
    else return false;
    return true;
  };
  const keep = (title: string, text: string, isCheck: boolean) => {
    out.notes.push({ title, text: tidy(text) });
    if (isCheck) out.kept++;
  };
  const take = (converted: Converted) => {
    out.checks.push(...converted.checks);
    if (converted.status) out.status = [...new Set([...(out.status ?? []), ...converted.status])];
    if (converted.schema !== undefined) out.schema = converted.schema;
  };

  for (const event of events) {
    if (event?.listen !== "test") continue;
    for (const statement of statements(scriptText(event))) {
      const test = /^pm\.test(\.skip)?\s*\(/.exec(statement);
      if (test) {
        const [title = "", fn = ""] = splitArguments(
          statement.slice(test[0].length, closing(statement, test[0].length - 1))
        );
        const name = String(readLiteral(title)?.value ?? title);
        const open = fn.search(/\{/);
        const arrow = /^(?:\([^)]*\)|\w+)\s*=>\s*(?![\s{])([\s\S]+)$/.exec(fn);
        const body = arrow ? arrow[1]! : open < 0 ? "" : fn.slice(open + 1, closing(fn, open));
        const local: Names = { paths: new Map(names.paths), values: new Map(names.values) };
        const parts: Converted[] = [];
        // A check left out would change what the test means, so it is converted whole or kept whole.
        const whole =
          !test[1] &&
          statements(body).every((line) => {
            if (declare(line, local)) return true;
            const converted = convertStatement(line, local);
            if (converted) parts.push(converted);
            else return store(line, local);
            return true;
          });
        if (whole && parts.length) {
          parts.forEach(take);
          out.converted++;
        } else keep(test[1] ? `${name} (skipped in Postman)` : name, statement, true);
        continue;
      }
      const old = /^tests\s*\[([\s\S]+?)\]\s*=(?!=)\s*([\s\S]+)$/.exec(statement);
      if (old) {
        const converted = convertStatement(old[2]!, names);
        if (converted) {
          take(converted);
          out.converted++;
        } else keep(String(readLiteral(old[1]!)?.value ?? old[1]), statement, true);
        continue;
      }
      if (declare(statement, names) || store(statement, names)) continue;
      // Reading the answer or writing to the console needs no comment.
      if (
        /^console\.\w+\(/.test(statement) ||
        /^\w+\s*=\s*(JSON\.parse|pm\.response\.json)/.test(statement)
      )
        continue;
      if (/\bpm\.test\b|\btests\s*\[/.test(statement)) {
        const count =
          statement.match(/\bpm\.test\s*\(|\btests\s*\[[^\]]*\]\s*=(?!=)/g)?.length ?? 1;
        keep("From the collection's test script", statement, false);
        out.kept += count;
      } else keep("From the collection's test script", statement, false);
    }
  }
  return out;
}

const SIGNS = /\b(CryptoJS|crypto|Hmac|createHmac|jsrsasign|KJUR|sha(1|256|512)|md5)\b/i;

/** A script that runs before the request: which variables and headers it makes, when it looks like a signature. */
export function readPreRequest(events: readonly PostmanEvent[]): {
  signs: string[];
  notes: KeptNote[];
} {
  const code = events
    .filter((e) => e?.listen === "prerequest")
    .map(scriptText)
    .join("\n")
    .trim();
  if (!code) return { signs: [], notes: [] };
  const signs = SIGNS.test(code)
    ? [
        ...[
          ...code.matchAll(/\.set(?:Environment|Global)?(?:Variable)?\(\s*["'`]([^"'`]+)["'`]/g),
        ].map((m) => m[1]!),
        ...[
          ...code.matchAll(
            /headers\.(?:add|upsert)\(\s*\{\s*["']?key["']?\s*:\s*["'`]([^"'`]+)["'`]/g
          ),
        ].map((m) => m[1]!),
      ]
    : [];
  return { signs, notes: [{ title: "Postman runs this before the request", text: tidy(code) }] };
}

export type { NewCheck };
export const withIds = (checks: readonly NewCheck[], prefix: string): Check[] =>
  checks.map((c, i) => ({ id: `${prefix}${i + 1}`, ...c }) as Check);
