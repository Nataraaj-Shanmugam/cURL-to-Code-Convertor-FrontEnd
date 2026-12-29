/**
 * Playwright for Java API tests (TestNG or JUnit 5): one Playwright for the class, and a request context per
 * test, so each request keeps its own -k and proxy. No browser is started or downloaded.
 */
import { commentSafe, javaPieces, javaString, sanitizeJavaName } from "../java";
import {
  baseName,
  envFile,
  fileBodyWarning,
  loggedHeader,
  loggedRequest,
  mergeVal,
  modelWarnings,
  pathParamValue,
  requestHeaders,
  urlPieces,
} from "./common";
import type { TargetFile, TargetModule, TargetOptions, TestCase } from "./info";
import {
  concat,
  javaHelpers,
  javaParamLocal,
  type JavaPiece,
  queryExpr,
  javaAssertEquals,
  javaAssertTrue,
  javaLongString,
  javaPom,
  javaVal,
  testngFile,
} from "./javaProject";

const PLAYWRIGHT_VERSION = "1.66.0";

// URLEncoder.encode(String, Charset) needs Java 10, and the target may be Java 8.
const ENC_HELPER = [
  "    /** Encodes a query value the way a browser does (a space becomes %20). */",
  "    private static String enc(String value) {",
  "        try {",
  '            return URLEncoder.encode(value, "UTF-8").replace("+", "%20");',
  "        } catch (UnsupportedEncodingException e) {",
  "            throw new IllegalStateException(e);",
  "        }",
  "    }",
];

// Playwright's exception for a request that gets no answer ends with a "Call log" of every header sent.
const SEND_HELPER = [
  "    /**",
  "     * Sends the request. When no answer comes (connection refused, unknown host, bad certificate, timeout), the",
  "     * test fails with the reason only: Playwright's own error also lists the request's headers, secrets included.",
  "     */",
  "    private static APIResponse send(APIRequestContext request, String url, RequestOptions options) {",
  "        try {",
  "            return request.fetch(url, options);",
  "        } catch (PlaywrightException e) {",
  '            throw new AssertionError("Request failed: " + String.valueOf(e.getMessage()).split("Call log:")[0].trim());',
  "        }",
  "    }",
];

const I = "        ";
const J = "            ";
const CONT = "                    ";

interface Needs {
  imports: Set<string>;
  enc: boolean;
}

