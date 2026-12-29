/**
 * Playwright API tests in TypeScript: one spec file with a test per request, using the `request` fixture (no
 * browser is started), a package.json to install @playwright/test, and a config with a small reporter that
 * keeps secrets out of the reports.
 */
import { toCamelCase } from "../java";
import type { BodyPiece } from "../bodyText";
import type { RequestModel, Val } from "../model";
import {
  MAX_LITERAL_VALUES,
  baseName,
  countValues,
  envFile,
  fileBodyWarning,
  loggedHeader,
  loggedRequest,
  mergeVal,
  kebabCase,
  literal,
  modelWarnings,
  numbersFitDouble,
  pathParamValue,
  requestHeaders,
  testSecrets,
  urlPieces,
} from "./common";
import type { TargetFile, TargetModule, TargetOptions, TestCase } from "./info";

const PLAYWRIGHT_VERSION = "^1.66.0";
const TYPES_NODE_VERSION = "^22.0.0";

export const tsString = (text: string): string => JSON.stringify(text);
const IDENT = /^[A-Za-z_$][\w$]*$/;
/** An object-literal key. `__proto__`, bare or quoted, would set the prototype instead, so it is computed. */
export const tsKey = (key: string): string =>
  key === "__proto__" ? `[${tsString(key)}]` : IDENT.test(key) ? key : tsString(key);

const TS_SYNTAX = {
  string: tsString,
  key: tsKey,
  null: "null",
  bool: (b: boolean) => String(b),
  step: "  ",
};

/** A TypeScript expression for a value with secrets: "Bearer " + env("API_TOKEN"). */
function tsVal(v: Val): string {
  const parts = v
    .filter((p) => p !== "")
    .map((p) => (typeof p === "string" ? tsString(p) : `env(${tsString(p.env)})`));
  return parts.length ? parts.join(" + ") : '""';
}

/** A body's text with a value put in at each hole. */
function tsPieces(pieces: ReadonlyArray<BodyPiece<Val>>): string {
  return pieces
    .map((p) =>
      typeof p === "string"
        ? tsString(p)
        : p.encoding === "json"
          ? `JSON.stringify(${tsVal(p.value)}).slice(1, -1)`
          : p.encoding === "form"
            ? `encodeURIComponent(${tsVal(p.value)})`
            : p.encoding === "xml"
              ? `xmlText(${tsVal(p.value)})`
              : tsVal(p.value)
    )
    .join(" + ");
}

const I = "    ";
const O = "      ";

const RESERVED = new Set([
  "request",
  "response",
  "start",
  "elapsedMs",
  "env",
  "setting",
  "send",
  "test",
  "expect",
  "playwright",
]);

function localName(param: string, used: Set<string>): string {
  let name = IDENT.test(param) ? param : toCamelCase(param);
  if (!IDENT.test(name)) name = `p${name}`;
  let candidate = name;
  for (let n = 2; used.has(candidate) || RESERVED.has(candidate); n++) candidate = `${name}${n}`;
  used.add(candidate);
  return candidate;
}

const oneLine = (text: string) => text.replace(/[\r\n\u2028\u2029]+/g, " ");

