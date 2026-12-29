/**
 * The three Java targets of a suite: REST Assured, java.net.http.HttpClient and Playwright. Test classes, rows,
 * checks and flows are written the same way; only how a request is sent and its answer read differs.
 */
import type { CaseRow, CaseValue, Check } from "@/types/design";
import { pointerParts } from "../bodyText";
import { commentSafe, javaString, isJavaKeyword } from "../java";
import type { SecretPart, Val } from "../model";
import { plainName } from "../places";
import { restAssuredPath } from "../emitters/restAssured";
import { intValue, isNumber, parseJsonExact } from "../values";
import type { TargetFile } from "../targets/info";
import {
  allRequests,
  type Capture,
  type Connection,
  type Entry,
  type FilePart,
  type PlannedFlow,
  type PlannedRequest,
  type PlannedStep,
  type Rows,
  type SuitePlan,
  type XmlPiece,
} from "./plan";
import { javaSupport } from "./javaSupport";
import { javaBuildFiles } from "./javaProject";
import { dataFile } from "./files";

type Flavour = "restAssured" | "httpClient" | "playwright";

const I = "    ";

/** Indents every line that isn't empty. */
const pad = (lines: readonly string[], by: string): string[] =>
  lines.flatMap((l) => l.split("\n")).map((l) => (l ? by + l : l));