function emitTest(test: TestCase, opts: TargetOptions, needs: Needs, warnings: string[]): string[] {
  const imports = needs.imports;
  const m = test.model;
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);
  const imp = (...names: string[]) => names.forEach((n) => imports.add(n));
  const used = new Set(["request", "response", "start", "elapsedMs", "playwright", "url"]);

  if (test.title) add(`    // ${commentSafe(test.title)}`);
  add("    @Test", `    public void ${sanitizeJavaName(test.name)}() throws Exception {`);

  const pieces: JavaPiece[] = [];
  const params: string[] = [];
  let todos = false;
  for (const piece of urlPieces(m)) {
    if ("text" in piece) pieces.push({ text: piece.text });
    else {
      const local = javaParamLocal(piece.param, used);
      used.add(local);
      const { value, todo } = pathParamValue(m, piece.param);
      todos ||= todo;
      params.push(
        `${I}String ${local} = ${javaString(value)};${todo ? "  // Replace with actual value" : ""}`
      );
      pieces.push({ expr: local });
    }
  }
  // setQueryParam keeps one value per name, so a query whose names repeat goes into the URL instead.
  const names = m.query.map(([n]) => n);
  const inUrl = new Set(names).size !== names.length;
  if (inUrl) {
    const query = queryExpr(m.query);
    if (query.some((p) => "expr" in p)) needs.enc = true;
    pieces.push(...query);
  }
  if (todos) add(`${I}// TODO: Set actual path parameter values`);
  if (params.length) add(...params, "");
  const base = `setting(${javaString(m.baseSetting)}, ${javaString(m.baseUrl)})`;
  add(`${I}String url = ${concat([{ expr: base }, ...pieces])};`, "");

  // A request context of its own: -k and the proxy are context settings.
  const ctx: string[] = [];
  if (m.insecure) ctx.push(".setIgnoreHTTPSErrors(true)");
  if (m.proxy) {
    imp("com.microsoft.playwright.options.Proxy");
    const p = m.proxy;
    let proxy = `new Proxy(${javaString(`${p.scheme}://${p.host}:${p.port}`)})`;
    if (p.user !== null)
      proxy += `.setUsername(${javaString(p.user)}).setPassword(${javaVal(p.password ?? [""])})`;
    ctx.push(`.setProxy(${proxy})`);
  }
  if (ctx.length) {
    imp("com.microsoft.playwright.APIRequest");
    add(
      `${I}APIRequestContext request = playwright.request().newContext(new APIRequest.NewContextOptions()`,
      ...ctx.map((c, i) => `${CONT}${c}${i === ctx.length - 1 ? ");" : ""}`)
    );
  } else add(`${I}APIRequestContext request = playwright.request().newContext();`);
  add(`${I}try {`);

  const options: string[] = [`.setMethod(${javaString(m.method)})`];
  /** Comment for each option that has one, by index: it goes after the option's closing parentheses. */
  const comments = new Map<number, string>();
  const withComment = (option: string, comment: string) => {
    comments.set(options.length, comment);
    options.push(option);
  };
  if (!inUrl)
    for (const [name, value] of m.query)
      options.push(`.setQueryParam(${javaString(name)}, ${javaVal(value)})`);

  const headers = requestHeaders(m);
  for (const [name, value] of headers)
    options.push(`.setHeader(${javaString(name)}, ${javaVal(value)})`);
  const a = m.auth;
  if (a && !headers.some(([n]) => n.toLowerCase() === "authorization")) {
    if (a.type === "basic") {
      imp("java.util.Base64", "java.nio.charset.StandardCharsets");
      options.push(
        `.setHeader("Authorization", "Basic " + Base64.getEncoder().encodeToString((${javaVal(mergeVal([...a.user, ":"]))} + ${javaVal(a.password)}).getBytes(StandardCharsets.UTF_8)))`
      );
    } else
      warnings.push(
        `--${a.type} authentication is not generated: Playwright's request context supports Basic authentication only. Add an Authorization header with a token obtained another way.`
      );
  }

  const b = m.body;
  if (m.multipart && m.parts.length) {
    imp("com.microsoft.playwright.options.FormData");
    let form = "FormData.create()";
    for (const part of m.parts) {
      if (part.kind === "text")
        form += `\n${CONT}        .set(${javaString(part.name)}, ${javaVal(part.value)})`;
      else {
        imp(
          "com.microsoft.playwright.options.FilePayload",
          "java.nio.file.Files",
          "java.nio.file.Paths"
        );
        form += `\n${CONT}        .set(${javaString(part.name)}, new FilePayload(${javaString(baseName(part.path))}, ${javaString(part.mime ?? "application/octet-stream")}, Files.readAllBytes(Paths.get(${javaString(part.path)}))))`;
      }
    }
    if (m.parts.some((p) => p.kind === "text" && p.mime))
      warnings.push(
        "Playwright sends multipart text fields without a Content-Type; the ;type= of a -F text field is left out."
      );
    options.push(`.setMultipart(${form})`);
  } else if (b.kind === "files") {
    warnings.push(fileBodyWarning(m, "Playwright")!);
    imp("java.nio.file.Files", "java.nio.file.Paths");
    if (b.pieces.length === 1)
      options.push(`.setData(Files.readAllBytes(Paths.get(${javaString(b.pieces[0]!.text)})))`);
    else {
      imp("java.nio.charset.StandardCharsets");
      options.push(
        `.setData(${b.pieces
          .map((p) =>
            p.file
              ? `new String(Files.readAllBytes(Paths.get(${javaString(p.text)})), StandardCharsets.UTF_8)`
              : javaString(p.text)
          )
          .join(`\n${CONT}        + `)})`
      );
    }
  } else if (b.kind === "text")
    options.push(
      `.setData(${b.pieces ? javaPieces(b.pieces, (t) => javaLongString(t, CONT), javaVal) : javaLongString(b.text, CONT)})`
    );

  if (!m.followRedirects) withComment(".setMaxRedirects(0)", "curl follows redirects only with -L");
  else if (m.maxRedirects !== null && m.maxRedirects >= 0)
    withComment(`.setMaxRedirects(${m.maxRedirects})`, "--max-redirs");
  if (m.maxMs) withComment(`.setTimeout(${m.maxMs})`, "--max-time");
  if (m.connectMs)
    warnings.push(
      "--connect-timeout is not set: Playwright has one timeout for the whole request (taken from --max-time)."
    );

  if (opts.assertResponseTime) add(`${J}long start = System.nanoTime();`);
  // The closing parentheses go on the last option, before its comment.
  const last = options.length - 1;
  const optionLines = options.map((o, i) => {
    const comment = comments.get(i);
    return `${CONT}${o}${i === last ? ");" : ""}${comment ? `  // ${comment}` : ""}`;
  });
  add(`${J}APIResponse response = send(request, url, RequestOptions.create()`, ...optionLines);
  if (opts.assertResponseTime) add(`${J}long elapsedMs = (System.nanoTime() - start) / 1_000_000;`);
  add("");

  if (opts.logging) {
    add(
      `${J}// Log the request and the response (secret header values are not printed)`,
      `${J}System.out.println(${javaString(loggedRequest(m))});`
    );
    for (const [name, value] of headers)
      add(`${J}System.out.println(${javaString(loggedHeader(name, value))});`);
    add(
      `${J}System.out.println("Status: " + response.status());`,
      `${J}System.out.println("Response: " + response.text());`,
      ""
    );
  }
  if (opts.assertStatus)
    add(
      `${J}${javaAssertEquals(opts.framework, "response.status()", String(test.statusCode), "Unexpected status code")}`
    );
  if (opts.assertResponseTime)
    add(
      `${J}${javaAssertTrue(opts.framework, `elapsedMs < ${opts.maxResponseTimeMs}`, `"Response took " + elapsedMs + " ms, more than ${opts.maxResponseTimeMs} ms"`)}`
    );
  while (out[out.length - 1] === "") out.pop();
  add(`${I}} finally {`, `${J}request.dispose();`, `${I}}`, "    }");
  return out;
}