function emitTest(test: TestCase, opts: TargetOptions, warnings: string[]): string[] {
  const m: RequestModel = test.model;
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);
  const used = new Set<string>();
  const proxied = !!m.proxy;

  if (test.title) add(`  // ${oneLine(test.title)}`);
  add(`  test(${tsString(test.name)}, async ({ ${proxied ? "playwright" : "request"} }) => {`);

  // URL with path parameters as constants the user fills in.
  const params: string[] = [];
  let todos = false;
  const pieces = urlPieces(m).map((p) => {
    if ("text" in p) return p.text.replace(/[`\\$]/g, (c) => `\\${c}`);
    const local = localName(p.param, used);
    const { value, todo } = pathParamValue(m, p.param);
    todos ||= todo;
    params.push(
      `${I}const ${local} = ${tsString(value)};${todo ? " // Replace with actual value" : ""}`
    );
    return `\${${local}}`;
  });
  if (todos) add(`${I}// TODO: Set actual path parameter values`);
  if (params.length) add(...params, "");
  const base = `setting(${tsString(m.baseSetting)}, ${tsString(m.baseUrl)})`;
  const url = `${base} + ${params.length ? `\`${pieces.join("")}\`` : tsString(m.endpoint)}`;

  if (proxied) {
    const p = m.proxy!;
    const proxy = [`server: ${tsString(`${p.scheme}://${p.host}:${p.port}`)}`];
    if (p.user !== null)
      proxy.push(`username: ${tsString(p.user)}`, `password: ${tsVal(p.password ?? [""])}`);
    add(
      `${I}// Send the request through the proxy (-x)`,
      `${I}const request = await playwright.request.newContext({ proxy: { ${proxy.join(", ")} } });`
    );
  }
  // With a proxy, everything after the context is created goes in try, so a failed assertion still disposes it.
  const bodyStart = out.length;

  const options: string[] = [`${O}method: ${tsString(m.method)},`];

  // Query parameters: an object, or URLSearchParams when a name repeats.
  if (m.query.length) {
    const names = m.query.map(([n]) => n);
    if (new Set(names).size === names.length)
      options.push(
        `${O}params: {`,
        ...m.query.map(([n, v]) => `${O}  ${tsKey(n)}: ${tsVal(v)},`),
        `${O}},`
      );
    else
      options.push(
        `${O}params: new URLSearchParams([`,
        ...m.query.map(([n, v]) => `${O}  [${tsString(n)}, ${tsVal(v)}],`),
        `${O}]),`
      );
  }

  const headers = requestHeaders(m);
  const hasAuthHeader = headers.some(([n]) => n.toLowerCase() === "authorization");
  const headerLines = headers.map(([n, v]) => `${O}  ${tsKey(n)}: ${tsVal(v)},`);
  const a = m.auth;
  if (a && !hasAuthHeader) {
    if (a.type === "basic")
      headerLines.push(
        `${O}  Authorization: "Basic " + Buffer.from(${tsVal(mergeVal([...a.user, ":"]))} + ${tsVal(a.password)}).toString("base64"),`
      );
    else
      warnings.push(
        `--${a.type} authentication is not generated: Playwright's request context supports Basic authentication only. Add an Authorization header with a token obtained another way.`
      );
  }
  if (headerLines.length) options.push(`${O}headers: {`, ...headerLines, `${O}},`);

  // Body
  const b = m.body;
  if (m.multipart && m.parts.length) {
    const parts = m.parts.map((part) => {
      if (part.kind === "text") return `${O}  ${tsKey(part.name)}: ${tsVal(part.value)},`;
      return `${O}  ${tsKey(part.name)}: { name: ${tsString(baseName(part.path))}, mimeType: ${tsString(part.mime ?? "application/octet-stream")}, buffer: readFileSync(${tsString(part.path)}) },`;
    });
    if (m.parts.some((p) => p.kind === "text" && p.mime))
      warnings.push(
        "Playwright sends multipart text fields without a Content-Type; the ;type= of a -F text field is left out."
      );
    options.push(`${O}multipart: {`, ...parts, `${O}},`);
  } else if (b.kind === "files") {
    warnings.push(fileBodyWarning(m, "Playwright")!);
    const exprs = b.pieces.map((p) =>
      p.file
        ? `readFileSync(${tsString(p.text)}${b.pieces.length > 1 ? ', "utf8"' : ""})`
        : tsString(p.text)
    );
    options.push(`${O}data: ${exprs.join(" + ")},`);
  } else if (b.kind === "text") {
    const v = b.value;
    const asObject =
      !m.form &&
      v !== undefined &&
      v !== null &&
      typeof v === "object" &&
      numbersFitDouble(v) &&
      countValues(v, MAX_LITERAL_VALUES) <= MAX_LITERAL_VALUES;
    const holes = new Map(
      [...(b.holes ?? [])].map(([at, h]) => [
        at,
        h.encoding === "raw" ? `JSON.parse(${tsVal(h.value)})` : tsVal(h.value),
      ])
    );
    options.push(
      `${O}data: ${asObject ? literal(v, O, TS_SYNTAX, holes) : b.pieces ? tsPieces(b.pieces) : tsString(b.text)},`
    );
  }

  if (m.insecure) options.push(`${O}ignoreHTTPSErrors: true, // -k`);
  if (!m.followRedirects)
    options.push(`${O}maxRedirects: 0, // curl follows redirects only with -L`);
  else if (m.maxRedirects !== null && m.maxRedirects >= 0)
    options.push(`${O}maxRedirects: ${m.maxRedirects}, // --max-redirs`);
  if (m.maxMs) options.push(`${O}timeout: ${m.maxMs}, // --max-time`);
  if (m.connectMs)
    warnings.push(
      "--connect-timeout is not set: Playwright has one timeout for the whole request (taken from --max-time)."
    );

  if (opts.assertResponseTime) add(`${I}const start = Date.now();`);
  add(`${I}const response = await send(request, ${url}, {`, ...options, `${I}});`);
  if (opts.assertResponseTime) add(`${I}const elapsedMs = Date.now() - start;`);
  add("");

  if (opts.logging) {
    add(
      `${I}// Log the request and the response (secret header values are not printed)`,
      `${I}console.log(${tsString(loggedRequest(m))});`
    );
    for (const [name, value] of headers)
      add(`${I}console.log(${tsString(loggedHeader(name, value))});`);
    add(
      `${I}console.log("Status:", response.status());`,
      `${I}console.log("Response:", await response.text());`,
      ""
    );
  }
  if (opts.assertStatus)
    add(`${I}expect(response.status(), "Unexpected status code").toBe(${test.statusCode});`);
  if (opts.assertResponseTime)
    add(
      `${I}expect(elapsedMs, \`Response took \${elapsedMs} ms\`).toBeLessThan(${opts.maxResponseTimeMs});`
    );
  while (out[out.length - 1] === "") out.pop();
  if (proxied) {
    const body = out.splice(bodyStart).map((line) => (line ? `  ${line}` : line));
    add("", `${I}try {`, ...body, `${I}} finally {`, `${I}  await request.dispose();`, `${I}}`);
  }
  add("  });");
  return out;
}