/** Text inside a comment: it can't end it, and \\u would be read as a character even there. */
const inComment = (text: string) => commentSafe(text).replace(/\*\//g, "* /");
const oneLine = (text: string) => inComment(text.replace(/\s+/g, " ")).trim();

/** Longest text of one Java literal, well under the 65535 bytes a constant may have. */
const CHUNK = 10_000;

/** A Java expression for text: one literal per line of it, so a pasted JSON body stays readable. */
export function javaText(text: string): string {
  const lines = text.split(/(?<=\n)/);
  const parts = lines.flatMap((line) => {
    const chars = Array.from(line);
    const out: string[] = [];
    for (let i = 0; i < chars.length || !i; i += CHUNK)
      out.push(chars.slice(i, i + CHUNK).join(""));
    return out;
  });
  if (parts.length === 1) return javaString(parts[0]!);
  // javac folds literals joined with + into one constant, so long text is joined at run time.
  if (text.length > CHUNK)
    return `String.join("",\n${parts.map((p) => `${I}${I}${javaString(p)}`).join(",\n")})`;
  return parts.map((p) => javaString(p)).join(`\n${I}${I}+ `);
}

/** A Java package name from what the user typed. */
export const javaPackage = (text: string): string =>
  text
    .split(".")
    .map((part) => part.replace(/[^A-Za-z0-9_]/g, "").replace(/^(?=\d)/, "_"))
    .filter(Boolean)
    .map((part) => (isJavaKeyword(part) ? `${part}_` : part.toLowerCase()))
    .join(".") || "tests";

const upper = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** A class name that ends in Test, as Maven's and Gradle's defaults look for. */
export const testClass = (name: string): string => {
  const stem =
    upper(name.replace(/[^A-Za-z0-9_]/g, "").replace(/^test_?(?=[A-Za-z])/i, "")) || "Api";
  return /.Test$/.test(stem) ? stem : `${stem.replace(/^Test$/, "Api")}Test`;
};

/** Local names of one method: what the helpers and the language already use, then the test's own. */
class Locals {
  private readonly used: Set<string>;
  constructor(taken: Iterable<string> = []) {
    this.used = new Set(["c", "cleanUp", "answer", "response", "body", "env", "setting", ...taken]);
  }
  take(name: string): string {
    const base = isJavaKeyword(name) ? `${name}_` : name;
    let out = base;
    for (let n = 2; this.used.has(out); n++) out = `${base}${n}`;
    this.used.add(out);
    return out;
  }
}

/** How a request is written in one place: with a row or without, and which variables hold what it sends. */
interface Written {
  /** Statements before the request. */
  before: string[];
  /** The request, as an expression over several lines; the last has no semicolon. */
  expression: string[];
  /** The JsonNode variable with the body, when the checks or the row need it. */
  body: string | null;
  /** Variables of values outside the body that a check compares, by place. */
  sent: Map<string, string>;
}

export function emitJava(plan: SuitePlan): { files: TargetFile[]; warnings: string[] } {
  const { settings, suite } = plan;
  const flavour: Flavour =
    settings.target === "java-restassured"
      ? "restAssured"
      : settings.target === "java-httpclient"
        ? "httpClient"
        : "playwright";
  const ra = flavour === "restAssured";
  const json = flavour !== "httpClient";
  const junit = settings.framework === "junit5";
  const framework = settings.setup === "framework" ? suite.framework : null;
  const pkg = framework?.location.trim()
    ? javaPackage(framework.location)
    : javaPackage(settings.project.groupId);
  const support = `${pkg}.support`;
  const API = ra ? "ApiSpec" : "ApiClient";
  const warnings: string[] = [];
  // A base class usually hands out its client from an instance method.
  const inherits = !!framework?.baseClass.trim();
  const severalHosts =
    new Set(plan.connections.map((c) => c.setting)).size > 1 &&
    !(flavour === "playwright" && framework?.setsBaseUrl);
  /** The variable each capture is held in, for the class being written. */
  let captures = new Map<string, { name: string; text: boolean }>();

  // ── values ──

  const part = (p: SecretPart, as: "text" | "json"): string => {
    const from = p.from;
    if (!from) return `env(${javaString(p.env)})`;
    if (from.kind === "setting") {
      const call = as === "json" && /^-?\d/.test(p.value) ? "settingNumber" : "setting";
      return `${call}(${javaString(p.env)}, ${from.required ? "null" : javaString(p.value)})`;
    }
    if (from.kind === "capture") {
      const held = captures.get(from.name)!;
      return held.text ? held.name : `Json.${as === "json" ? "write" : "text"}(${held.name})`;
    }
    switch (from.make) {
      case "email":
        return `Unique.email(${from.length ?? 254})`;
      case "text":
        return `Unique.text(${javaString(from.prefix ?? "test-")}, ${from.length ?? 40})`;
      case "digits":
        return `Unique.digits(${from.length ?? 10})`;
      case "uuid":
        return "Unique.uuid()";
      case "now":
        return "Unique.now()";
      case "epoch":
        return "Unique.epoch()";
      case "seconds":
        return "Unique.seconds()";
      case "date":
        return "Unique.day(0)";
      case "days":
        return `Unique.day(${from.days ?? 1})`;
    }
  };

  const val = (v: Val, as: "text" | "json" = "text"): string => {
    const parts = v
      .filter((p) => p !== "")
      .map((p) => (typeof p === "string" ? javaString(p) : part(p, as)));
    if (!parts.length) return '""';
    // A lone expression that isn't a String would not join: all of ours are.
    return parts.join(" + ");
  };

  const pieces = (list: readonly XmlPiece[]): string =>
    list
      .map((p) => {
        if (typeof p === "string") return javaText(p);
        if ("place" in p) {
          const inner = p.inner.length ? pieces(p.inner) : '""';
          return `c.part(${javaString(p.place)}, ${javaString(p.before)}, ${inner}, ${javaString(p.after)})`;
        }
        if (p.encoding === "raw") return val(p.value, "json");
        return `Env.${p.encoding}Text(${val(p.value)})`;
      })
      .join(` + `) || '""';

  /** A value of a row. Outside the body everything is text. */
  const caseValue = (value: CaseValue, place: string): string => {
    if ("repeat" in value) return `Case.repeat(${javaString(value.repeat)}, ${value.count})`;
    if ("file" in value) return javaString(value.file);
    if (!("json" in value)) return "null";
    if (!place.startsWith("/") && place !== "")
      return javaString(
        value.json.startsWith('"') ? (JSON.parse(value.json) as string) : value.json
      );
    return jsonValue(value.json);
  };

  const jsonValue = (text: string): string => {
    const value = parseJsonExact(text);
    if (value === null || typeof value === "boolean") return String(value);
    if (typeof value === "string") return javaString(value);
    if (!isNumber(value)) return `Json.parse(${javaString(text)})`;
    if (value.kind !== "int") return `new BigDecimal(${javaString(value.text)})`;
    const n = intValue(value);
    if (n >= -(2n ** 31n) && n < 2n ** 31n) return n.toString();
    if (n >= -(2n ** 63n) && n < 2n ** 63n) return `${n}L`;
    return `new BigInteger(${javaString(value.text)})`;
  };

  const rowLine = (row: CaseRow): string => {
    let out = `Case.named(${javaString(row.name)})`;
    for (const { place, value } of row.set) {
      const at = javaString(place);
      if ("absent" in value) out += `.notSent(${at})`;
      else if ("secret" in value)
        out += `.make(${at}, () -> ${value.before ? `${javaString(value.before)} + ` : ""}env(${javaString(value.secret)}))`;
      else out += `.set(${at}, ${caseValue(value, place)})`;
    }
    if (row.expected) out += `.expect(${row.expected.join(", ")})`;
    if (row.contains) out += `.contains(${javaString(row.contains)})`;
    return out;
  };

  // ── one request ──

  /** The request's entries as builder calls: .header("X-Channel", "web"). */
  const calls = (
    method: string,
    entries: readonly Entry[],
    sent: Map<string, string>,
    kind: string
  ) =>
    entries.map((e) => {
      const value = sent.get(`${kind} ${e.key}`) ?? val(e.value);
      return `.${method}(${javaString(method === "queryParam" || method === "formParam" ? plainName(e.key) : e.key)}, ${value})${e.todo ? " // TODO: the real value" : ""}`;
    });

  function write(r: PlannedRequest, row: boolean, locals: Locals, prefix: string): Written {
    const before: string[] = [];
    const sent = new Map<string, string>();
    const places = new Map<string, Entry>();
    for (const [kind, list] of [
      ["path", r.pathValues],
      ["query", r.query],
      ["header", r.headers],
      ["cookie", r.cookies],
      ["form", r.body.kind === "form" ? r.body.entries : []],
    ] as const)
      for (const e of list) places.set(`${kind} ${e.key}`, e);
    // A value made for this run is made once, here, when a check compares it with the answer.
    const compared = new Set(
      r.checks.flatMap((c) => (c.kind === "sent" && !/^(\/|$)/.test(c.place) ? [c.place] : []))
    );
    for (const place of compared) {
      const entry = places.get(place);
      if (!entry) continue;
      const name = locals.take(
        `sent${upper(plainName(entry.key).replace(/[^A-Za-z0-9]/g, "") || "Value")}`
      );
      before.push(`String ${name} = ${val(entry.value)};`);
      sent.set(place, name);
    }

    let body: string | null = null;
    let bodyLine: string | null = null;
    const b = r.body;
    const bodyRows =
      row &&
      [r.accepted, r.rejected].some((l) =>
        l?.rows.some((x) => x.set.some((s) => /^(\/|$)/.test(s.place)))
      );
    if (b.kind === "json") {
      const text = pieces(b.pieces);
      const comparesBody = r.checks.some((c) => c.kind === "sent" && /^(\/|$)/.test(c.place));
      if (json && (bodyRows || comparesBody)) {
        body = locals.take(prefix ? `${prefix}Body` : "requestBody");
        const parsed = `Json.parse(${text})`;
        before.push(`JsonNode ${body} = ${bodyRows ? `c.body(${parsed})` : parsed};`);
        bodyLine = `.body(Json.write(${body}))`;
      } else bodyLine = `.body(${text})`;
    } else if (b.kind === "text" || b.kind === "xml") bodyLine = `.body(${pieces(b.pieces)})`;
    else if (b.kind === "file") {
      const [first] = b.pieces;
      bodyLine =
        b.pieces.length === 1
          ? ra
            ? `.body(new File(${javaString(first!.text)}))`
            : `.bodyFile(${javaString(first!.text)})`
          : `.body(${b.pieces
              .map((p) =>
                p.file
                  ? `new String(Files.readAllBytes(Paths.get(${javaString(p.text)})), StandardCharsets.UTF_8)`
                  : javaString(p.text)
              )
              .join(" + ")})`;
    }

    // Each group of credentials is a call of its own, so a row can leave them out.
    const credentials = (headers: string, query: string, cookies: string): string[] =>
      framework?.addsCredentials
        ? []
        : (
            [
              [headers, r.credentials.headers],
              [query, r.credentials.query],
              [cookies, r.credentials.cookies],
            ] as const
          ).flatMap(([call, group]) => (group ? [`.${call}(${API}.${group.name}())`] : []));
    const parts = b.kind === "parts" ? b.parts : [];
    const form = b.kind === "form" ? b.entries : [];
    const lines: string[] = [];
    const at = (l: string) => lines.push(...pad([l], I + I));
    if (ra) {
      lines.push("given()");
      const base = framework
        ? framework.client.trim() || "given()"
        : `${API}.${r.connection.name}()`;
      if (!row && base !== "given()") at(`.spec(${base})`);
      if (row) {
        const chain = [
          ...credentials("headers", "queries", "cookies"),
          ...calls("header", r.headers, sent, "header"),
          ...calls("query", r.query, sent, "query"),
          ...calls("cookie", r.cookies, sent, "cookie"),
          ...calls("path", r.pathValues, sent, "path"),
          ...calls("form", form, sent, "form"),
          ...parts.map(partCall),
        ];
        at(`.spec(${[`Parts.of(c, ${base})`, ...pad([...chain, ".spec()"], I + I)].join("\n")})`);
      }
      if (framework) {
        if (!framework.setsBaseUrl) at(`.baseUri(${host(r.connection)})`);
        at(`.config(${API}.config())`);
        at(".filter(new CurlFilter())");
      }
      if (r.signed) at(".filter(new SignFilter())");
      if (r.auth) at(authLine(r));
      if (!row) {
        credentials("headers", "queryParams", "cookies").forEach(at);
        for (const l of calls("header", r.headers, sent, "header"))
          at(l.replace(/^\.header\("Content-Type", /i, ".contentType("));
        calls("queryParam", r.query, sent, "query").forEach(at);
        calls("cookie", r.cookies, sent, "cookie").forEach(at);
        calls("pathParam", r.pathValues, sent, "path").forEach(at);
        calls("formParam", form, sent, "form").forEach(at);
        for (const p of parts) at(multiPart(p));
      }
      if (bodyLine) at(bodyLine);
      const path = javaString(restAssuredPath(r.path, warnings));
      const verb = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(r.method)
        ? `.${r.method.toLowerCase()}(${path})`
        : `.request(${javaString(r.method)}, ${path})`;
      lines.push(`${I}.when()`, `${I}${I}${verb}`);
    } else {
      const connection = framework
        ? severalHosts
          ? `api(${host(r.connection)})`
          : "api()"
        : `${API}.${r.connection.name}()`;
      lines.push(`${connection}.request(${javaString(r.method)}, ${javaString(r.path)})`);
      if (r.auth)
        warnings.push(
          `${r.title}: ${r.auth.type} sign-in is not in the generated test, which this library doesn't do by itself. Send an Authorization header you got another way.`
        );
      credentials("headers", "queries", "cookies").forEach(at);
      calls("header", r.headers, sent, "header").forEach(at);
      calls("query", r.query, sent, "query").forEach(at);
      calls("cookie", r.cookies, sent, "cookie").forEach(at);
      calls("path", r.pathValues, sent, "path").forEach(at);
      calls("form", form, sent, "form").forEach(at);
      parts.map(partCall).forEach(at);
      if (bodyLine) at(bodyLine);
      if (row) at(".with(c)");
      if (r.signed) at(".signed()");
      at(".send()");
    }
    // The row can change or leave out what a check compares with.
    if (row)
      for (const [place, name] of sent) sent.set(place, `c.text(${javaString(place)}, ${name})`);
    return { before, expression: lines, body, sent };
  }

  /** REST Assured writes a question mark for a letter beyond ASCII unless the part names its character set. */
  const multiPart = (p: (Entry & { mime: string | null }) | FilePart): string => {
    const name = javaString(plainName(p.key));
    if (!("value" in p))
      return `.multiPart(${name}, new File(${javaString(p.path)}), ${javaString(p.mime)})`;
    // eslint-disable-next-line no-control-regex
    if (p.value.every((v) => typeof v === "string" && /^[\u0000-\u007f]*$/.test(v)))
      return `.multiPart(${name}, ${val(p.value)}${p.mime ? `, ${javaString(p.mime)}` : ""})`;
    return `.multiPart(new MultiPartSpecBuilder(${val(p.value)}).controlName(${name})${p.mime ? `.mimeType(${javaString(p.mime)})` : ""}.charset("UTF-8").build())`;
  };

  const partCall = (
    p: (Entry & { mime: string | null }) | { key: string; path: string; mime: string }
  ) =>
    "value" in p
      ? `.part(${javaString(p.key)}, ${val(p.value)}, ${p.mime ? javaString(p.mime) : "null"})`
      : `.file(${javaString(p.key)}, ${javaString(p.path)}, ${javaString(p.mime)})`;

  function authLine(r: PlannedRequest): string {
    const a = r.auth!;
    if (a.type === "digest") return `.auth().digest(${val(a.user)}, ${val(a.password)})`;
    if (a.type === "ntlm")
      return `.auth().ntlm(${val(a.user)}, ${val(a.password)}, "", ${javaString(a.domain)})`;
    return `// --negotiate (Kerberos) has no REST Assured equivalent: configure it in the HTTP client`;
  }

  const host = (c: Connection): string =>
    `setting(${javaString(c.setting)}, ${c.required ? "null" : javaString(c.baseUrl)})`;

  // ── checks ──

  const RESPONSE = ra ? "Response" : "ApiResponse";
  const read = {
    status: (r: string) => (ra ? `${r}.statusCode()` : `${r}.status()`),
    text: (r: string) => (ra ? `${r}.asString()` : `${r}.body()`),
    header: (r: string, name: string) => `${r}.header(${javaString(name)})`,
    cookie: (r: string, name: string) => `${r}.cookie(${javaString(name)})`,
    time: (r: string) => (ra ? `${r}.time()` : `${r}.milliseconds()`),
  };

  /** Statements that check the answer in `response`: its status, then what the user ticked. */
  function verify(
    r: PlannedRequest,
    response: string,
    written: Written,
    rows: Rows | null
  ): string[] {
    const out: string[] = [];
    const statuses = rows?.expected ?? r.status;
    const list = statuses.join(", ");
    const checks = rows === r.rejected && rows ? [] : r.checks;
    if (ra) {
      const chain: string[] = [];
      if (settings.assertStatus)
        chain.push(
          rows
            ? `.statusCode(is(in(c.expected(${list}))))`
            : statuses.length > 1
              ? `.statusCode(is(in(Arrays.asList(${list}))))`
              : `.statusCode(${list})`
        );
      if (rows && rows === r.rejected && rows.rows.some((x) => x.contains))
        chain.push(".body(containsString(c.answerText()))");
      const matchers: string[] = [];
      for (const check of checks) {
        const line = raCheck(check, written);
        if (line === null) continue;
        if ("path" in line) matchers.push(`${javaString(line.path)}, ${line.matcher}`);
        else chain.push(line.call);
      }
      if (matchers.length)
        // One body() call reports every check that fails; a chain of them stops at the first.
        chain.push(`.body(${matchers.map((m, i) => (i ? `${I}${I}${I}${m}` : m)).join(",\n")})`);
      if (chain.length)
        out.push(
          `${response}.then()`,
          ...chain.map((l, i) => `${I}${I}${l}${i === chain.length - 1 ? ";" : ""}`)
        );
    } else {
      if (settings.assertStatus)
        out.push(
          rows
            ? `c.check(${read.status(response)}, ${list});`
            : statuses.length > 1
              ? assertTrue(
                  `Arrays.asList(${list}).contains(${read.status(response)})`,
                  `"status " + ${read.status(response)}`
                )
              : assertEquals(read.status(response), list, "status")
        );
      if (rows && rows === r.rejected && rows.rows.some((x) => x.contains))
        out.push(`new Checks(${read.text(response)}).contains(c.answerText()).verify();`);
    }
    const chain = checks.flatMap((check) => {
      const line = plainCheck(check, written, response);
      return line ? [line] : [];
    });
    if (chain.length)
      out.push(
        `new Checks(${read.text(response)})`,
        ...chain.map((l) => `${I}${I}${l}`),
        `${I}${I}.verify();`
      );
    for (const check of checks)
      if (check.kind === "schema")
        out.push(
          `Schema.check(${javaString(`/schemas/${r.schemas[check.status]}`)}, ${read.text(response)});`
        );
    return out;
  }

  const assertEquals = (actual: string, expected: string, message: string) =>
    junit
      ? `assertEquals(${expected}, ${actual}, ${javaString(message)});`
      : `assertEquals(${actual}, ${expected}, ${javaString(message)});`;
  const assertTrue = (condition: string, message: string) =>
    `assertTrue(${condition}, ${message});`;

  /** What a "sent" check compares with, as an expression; null when it isn't known here. */
  const sentValue = (
    place: string,
    written: Written
  ): { node: string } | { text: string } | null =>
    /^(\/|$)/.test(place)
      ? written.body
        ? { node: `Json.at(${written.body}, ${javaString(place)})` }
        : null
      : written.sent.has(place)
        ? { text: written.sent.get(place)! }
        : null;

  const TYPES = {
    text: "text",
    number: "number",
    bool: "bool",
    object: "object",
    list: "list",
  } as const;

  /** A check as a call on Checks. For REST Assured only what its own matchers can't say. */
  function plainCheck(check: Check, written: Written, response: string): string | null {
    if (ra && !["xmlThere", "xmlEquals"].includes(check.kind)) return null;
    const at = "path" in check ? javaString(check.path) : "";
    switch (check.kind) {
      case "there":
        return `.there(${at})`;
      case "absent":
        return `.absent(${at})`;
      case "type":
        return check.optional
          ? `.optional(${at}, ${javaString(check.type)})`
          : `.${TYPES[check.type]}(${at})`;
      case "sent": {
        const sent = sentValue(check.place, written);
        return (
          sent && ("node" in sent ? `.sent(${at}, ${sent.node})` : `.sentText(${at}, ${sent.text})`)
        );
      }
      case "equals":
        return `.equal(${at}, ${jsonValue(check.value)})`;
      case "oneOf":
        return `.oneOf(${at}, ${check.values.map((v) => (v === "null" ? "(Object) null" : jsonValue(v))).join(", ")})`;
      case "format":
        return `.format(${at}, ${javaString(check.format)})`;
      case "above":
      case "below":
        return `.${check.kind}(${at}, ${javaString(check.value)})`;
      case "length":
        return `.length(${at}, ${check.value})`;
      case "every":
        return `.every(${at}, ${javaString(check.item)}, ${javaString(check.type)})`;
      case "contains":
        return `.contains(${javaString(check.text)})`;
      case "header":
        return `.header(${javaString(check.name)}, ${read.header(response, check.name)}, ${javaString(check.value)})`;
      case "noErrors":
        return ".noErrors()";
      case "empty":
        return ".empty()";
      case "time":
        return `.fasterThan(${check.ms}, ${read.time(response)})`;
      case "xmlThere":
        return `.xmlThere(${at})`;
      case "xmlEquals":
        return `.xmlEqual(${at}, ${javaString(check.value)})`;
      case "schema":
        return null;
    }
  }

  const CLASSES = {
    text: "String.class",
    number: "Number.class",
    bool: "Boolean.class",
    object: "Map.class",
    list: "List.class",
  } as const;

  /** A check as a REST Assured matcher on a path, or a call of its own. */
  function raCheck(
    check: Check,
    written: Written
  ): { path: string; matcher: string } | { call: string } | null {
    const on = (path: string, matcher: string) => ({ path: gpath(path), matcher });
    const parent = (path: string, matcher: (key: string) => string) => {
      const parts = pointerParts(path);
      const key = parts.pop() ?? "";
      const up = path.slice(0, path.lastIndexOf("/"));
      return on(up, matcher(/^\d+$/.test(key) ? key : javaString(key)));
    };
    switch (check.kind) {
      case "there":
        return parent(check.path, (key) => `Same.has(${key})`);
      case "absent":
        return parent(check.path, (key) => `Same.without(${key})`);
      case "type":
        return check.optional
          ? parent(check.path, (key) => `Same.optional(${key}, ${CLASSES[check.type]})`)
          : on(check.path, `instanceOf(${CLASSES[check.type]})`);
      case "sent": {
        const sent = sentValue(check.place, written);
        return (
          sent &&
          on(check.path, "node" in sent ? `Same.sent(${sent.node})` : `Same.sentText(${sent.text})`)
        );
      }
      case "equals": {
        const value = jsonValue(check.value);
        return on(
          check.path,
          value === "null"
            ? "nullValue()"
            : /^("|true$|false$)/.test(value)
              ? `equalTo(${value})`
              : `Same.as(${value})`
        );
      }
      case "oneOf":
        return on(
          check.path,
          `anyOf(${check.values.map((v) => (v === "null" ? "nullValue()" : `Same.as(${jsonValue(v)})`)).join(", ")})`
        );
      case "format":
        return on(check.path, `Same.format(${javaString(check.format)})`);
      case "above":
      case "below":
        return on(check.path, `Same.${check.kind}(${javaString(check.value)})`);
      case "length":
        return on(check.path, `hasSize(${check.value})`);
      case "every":
        return on(check.path + check.item, `everyItem(instanceOf(${CLASSES[check.type]}))`);
      case "contains":
        return { call: `.body(containsString(${javaString(check.text)}))` };
      case "header":
        return {
          call: /^content-type$/i.test(check.name)
            ? `.contentType(startsWith(${javaString(check.value)}))`
            : `.header(${javaString(check.name)}, equalToIgnoringCase(${javaString(check.value)}))`,
        };
      case "noErrors":
        return on("/errors", "Same.nothing()");
      case "empty":
        return { call: ".body(emptyString())" };
      case "time":
        return { call: `.time(lessThan(${check.ms}L))` };
      default:
        return null;
    }
  }

  // ── a request as tests ──

  const groups = (tags: readonly string[]): string[] => [...new Set(tags.filter(Boolean))];

  const testAnnotations = (
    tags: readonly string[],
    provider: string | null,
    name: string
  ): string[] => {
    if (junit)
      return [
        ...(provider
          ? [
              `@ParameterizedTest(name = ${javaString(`${name}: {0}`)})`,
              `@MethodSource(${javaString(provider)})`,
            ]
          : ["@Test"]),
        ...groups(tags).map((t) => `@Tag(${javaString(junitTag(t))})`),
      ];
    const named = groups(tags);
    const args = [
      ...(provider ? [`dataProvider = ${javaString(provider)}`] : []),
      ...(named.length
        ? [
            `groups = ${named.length === 1 ? javaString(named[0]!) : `{${named.map(javaString).join(", ")}}`}`,
          ]
        : []),
    ];
    return [args.length ? `@Test(${args.join(", ")})` : "@Test"];
  };

  const junitTag = (tag: string) => tag.trim().replace(/[\s,()&|!]+/g, "-");
  const visibility = junit ? "" : "public ";

  const providerLines = (
    name: string,
    r: PlannedRequest,
    list: Rows,
    group: "accepted" | "rejected"
  ): string[] => {
    const from = r.dataFile
      ? `Case.load(${javaString(`/data/${r.dataFile}`)}, ${javaString(group)})`
      : null;
    const rows = list.rows.map(
      (row, i) => `${I}${I}${rowLine(row)}${i === list.rows.length - 1 ? "" : ","}`
    );
    if (junit)
      return [
        `static List<Case> ${name}() {`,
        ...(from ? [`${I}return ${from};`] : [`${I}return Arrays.asList(`, ...rows, `${I});`]),
        "}",
      ];
    return [
      "@DataProvider",
      `public Object[] ${name}() {`,
      ...(from
        ? [`${I}return ${from}.toArray();`]
        : [`${I}return new Object[] {`, ...rows, `${I}};`]),
      "}",
    ];
  };

  const doc = (r: PlannedRequest, about: string): string[] => {
    const notes = r.notes.flatMap((n) => [
      ` * ${oneLine(n.title)}`,
      ...n.text.split("\n").map((l) => ` *     ${inComment(l).trimEnd()}`),
    ]);
    const title = oneLine(about);
    return notes.length ? ["/**", ` * ${title}`, " *", ...notes, " */"] : [`/** ${title} */`];
  };

  /** The lines of a statement that puts the request's answer into `variable`. */
  const assign = (variable: string, w: Written): string[] => [
    ...w.before,
    `${RESPONSE} ${variable} = ${w.expression.join("\n")};`,
  ];

  function requestTests(r: PlannedRequest): string[][] {
    captures = new Map();
    const out: string[][] = [];
    const throws = ra && r.body.kind !== "file" ? "" : " throws Exception";
    // Both tables send the same request, so it is written once.
    const helper = r.accepted && r.rejected ? sender(r, throws) : null;
    const test = (name: string, list: Rows | null, tags: string[], provider: string | null) => {
      const w = helper ? helper.call : write(r, !!list, new Locals(), "");
      const title = list && list === r.rejected ? `${r.title}: what it should reject` : r.title;
      return [
        ...doc(r, title),
        ...testAnnotations(tags, provider, name),
        `${visibility}void ${name}(${list ? "Case c" : ""})${throws} {`,
        ...pad([...assign("response", w), "", ...verify(r, "response", w, list)], I),
        "}",
      ];
    };
    if (r.accepted) out.push(providerLines(`${r.name}Rows`, r, r.accepted, "accepted"));
    out.push(test(r.name, r.accepted, r.tags, r.accepted ? `${r.name}Rows` : null));
    if (r.rejected) {
      out.push(providerLines(`${r.name}RejectedRows`, r, r.rejected, "rejected"));
      out.push(
        test(`${r.name}Rejected`, r.rejected, [...r.tags, "rejected"], `${r.name}RejectedRows`)
      );
    }
    if (helper) out.push(...helper.methods);
    return out;
  }

  /** The request as methods of the class: its body with a row's changes, and the sending. */
  function sender(r: PlannedRequest, throws: string): { methods: string[][]; call: Written } {
    const w = write(r, true, new Locals(), "");
    const send = `send${upper(r.name)}`;
    const methods: string[][] = [];
    const before = [...w.before];
    if (w.body) {
      const line = before.pop()!;
      const make = `${r.name}Body`;
      const taken = line.includes("c.body(") ? "Case c" : "";
      methods.push([
        `private static JsonNode ${make}(${taken}) {`,
        `${I}return ${line
          .slice(line.indexOf(" = ") + 3)
          .split("\n")
          .join(`\n${I}`)}`,
        "}",
      ]);
      before.push(`JsonNode ${w.body} = ${make}(${taken && "c"});`);
    }
    const values = before.map((l) => l.slice(0, l.indexOf(" = ")));
    methods.push([
      `private ${inherits ? "" : "static "}${RESPONSE} ${send}(${["Case c", ...values].join(", ")})${throws} {`,
      ...pad([`return ${w.expression.join("\n")};`], I),
      "}",
    ]);
    return {
      methods,
      call: {
        ...w,
        before,
        expression: [`${send}(${["c", ...values.map((v) => v.split(" ")[1])].join(", ")})`],
      },
    };
  }

  // ── flows ──

  function captureLines(
    step: PlannedStep,
    response: string,
    fields: Map<string, string>,
    locals: Locals
  ): string[] {
    return step.captures.map((capture) => {
      const text = takeExpression(capture, step.title, response);
      const secret = capture.secret;
      const isText = !!secret || capture.text;
      const value = secret
        ? `Env.secret(${javaString(secret)}, ${capture.text ? text : `Json.text(${text})`})`
        : text;
      const field = fields.get(capture.name);
      const name = field ?? locals.take(capture.name);
      captures.set(capture.name, { name, text: isText });
      return field
        ? `${field} = ${value};`
        : `${isText ? "String" : "JsonNode"} ${name} = ${value};`;
    });
  }

  function takeExpression({ link }: Capture, step: string, response: string): string {
    const from = `${javaString(step)}, ${read.status(response)}, ${read.text(response)}`;
    const s = link.source;
    if (s.kind === "header")
      return `Take.value(${from}, ${javaString(`${s.name} header`)}, ${read.header(response, s.name)})`;
    if (s.kind === "cookie")
      return `Take.value(${from}, ${javaString(`${s.name} cookie`)}, ${read.cookie(response, s.name)})`;
    return s.item
      ? `Take.body(${from}, ${javaString(s.path)}, ${javaString(s.item.field)}, ${jsonValue(s.item.value)}, ${javaString(s.item.then)})`
      : `Take.body(${from}, ${javaString(s.path)})`;
  }

  /** The steps of a flow up to `last` (all of them without one), as statements inside the CleanUp block. */
  function flowSteps(
    flow: PlannedFlow,
    locals: Locals,
    fields: Map<string, string>,
    cased: Rows | null,
    last?: PlannedStep
  ): string[] {
    const out: string[] = [];
    const rejecting = !!last;
    const until = last ? flow.steps.indexOf(last) : flow.steps.length;
    flow.steps.forEach((step, i) => {
      if (i > until) return;
      const row = step === flow.cased && !!cased;
      const variable = locals.take(step.name);
      const w = write(step.request, row, locals, step.name);
      if (out.length) out.push("");
      out.push(`// ${oneLine(step.title)}`);
      if (step.kind === "cleanUp") {
        out.push(
          "cleanUp.after(() -> {",
          ...pad([...assign(variable, w), ...verify(step.request, variable, w, null)], I),
          "});"
        );
        return;
      }
      if (step.kind === "wait") {
        const { path, value, everySeconds, upToSeconds } = step.wait!;
        const what = `${step.title}: ${path} to be ${value}`;
        out.push(
          ...w.before,
          `${RESPONSE} ${variable} = Wait.until(${javaString(what)}, ${upToSeconds}, ${everySeconds},`,
          `${I}${I}() -> ${w.expression[0]}`,
          ...pad(w.expression.slice(1, -1), `${I}${I}`),
          `${I}${I}${w.expression[w.expression.length - 1]},`,
          `${I}${I}answer -> Json.same(Json.at(Json.parse(${read.text("answer")}), ${javaString(path)}), Json.node(${jsonValue(value)})));`
        );
      } else out.push(...assign(variable, w));
      if (rejecting && step === last) {
        out.push(...verify(step.request, variable, w, cased));
        return;
      }
      out.push(...verify(step.request, variable, w, row ? cased : null));
      out.push(...captureLines(step, variable, fields, locals));
    });
    return out;
  }

  function flowClass(flow: PlannedFlow): { name: string; members: string[][] } {
    captures = new Map();
    const members: string[][] = [];
    const fields = new Map<string, string>();
    const names = new Locals();
    for (const step of flow.signIn)
      for (const c of step.captures) {
        const name = names.take(c.name);
        fields.set(c.name, name);
        members.push([`private static ${c.secret || c.text ? "String" : "JsonNode"} ${name};`]);
      }
    if (flow.signIn.length) {
      const locals = new Locals(fields.values());
      const lines: string[] = [];
      for (const step of flow.signIn) {
        const variable = locals.take(step.name);
        const w = write(step.request, false, locals, step.name);
        lines.push(
          ...(lines.length ? [""] : []),
          `// ${oneLine(step.title)}`,
          ...assign(variable, w),
          ...verify(step.request, variable, w, null),
          ...captureLines(step, variable, fields, locals)
        );
      }
      members.push([
        "/** Signs in once for every test of this class. */",
        junit ? "@BeforeAll" : "@BeforeClass(alwaysRun = true)",
        `${junit ? (inherits ? "" : "static ") : "public "}void signIn() throws Exception {`,
        ...pad(lines, I),
        "}",
      ]);
    }
    const signedIn = new Map(captures);
    const cased = flow.cased?.request ?? null;
    const method = (name: string, tags: string[], rows: Rows | null, last?: PlannedStep) => {
      captures = new Map(signedIn);
      const locals = new Locals(fields.values());
      const lines = flowSteps(flow, locals, new Map(), rows, last);
      const cleans = flow.steps.some(
        (s, i) => s.kind === "cleanUp" && (!last || i <= flow.steps.indexOf(last))
      );
      const provider = rows ? `${name}Rows` : null;
      if (rows)
        members.push(providerLines(provider!, cased!, rows, last ? "rejected" : "accepted"));
      members.push([
        `/** ${oneLine(flow.title)}: ${oneLine(
          flow.steps
            .filter((s) => !last || flow.steps.indexOf(s) <= flow.steps.indexOf(last))
            .map((s) => s.title)
            .join(", ")
        )}. */`,
        ...testAnnotations(tags, provider, name),
        `${visibility}void ${name}(${rows ? "Case c" : ""}) throws Exception {`,
        ...(cleans
          ? [`${I}try (CleanUp cleanUp = new CleanUp()) {`, ...pad(lines, I + I), `${I}}`]
          : pad(lines, I)),
        "}",
      ]);
    };
    const tags = groups([...settings.tags, ...flow.tags]);
    method(flow.name, tags, cased?.accepted ?? null);
    if (cased?.rejected)
      method(`${flow.name}Rejected`, [...tags, "rejected"], cased.rejected, flow.cased!);
    return { name: testClass(`${flow.name}Flow`), members };
  }

  // ── classes ──

  const classFile = (name: string, members: string[][], tab: string): TargetFile => {
    const extend = framework?.baseClass.trim() ? ` extends ${framework.baseClass.trim()}` : "";
    const body: string[] = [];
    if (framework && !ra)
      members = [
        [
          `private ${inherits ? "" : "static "}Connection api(${severalHosts ? "String baseUrl" : ""}) {`,
          `${I}return Connection.of(${framework.client.trim() || "client()"}, ${
            flavour === "playwright" && framework.setsBaseUrl
              ? '""'
              : severalHosts
                ? "baseUrl"
                : host(plan.connections[0]!)
          });`,
          "}",
        ],
        ...members,
      ];
    for (const m of members) body.push("", ...pad(m, I));
    const text = body.join("\n");
    const lines = [
      junit ? "@ExtendWith(OnFailure.class)" : "@Listeners(OnFailure.class)",
      ...(junit && inherits && text.includes("@BeforeAll")
        ? ["@TestInstance(TestInstance.Lifecycle.PER_CLASS)"]
        : []),
      `${visibility}class ${name}${extend} {`,
      ...body,
      "}",
    ];
    return {
      tab,
      label: `${name}.java`,
      name: `${name}.java`,
      path: `src/test/java/${pkg.replace(/\./g, "/")}/${name}.java`,
      language: "java",
      content: [
        `package ${pkg};`,
        "",
        ...importsOf(`${lines.join("\n")}\n${text}`, support, junit),
        "",
        ...lines,
        "",
      ].join("\n"),
    };
  };

  const classes: Array<{ name: string; members: string[][] }> = [];
  const main = testClass(settings.className || "Api");
  if (plan.requests.length) {
    if (settings.layout === "perRequest")
      for (const r of plan.requests)
        classes.push({ name: testClass(r.name), members: requestTests(r) });
    else classes.push({ name: main, members: plan.requests.flatMap(requestTests) });
  }
  for (const flow of plan.flows) classes.push(flowClass(flow));
  const used = new Set<string>();
  const files: TargetFile[] = classes.map(({ name, members }, i) => {
    const base = name.slice(0, -4);
    let out = name;
    for (let n = 2; used.has(out.toLowerCase()); n++) out = `${base}${n}Test`;
    used.add(out.toLowerCase());
    return classFile(out, members, i ? `test-${i + 1}` : "test");
  });

  for (const r of allRequests(plan))
    if (r.dataFile && !files.some((f) => f.name === r.dataFile))
      files.push(dataFile(r, "src/test/resources/data"));
  for (const [name, schema] of Object.entries(plan.schemas))
    files.push({
      tab: `schema-${name}`,
      label: name,
      name,
      path: `src/test/resources/schemas/${name}`,
      language: "json",
      content: `${JSON.stringify(schema, null, 2)}\n`,
      hint: "The whole shape of an answer, from your API's own description (JSON Schema draft-07).",
    });

  const tests = files.map((f) => f.content).join("\n");
  files.push(...javaSupport(plan, { flavour, pkg: support, junit, val, host, tests }));
  files.push(...javaBuildFiles(plan, `src/test/java/${support.replace(/\./g, "/")}`, !!framework));
  return { files, warnings: [...new Set(warnings)] };
}

/** /items/0/sku as REST Assured's items[0].sku; the top of the body is $. */
export function gpath(pointer: string): string {
  const out = pointerParts(pointer)
    .map((part, i) =>
      /^\d+$/.test(part)
        ? `[${part}]`
        : `${i ? "." : ""}${/^[A-Za-z_$][\w$]*$/.test(part) ? part : `'${part.replace(/'/g, "\\'")}'`}`
    )
    .join("");
  return out || "$";
}

/** Imports by the names the code uses, strings and comments left out of the search. */
const IMPORTS: Array<[RegExp, string]> = [
  [/\bJsonNode\b/, "com.fasterxml.jackson.databind.JsonNode"],
  [/\bMultiPartSpecBuilder\b/, "io.restassured.builder.MultiPartSpecBuilder"],
  [/\bResponse \w+[ (]/, "io.restassured.response.Response"],
  [/new File\(/, "java.io.File"],
  [/\bBigDecimal\(/, "java.math.BigDecimal"],
  [/\bBigInteger\(/, "java.math.BigInteger"],
  [/\bStandardCharsets\b/, "java.nio.charset.StandardCharsets"],
  [/\bFiles\./, "java.nio.file.Files"],
  [/\bPaths\./, "java.nio.file.Paths"],
  [/\bArrays\./, "java.util.Arrays"],
  [/\bList(<|\.class)/, "java.util.List"],
  [/\bMap(<|\.class)/, "java.util.Map"],
];

const SUPPORT = [
  "ApiClient",
  "ApiRequest",
  "ApiResponse",
  "ApiSpec",
  "Case",
  "Checks",
  "CleanUp",
  "Connection",
  "CurlFilter",
  "Env",
  "Json",
  "OnFailure",
  "Parts",
  "Same",
  "Schema",
  "SignFilter",
  "Take",
  "Unique",
  "Wait",
];

const HAMCREST = [
  "anyOf",
  "containsString",
  "emptyString",
  "equalTo",
  "equalToIgnoringCase",
  "everyItem",
  "hasSize",
  "in",
  "instanceOf",
  "is",
  "lessThan",
  "nullValue",
  "startsWith",
];

function importsOf(code: string, support: string, junit: boolean): string[] {
  const text = code
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  const has = (name: string) => new RegExp(`(?<![.\\w])${name}\\(`).test(text);
  const plain = IMPORTS.filter(([used]) => used.test(text)).map(([, name]) => name);
  for (const name of SUPPORT)
    if (new RegExp(`(?<![.\\w])${name}\\b`).test(text)) plain.push(`${support}.${name}`);
  const annotation = (name: string, from: string) => {
    if (new RegExp(`@${name}\\b`).test(text)) plain.push(`${from}.${name}`);
  };
  if (junit) {
    for (const a of ["BeforeAll", "Tag", "Test", "TestInstance"])
      annotation(a, "org.junit.jupiter.api");
    annotation("ExtendWith", "org.junit.jupiter.api.extension");
    annotation("ParameterizedTest", "org.junit.jupiter.params");
    annotation("MethodSource", "org.junit.jupiter.params.provider");
  } else
    for (const a of ["BeforeClass", "DataProvider", "Listeners", "Test"])
      annotation(a, "org.testng.annotations");
  const statics = [
    ...(has("given") ? ["io.restassured.RestAssured.given"] : []),
    ...["env", "setting", "settingNumber"].filter(has).map((n) => `${support}.Env.${n}`),
    ...HAMCREST.filter(has).map((n) => `org.hamcrest.Matchers.${n}`),
    ...["assertEquals", "assertTrue"]
      .filter(has)
      .map((n) => `${junit ? "org.junit.jupiter.api.Assertions" : "org.testng.Assert"}.${n}`),
  ];
  return [
    ...statics.sort().map((n) => `import static ${n};`),
    ...(statics.length ? [""] : []),
    ...[...new Set(plain)].sort().map((n) => `import ${n};`),
  ];
}
