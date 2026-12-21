/**
 * Playwright API tests in TypeScript: one spec file with a test per request, using the `request` fixture (no
 * browser is started), and a package.json to install @playwright/test.
 */
import { toCamelCase } from "../java";
import { hasSecret, valText, type RequestModel, type Val } from "../model";
import {
  MAX_LITERAL_VALUES,
  baseName,
  countValues,
  envFile,
  fileBodyWarning,
  isSecretHeader,
  kebabCase,
  literal,
  modelWarnings,
  numbersFitDouble,
  pathParamPlaceholder,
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

const I = "    ";
const O = "      ";

const RESERVED = new Set([
  "request",
  "response",
  "start",
  "elapsedMs",
  "env",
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

function emitTest(
  test: TestCase,
  opts: TargetOptions,
  needs: { readFile: boolean },
  warnings: string[]
): string[] {
  const m: RequestModel = test.model;
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);
  const used = new Set<string>();
  const proxied = !!m.proxy;

  if (test.title) add(`  // ${oneLine(test.title)}`);
  add(`  test(${tsString(test.name)}, async ({ ${proxied ? "playwright" : "request"} }) => {`);

  // URL with path parameters as constants the user fills in.
  const params: string[] = [];
  const pieces = urlPieces(m).map((p) => {
    if ("text" in p) return p.text.replace(/[`\\$]/g, (c) => `\\${c}`);
    const local = localName(p.param, used);
    params.push(
      `${I}const ${local} = ${tsString(pathParamPlaceholder(p.param))}; // Replace with actual value`
    );
    return `\${${local}}`;
  });
  if (params.length) add(`${I}// TODO: Set actual path parameter values`, ...params, "");
  const url = params.length ? `\`${pieces.join("")}\`` : tsString(m.baseUrl + m.endpoint);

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
        `${O}  Authorization: "Basic " + Buffer.from(${tsString(`${a.user}:`)} + ${tsVal(a.password)}).toString("base64"),`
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
      needs.readFile = true;
      return `${O}  ${tsKey(part.name)}: { name: ${tsString(baseName(part.path))}, mimeType: ${tsString(part.mime ?? "application/octet-stream")}, buffer: readFileSync(${tsString(part.path)}) },`;
    });
    if (m.parts.some((p) => p.kind === "text" && p.mime))
      warnings.push(
        "Playwright sends multipart text fields without a Content-Type; the ;type= of a -F text field is left out."
      );
    options.push(`${O}multipart: {`, ...parts, `${O}},`);
  } else if (b.kind === "files") {
    warnings.push(fileBodyWarning(m, "Playwright")!);
    needs.readFile = true;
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
    options.push(`${O}data: ${asObject ? literal(v, O, TS_SYNTAX) : tsString(b.text)},`);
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
  add(`${I}const response = await request.fetch(${url}, {`, ...options, `${I}});`);
  if (opts.assertResponseTime) add(`${I}const elapsedMs = Date.now() - start;`);
  add("");

  if (opts.logging) {
    add(
      `${I}// Log the request and the response (secret header values are not printed)`,
      `${I}console.log(${tsString(`${m.method} ${m.baseUrl}${m.endpoint}`)});`
    );
    for (const [name, value] of headers)
      add(
        `${I}console.log(${tsString(`${name}: ${isSecretHeader(name) || hasSecret(value) ? "****" : valText(value)}`)});`
      );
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
  "  return value;",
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

export function emit(
  tests: readonly TestCase[],
  opts: TargetOptions
): ReturnType<TargetModule["emit"]> {
  const needs = { readFile: false };
  const perTest: string[][] = [];
  const bodies = tests.map((t) => {
    const w: string[] = [];
    const lines = emitTest(t, opts, needs, w);
    perTest.push(w);
    return lines.join("\n");
  });
  const warnings = modelWarnings(tests, (t) => perTest[tests.indexOf(t)]!);

  const suite = opts.className || "ApiTest";
  const fileBase = kebabCase(suite) || "api-test";
  const code = [
    'import { test, expect } from "@playwright/test";',
    ...(needs.readFile || testSecrets(tests).length
      ? [
          `import { ${testSecrets(tests).length ? "existsSync, " : ""}readFileSync } from "node:fs";`,
        ]
      : []),
    "",
    ...(testSecrets(tests).length ? [...ENV_HELPER, ""] : []),
    `test.describe(${tsString(suite)}, () => {`,
    bodies.join("\n\n"),
    "});",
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
      hint: "Save package.json and the spec file in one folder, run npm install, then npx playwright test. API tests start no browser, so no browser download is needed.",
    },
  ];
  const env = envFile(tests);
  if (env) files.push(env);
  return { files, warnings };
}

const target: TargetModule = { emit };
export default target;