const ENV_HELPER = [
  "/**",
  " * Reads a secret from an environment variable, or from a .env file in the folder the tests run from",
  " * (copy .env.example to .env and fill it in; keep .env out of version control).",
  " */",
  "function env(name: string): string {",
  "  const value = process.env[name] || dotEnv()[name];",
  "  if (!value) throw new Error(`Set the ${name} environment variable or add it to a .env file`);",
  "  // A line break at the end comes from the file or command that set it, and no header can carry one.",
  '  return value.replace(/[\\r\\n]+$/, "");',
  "}",
  "",
];

const XML_HELPER = [
  "/** A value inside an XML element or attribute, escaped. */",
  "function xmlText(value: string): string {",
  '  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");',
  "}",
  "",
];

const SETTING_HELPER = [
  "/** A setting that changes by environment: an environment variable or a line of .env, or else the default. */",
  "function setting(name: string, fallback: string): string {",
  "  return (process.env[name] || dotEnv()[name] || fallback).trim();",
  "}",
  "",
  "let dotEnvValues: Record<string, string> | undefined;",
  "",
  "/** The NAME=value lines of .env, read once; empty when there is no .env file. */",
  "function dotEnv(): Record<string, string> {",
  "  if (dotEnvValues) return dotEnvValues;",
  "  const values: Record<string, string> = {};",
  '  if (existsSync(".env")) {',
  '    for (const line of readFileSync(".env", "utf8").split(/\\r?\\n/)) {',
  '      const entry = line.trim().replace(/^export\\s+/, "");',
  '      const eq = entry.indexOf("=");',
  '      if (entry.startsWith("#") || eq < 1) continue;',
  "      const raw = entry.slice(eq + 1).trim();",
  "      // \"quoted\" or 'quoted' (an optional # comment after it), else up to a # comment",
  "      const quoted = /^([\"'])(.*?)\\1(?:\\s+#.*)?$/.exec(raw);",
  '      values[entry.slice(0, eq).trim()] = quoted ? quoted[2]! : raw.replace(/(^|\\s+)#.*$/, "");',
  "    }",
  "  }",
  "  return (dotEnvValues = values);",
  "}",
];

// Playwright's error for a request that gets no answer ends with a "Call log" of every header sent, and each
// step keeps that raw error. The test's own error is cut in send(); the step's, which the HTML report shows,
// can only be cut by a reporter (HIDE_SECRETS).
const SEND_HELPER = [
  "/**",
  " * Sends the request. When no answer comes (connection refused, unknown host, bad certificate, timeout), the",
  " * test fails with the reason only: Playwright's own error also lists the request's headers, secrets included.",
  " * Its HTML report shows that error too, unless hide-secrets.ts is the first reporter in playwright.config.ts:",
  " * copy that file as well when you copy this test into another project.",
  " */",
  "async function send(",
  "  request: APIRequestContext,",
  "  url: string,",
  '  options: Parameters<APIRequestContext["fetch"]>[1]',
  "): Promise<APIResponse> {",
  "  try {",
  "    return await request.fetch(url, options);",
  "  } catch (error) {",
  '    throw new Error(`Request failed: ${String(error).split("Call log:")[0]!.trim()}`);',
  "  }",
  "}",
];

