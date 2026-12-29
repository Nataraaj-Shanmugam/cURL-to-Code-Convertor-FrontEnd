/**
 * Java tests that use only the JDK's java.net.http.HttpClient (Java 11+), with TestNG or JUnit 5. Every test
 * builds its own client, so each request keeps its own redirects, timeouts, proxy and -k.
 */
import { commentSafe, javaPieces, javaString, sanitizeJavaName } from "../java";
import { hasSecret } from "../model";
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
  queryExpr,
  javaHelpers,
  javaParamLocal,
  atLeastJava,
  javaAssertEquals,
  javaAssertTrue,
  javaLongString,
  javaPom,
  javaVal,
  testngFile,
} from "./javaProject";

/** Headers the JDK client refuses to set (it sets them itself). */
const RESTRICTED = new Set(["connection", "content-length", "expect", "host", "upgrade"]);

const I = "        ";
const CONT = "                ";

interface Needs {
  imports: Set<string>;
  multipart: boolean;
  insecure: boolean;
  proxyAuth: boolean;
  enc: boolean;
  headerValue: boolean;
  /** The redirect limit of each test that follows redirects (-L): --max-redirs, or curl's default. */
  redirectLimits: number[];
}

/** curl's own limit when -L is given without --max-redirs; the JDK's default is 5. */
const CURL_MAX_REDIRS = 50;
const JDK_MAX_REDIRS = 5;

/**
 * The address as java.net.URI takes it: it refuses characters that curl sends as they are (a|b), and its error
 * shows the whole address.
 */