export function emit(
  tests: readonly TestCase[],
  opts: TargetOptions
): ReturnType<TargetModule["emit"]> {
  const className = sanitizeJavaName(opts.className || "ApiTest", false);
  const testng = opts.framework === "testng";
  const needs: Needs = {
    enc: false,
    imports: new Set([
      "com.microsoft.playwright.APIRequestContext",
      "com.microsoft.playwright.APIResponse",
      "com.microsoft.playwright.Playwright",
      "com.microsoft.playwright.PlaywrightException",
      "com.microsoft.playwright.options.RequestOptions",
      "java.util.Collections",
    ]),
  };
  const perTest: string[][] = [];
  const methods = tests.map((t) => {
    const w: string[] = [];
    const lines = emitTest(t, opts, needs, w);
    perTest.push(w);
    return lines.join("\n");
  });
  const warnings = modelWarnings(tests, (t) => perTest[tests.indexOf(t)]!);
  const body = methods.join("\n\n");
  if (needs.enc)
    needs.imports.add("java.io.UnsupportedEncodingException").add("java.net.URLEncoder");
  const imports = needs.imports;
  const frameworkImports = testng
    ? [
        "org.testng.annotations.AfterClass",
        "org.testng.annotations.BeforeClass",
        "org.testng.annotations.Test",
      ]
    : [
        "org.junit.jupiter.api.AfterAll",
        "org.junit.jupiter.api.BeforeAll",
        "org.junit.jupiter.api.Test",
      ];
  const assertImport = testng ? "org.testng.Assert" : "org.junit.jupiter.api.Assertions";
  if (body.includes(`${assertImport.split(".").pop()!}.`)) frameworkImports.unshift(assertImport);

  const before = testng ? "@BeforeClass" : "@BeforeAll";
  const after = testng ? "@AfterClass" : "@AfterAll";
  const mod = testng ? "public void" : "static void";
  const code = [
    ...[...imports].sort().map((i) => `import ${i};`),
    "",
    ...frameworkImports.sort().map((i) => `import ${i};`),
    "",
    `public class ${className} {`,
    "",
    "    private static Playwright playwright;",
    "",
    `    ${before}`,
    `    ${mod} setUp() {`,
    "        // API tests need no browser, so Playwright does not download one.",
    "        playwright = Playwright.create(new Playwright.CreateOptions()",
    '                .setEnv(Collections.singletonMap("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD", "1")));',
    "    }",
    "",
    `    ${after}`,
    `    ${mod} tearDown() {`,
    "        if (playwright != null) {",
    "            playwright.close();",
    "        }",
    "    }",
    "",
    body,
    "",
    ...SEND_HELPER,
    ...(needs.enc ? ["", ...ENC_HELPER] : []),
    ...javaHelpers(body),
    "}",
    "",
  ].join("\n");

  const files: TargetFile[] = [
    {
      tab: "test",
      label: `${className}.java`,
      name: `${className}.java`,
      content: code,
      language: "java",
    },
    javaPom(
      opts,
      opts.javaVersion,
      [
        {
          groupId: "com.microsoft.playwright",
          artifactId: "playwright",
          version: PLAYWRIGHT_VERSION,
          comment: "Playwright for Java",
        },
      ],
      "API tests generated by Curl Craft Assured (Playwright for Java)"
    ),
  ];
  if (testng) files.push(testngFile(className));
  const env = envFile(tests);
  if (env) files.push(env);
  return { files, warnings };
}

const target: TargetModule = { emit };
export default target;