const CONFIG = `import { defineConfig } from "@playwright/test";

export default defineConfig({
  // hide-secrets has to stay first: it cleans each error before the reporters after it read it. Add other
  // reporters (junit, json) to this list. --reporter on the command line replaces the whole list, and an HTML
  // report made that way shows the headers of a request that got no answer, secrets included.
  reporter: [["./hide-secrets.ts"], ["list"], ["html", { open: "never" }]],
});
`;

const HIDE_SECRETS = `import type { Reporter, TestCase, TestError, TestResult, TestStep } from "@playwright/test/reporter";

/**
 * Cuts Playwright's "Call log" out of every error before the other reporters read it. For a request that got no
 * answer, that log lists the headers it sent, tokens and cookies included.
 */
export default class HideSecrets implements Reporter {
  onStepEnd(_test: TestCase, _result: TestResult, step: TestStep) {
    if (step.error) cutCallLog(step.error);
  }

  onTestEnd(_test: TestCase, result: TestResult) {
    result.errors.forEach(cutCallLog);
  }

  printsToStdio() {
    return false;
  }
}

function cutCallLog(error: TestError) {
  error.message = error.message?.split("Call log:")[0];
  error.stack = error.stack?.split("Call log:")[0];
  error.value = error.value?.split("Call log:")[0];
  if (error.cause) cutCallLog(error.cause);
}
`;

export function emit(
  tests: readonly TestCase[],
  opts: TargetOptions
): ReturnType<TargetModule["emit"]> {
  const perTest: string[][] = [];
  const bodies = tests.map((t) => {
    const w: string[] = [];
    const lines = emitTest(t, opts, w);
    perTest.push(w);
    return lines.join("\n");
  });
  const warnings = modelWarnings(tests, (t) => perTest[tests.indexOf(t)]!);

  const suite = opts.className || "ApiTest";
  const fileBase = kebabCase(suite) || "api-test";
  const code = [
    'import { test, expect, type APIRequestContext, type APIResponse } from "@playwright/test";',
    'import { existsSync, readFileSync } from "node:fs";',
    "",
    ...(testSecrets(tests).length ? ENV_HELPER : []),
    ...(bodies.some((b) => b.includes("xmlText(")) ? XML_HELPER : []),
    ...SETTING_HELPER,
    "",
    `test.describe(${tsString(suite)}, () => {`,
    bodies.join("\n\n"),
    "});",
    "",
    ...SEND_HELPER,
    "",
  ].join("\n");

  const pkg = {
    name: fileBase,
    private: true,
    scripts: { test: "playwright test" },
    devDependencies: {
      "@playwright/test": PLAYWRIGHT_VERSION,
      "@types/node": TYPES_NODE_VERSION,
    },
  };
  const files: TargetFile[] = [
    {
      tab: "test",
      label: `${fileBase}.spec.ts`,
      name: `${fileBase}.spec.ts`,
      content: code,
      language: "typescript",
    },
    {
      tab: "build",
      label: "package.json",
      name: "package.json",
      content: `${JSON.stringify(pkg, null, 2)}\n`,
      language: "json",
      hint: "Download All saves the project as a .zip: run npm install in its folder, then npx playwright test. API tests start no browser, so no browser download is needed.",
    },
    {
      tab: "config",
      label: "playwright.config.ts",
      name: "playwright.config.ts",
      content: CONFIG,
      language: "typescript",
      hint: "Lists the reporters, with hide-secrets.ts first. Keep both files next to package.json.",
    },
    {
      tab: "reporter",
      label: "hide-secrets.ts",
      name: "hide-secrets.ts",
      content: HIDE_SECRETS,
      language: "typescript",
      hint: "Keeps tokens, cookies and passwords out of the reports when a request gets no answer. If you copy the test into a project of your own, copy this file too and list it first under reporter.",
    },
  ];
  const env = envFile(tests);
  if (env) files.push(env);
  return { files, warnings };
}

const target: TargetModule = { emit };
export default target;