function uriText(text: string, withHost: boolean): string {
  const host = withHost ? (/^[a-z][\w+.-]*:\/\/[^/]*/i.exec(text)?.[0] ?? "") : "";
  const path = text
    .slice(host.length)
    .replace(/%(?![0-9a-f]{2})/gi, "%25")
    .replace(
      /[^!-~\u0080-\uFFFF]|["<>[\\\]^`{|}]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`
    );
  return host + path;
}

function emitTest(test: TestCase, opts: TargetOptions, needs: Needs, warnings: string[]): string[] {
  const m = test.model;
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);
  const imp = (...names: string[]) => names.forEach((n) => needs.imports.add(n));
  const used = new Set([
    "client",
    "request",
    "response",
    "url",
    "requestBody",
    "multipart",
    "boundary",
    "start",
    "elapsedMs",
  ]);

  if (test.title) add(`    // ${commentSafe(test.title)}`);
  add("    @Test", `    public void ${sanitizeJavaName(test.name)}() throws Exception {`);

  // URL: path parameters as variables the user fills in, the query encoded.
  const pieces: Array<{ text: string } | { expr: string }> = [];
  const params: string[] = [];
  let todos = false;
  for (const piece of urlPieces(m)) {
    if ("text" in piece) pieces.push({ text: uriText(piece.text, false) });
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
  if (todos) add(`${I}// TODO: Set actual path parameter values`);
  if (params.length) add(...params, "");
  const query = queryExpr(m.query);
  if (query.some((p) => "expr" in p)) needs.enc = true;
  const base = `setting(${javaString(m.baseSetting)}, ${javaString(uriText(m.baseUrl, true))})`;
  add(`${I}String url = ${concat([{ expr: base }, ...pieces, ...query])};`, "");

  // Body
  let publisher = "HttpRequest.BodyPublishers.noBody()";
  let multipartType = false;
  const b = m.body;
  if (m.multipart && m.parts.length) {
    needs.multipart = true;
    multipartType = true;
    imp("java.io.ByteArrayOutputStream", "java.nio.charset.StandardCharsets", "java.util.UUID");
    add(
      `${I}// Multipart form data (-F)`,
      `${I}String boundary = "CurlCraftBoundary" + UUID.randomUUID();`,
      `${I}ByteArrayOutputStream multipart = new ByteArrayOutputStream();`
    );
    for (const part of m.parts) {
      if (part.kind === "text")
        add(
          `${I}addPart(multipart, boundary, ${javaString(part.name)}, null, ${part.mime ? javaString(part.mime) : "null"}, (${javaVal(part.value)}).getBytes(StandardCharsets.UTF_8));`
        );
      else {
        imp("java.nio.file.Files", "java.nio.file.Path");
        add(
          `${I}addPart(multipart, boundary, ${javaString(part.name)}, ${javaString(baseName(part.path))}, ${javaString(part.mime ?? "application/octet-stream")},`,
          `${CONT}Files.readAllBytes(Path.of(${javaString(part.path)})));`
        );
      }
    }
    add(
      `${I}multipart.write(("--" + boundary + "--\\r\\n").getBytes(StandardCharsets.UTF_8));`,
      ""
    );
    publisher = "HttpRequest.BodyPublishers.ofByteArray(multipart.toByteArray())";
  } else if (b.kind === "files") {
    warnings.push(fileBodyWarning(m, "HttpClient")!);
    imp("java.nio.file.Path");
    if (b.pieces.length === 1) {
      add(
        `${I}// Request body read from the file given to curl (-d @file), relative to the working directory`
      );
      publisher = `HttpRequest.BodyPublishers.ofFile(Path.of(${javaString(b.pieces[0]!.text)}))`;
    } else {
      imp("java.nio.file.Files");
      const exprs = b.pieces.map((p) =>
        p.file ? `Files.readString(Path.of(${javaString(p.text)}))` : javaString(p.text)
      );
      add(
        `${I}// Request body made of text and file contents (-d @file): files are read at run time`,
        `${I}String requestBody = ${exprs.join(`\n${CONT}+ `)};`,
        ""
      );
      publisher = "HttpRequest.BodyPublishers.ofString(requestBody)";
    }
  } else if (b.kind === "text") {
    add(
      `${I}// Request body`,
      `${I}String requestBody = ${b.pieces ? javaPieces(b.pieces, (t) => javaLongString(t, I), javaVal) : javaLongString(b.text, I)};`,
      ""
    );
    publisher = "HttpRequest.BodyPublishers.ofString(requestBody)";
  }

  // Client
  const client: string[] = [];
  client.push(
    m.followRedirects
      ? ".followRedirects(HttpClient.Redirect.NORMAL)"
      : ".followRedirects(HttpClient.Redirect.NEVER)  // curl follows redirects only with -L"
  );
  if (m.followRedirects)
    needs.redirectLimits.push(
      m.maxRedirects !== null && m.maxRedirects >= 0 ? m.maxRedirects : CURL_MAX_REDIRS
    );
  if (m.connectMs) {
    imp("java.time.Duration");
    client.push(`.connectTimeout(Duration.ofMillis(${m.connectMs}))`);
  }
  if (m.proxy) {
    imp("java.net.InetSocketAddress", "java.net.ProxySelector");
    client.push(
      `.proxy(ProxySelector.of(new InetSocketAddress(${javaString(m.proxy.host)}, ${m.proxy.port})))`
    );
    if (m.proxy.scheme !== "http")
      warnings.push(
        `The proxy '${m.proxy.scheme}://${m.proxy.host}' is used as an HTTP proxy: the JDK client has no ${m.proxy.scheme} proxy support.`
      );
    if (m.proxy.user !== null) {
      needs.proxyAuth = true;
      imp("java.net.Authenticator", "java.net.PasswordAuthentication");
      client.push(
        `.authenticator(proxyAuthenticator(${javaString(m.proxy.user)}, ${javaVal(m.proxy.password ?? [""])}))`
      );
      warnings.push(
        "The JDK turns off Basic authentication to a proxy for HTTPS requests by default. Run the test with -Djdk.http.auth.tunneling.disabledSchemes= to allow it."
      );
    }
  }
  if (m.insecure) {
    needs.insecure = true;
    imp(
      "javax.net.ssl.SSLContext",
      "javax.net.ssl.TrustManager",
      "javax.net.ssl.X509TrustManager",
      "java.security.SecureRandom",
      "java.security.cert.X509Certificate"
    );
    client.push(".sslContext(insecureSslContext())  // -k: any certificate is accepted");
  }
  add(
    `${I}HttpClient client = HttpClient.newBuilder()`,
    ...client.map((c) => `${CONT}${c}`),
    `${CONT}.build();`,
    ""
  );

  // Request
  const req: string[] = [];
  if (m.maxMs) {
    imp("java.time.Duration");
    req.push(`.timeout(Duration.ofMillis(${m.maxMs}))`);
  }
  const headers = requestHeaders(m);
  const hasAuthHeader = headers.some(([n]) => n.toLowerCase() === "authorization");
  for (const [name, value] of headers) {
    if (RESTRICTED.has(name.toLowerCase())) {
      warnings.push(
        `The '${name}' header is not sent: the JDK HttpClient sets it itself and refuses it.`
      );
      continue;
    }
    if (multipartType && name.toLowerCase() === "content-type") continue;
    // The JDK's error for a value it refuses shows the value, so a secret is checked first.
    if (hasSecret(value)) needs.headerValue = true;
    req.push(
      `.header(${javaString(name)}, ${hasSecret(value) ? `headerValue(${javaVal(value)})` : javaVal(value)})`
    );
  }
  if (multipartType)
    req.unshift('.header("Content-Type", "multipart/form-data; boundary=" + boundary)');
  const a = m.auth;
  if (a && !hasAuthHeader) {
    if (a.type === "basic") {
      imp("java.util.Base64", "java.nio.charset.StandardCharsets");
      req.push(
        `.header("Authorization", "Basic " + Base64.getEncoder().encodeToString((${javaVal(mergeVal([...a.user, ":"]))} + ${javaVal(a.password)}).getBytes(StandardCharsets.UTF_8)))`
      );
    } else {
      warnings.push(
        `${a.type === "negotiate" ? "--negotiate" : `--${a.type}`} authentication is not generated: the JDK HttpClient has no built-in ${a.type} support. Add an Authorization header with a token obtained another way.`
      );
    }
  }
  req.push(`.method(${javaString(m.method)}, ${publisher})`);
  add(
    `${I}HttpRequest request = HttpRequest.newBuilder(URI.create(url))`,
    ...req.map((r) => `${CONT}${r}`),
    `${CONT}.build();`,
    ""
  );

  // Send, log, assert
  if (opts.assertResponseTime) add(`${I}long start = System.nanoTime();`);
  add(
    `${I}HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());`
  );
  if (opts.assertResponseTime) add(`${I}long elapsedMs = (System.nanoTime() - start) / 1_000_000;`);
  add("");
  if (opts.logging) {
    const shown = headers.filter(([n]) => !RESTRICTED.has(n.toLowerCase()));
    add(`${I}// Log the request and the response (secret header values are not printed)`);
    add(`${I}System.out.println(${javaString(loggedRequest(m))});`);
    for (const [name, value] of shown)
      add(`${I}System.out.println(${javaString(loggedHeader(name, value))});`);
    add(
      `${I}System.out.println("Status: " + response.statusCode());`,
      `${I}System.out.println("Response: " + response.body());`,
      ""
    );
  }
  if (opts.assertStatus)
    add(
      `${I}${javaAssertEquals(opts.framework, "response.statusCode()", String(test.statusCode), "Unexpected status code")}`
    );
  if (opts.assertResponseTime)
    add(
      `${I}${javaAssertTrue(opts.framework, `elapsedMs < ${opts.maxResponseTimeMs}`, `"Response took " + elapsedMs + " ms, more than ${opts.maxResponseTimeMs} ms"`)}`
    );
  while (out[out.length - 1] === "") out.pop();
  add("    }");
  return out;
}

const MULTIPART_HELPER = [
  "    /** Writes one part of a multipart/form-data body. */",
  "    private static void addPart(ByteArrayOutputStream out, String boundary, String name, String fileName,",
  "            String contentType, byte[] content) throws IOException {",
  '        StringBuilder head = new StringBuilder("--").append(boundary).append("\\r\\n")',
  '                .append("Content-Disposition: form-data; name=\\"").append(name).append(\'"\');',
  "        if (fileName != null) {",
  '            head.append("; filename=\\"").append(fileName).append(\'"\');',
  "        }",
  '        head.append("\\r\\n");',
  "        if (contentType != null) {",
  '            head.append("Content-Type: ").append(contentType).append("\\r\\n");',
  "        }",
  '        head.append("\\r\\n");',
  "        out.write(head.toString().getBytes(StandardCharsets.UTF_8));",
  "        out.write(content);",
  '        out.write("\\r\\n".getBytes(StandardCharsets.UTF_8));',
  "    }",
];

const INSECURE_HELPER = [
  "    /** curl -k: trusts every certificate. Use it against test environments only. */",
  "    private static SSLContext insecureSslContext() throws Exception {",
  "        TrustManager[] trustAll = {new X509TrustManager() {",
  "            @Override",
  "            public void checkClientTrusted(X509Certificate[] chain, String authType) {",
  "            }",
  "",
  "            @Override",
  "            public void checkServerTrusted(X509Certificate[] chain, String authType) {",
  "            }",
  "",
  "            @Override",
  "            public X509Certificate[] getAcceptedIssuers() {",
  "                return new X509Certificate[0];",
  "            }",
  "        }};",
  '        SSLContext context = SSLContext.getInstance("TLS");',
  "        context.init(null, trustAll, new SecureRandom());",
  "        return context;",
  "    }",
];

const PROXY_AUTH_HELPER = [
  "    /** Answers the proxy's authentication challenge (-x user:password@host). */",
  "    private static Authenticator proxyAuthenticator(String user, String password) {",
  "        return new Authenticator() {",
  "            @Override",
  "            protected PasswordAuthentication getPasswordAuthentication() {",
  "                return getRequestorType() == RequestorType.PROXY",
  "                        ? new PasswordAuthentication(user, password.toCharArray())",
  "                        : null;",
  "            }",
  "        };",
  "    }",
];

const ENC_HELPER = [
  "    /** Encodes a query value the way a browser does (a space becomes %20). */",
  "    private static String enc(String value) {",
  '        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");',
  "    }",
];

const HEADER_VALUE_HELPER = [
  "    /** Refuses a value that a header can't carry without showing it: the JDK's own error prints the secret. */",
  "    private static String headerValue(String value) {",
  '        if (!value.matches("[\\\\t\\\\x20-\\\\x7E\\\\x80-\\\\xFF]*")) {',
  "            throw new IllegalArgumentException(",
  '                    "A secret has a line break or a character that a header can\'t carry. Check the environment variables.");',
  "        }",
  "        return value;",
  "    }",
];

export function emit(
  tests: readonly TestCase[],
  opts: TargetOptions
): ReturnType<TargetModule["emit"]> {
  const warnings: string[] = [];
  const className = sanitizeJavaName(opts.className || "ApiTest", false);
  const needs: Needs = {
    imports: new Set([
      "java.net.URI",
      "java.net.http.HttpClient",
      "java.net.http.HttpRequest",
      "java.net.http.HttpResponse",
    ]),
    multipart: false,
    insecure: false,
    proxyAuth: false,
    enc: false,
    headerValue: false,
    redirectLimits: [],
  };
  const testWarnings: string[][] = [];
  const methods = tests.map((t) => {
    const w: string[] = [];
    const lines = emitTest(t, opts, needs, w);
    testWarnings.push(w);
    return lines.join("\n");
  });
  warnings.push(...modelWarnings(tests, (t) => testWarnings[tests.indexOf(t)]!));
  const javaVersion = atLeastJava(opts.javaVersion, 11, "java.net.http.HttpClient", warnings);

  if (needs.multipart) needs.imports.add("java.io.IOException");
  if (needs.enc) needs.imports.add("java.net.URLEncoder").add("java.nio.charset.StandardCharsets");
  const testImports =
    opts.framework === "testng"
      ? ["org.testng.Assert", "org.testng.annotations.Test"]
      : ["org.junit.jupiter.api.Assertions", "org.junit.jupiter.api.Test"];
  const body = methods.join("\n\n");
  const usedTestImports = testImports.filter(
    (i) => i.endsWith(".Test") || body.includes(`${i.split(".").pop()!}.`)
  );

  const statics: string[] = [];
  if (tests.some((t) => t.model.insecure))
    statics.push(
      "        // -k: also skip the host name check (the JDK reads this once, before the first client is built)",
      '        System.setProperty("jdk.internal.httpclient.disableHostnameVerification", "true");'
    );
  // The JDK has one redirect limit for the whole JVM, read when the first client is built.
  const limits = [...new Set(needs.redirectLimits)];
  const retryLimit = limits.length ? Math.max(...limits) : JDK_MAX_REDIRS;
  if (retryLimit !== JDK_MAX_REDIRS)
    statics.push(
      `        // Follow at most ${retryLimit} redirects (--max-redirs, or curl's default of ${CURL_MAX_REDIRS} with -L)`,
      `        System.setProperty("jdk.httpclient.redirects.retrylimit", "${retryLimit}");`
    );
  if (limits.length > 1)
    warnings.push(
      `The tests follow different numbers of redirects (${limits.sort((a, b) => a - b).join(", ")}). Java's HttpClient has one limit for the whole JVM, so every test follows up to ${retryLimit}.`
    );

  const helpers: string[][] = [];
  if (needs.headerValue) helpers.push(HEADER_VALUE_HELPER);
  if (needs.enc) helpers.push(ENC_HELPER);
  if (needs.multipart) helpers.push(MULTIPART_HELPER);
  if (needs.proxyAuth) helpers.push(PROXY_AUTH_HELPER);
  if (needs.insecure) helpers.push(INSECURE_HELPER);

  const code = [
    ...[...needs.imports].sort().map((i) => `import ${i};`),
    "",
    ...usedTestImports.map((i) => `import ${i};`),
    "",
    `public class ${className} {`,
    "",
    ...(statics.length ? ["    static {", ...statics, "    }", ""] : []),
    body,
    ...javaHelpers(body),
    ...helpers.flatMap((h) => ["", ...h]),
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
      javaVersion,
      [],
      "API tests generated by Curl Craft Assured (java.net.http.HttpClient)"
    ),
  ];
  if (opts.framework === "testng") files.push(testngFile(className));
  const env = envFile(tests);
  if (env) files.push(env);
  return { files, warnings };
}

const target: TargetModule = { emit };
export default target;
