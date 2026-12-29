/**
 * Java REST Assured tests (TestNG or JUnit 5), as a whole test class or one test method, in the
 * RequestSpecification style of 3.0 or the given/when/then style. The spec style follows the 3.0 back end's
 * generator line for line, with these fixes: no "_Test" suffix on the class, imports only for what is used,
 * redirects only with -L (curl's default), the -x proxy, base URI,
 * -k and timeouts in the method-only snippet, and (optionally) secrets read from environment variables.
 */
import type { DataFormat } from "@/types/curl";
import {
  commentSafe,
  envVarLocal,
  javaHelpers,
  javaPieces,
  javaEscape,
  javaString,
  sanitizeJavaName,
} from "../java";
import {
  holdsSecret,
  isSecretCookie,
  isSecretName,
  redactHeaderValue,
  redactUrlString,
} from "@/lib/utils/redaction";
import {
  hasSecret,
  valText,
  type Body,
  type RequestModel,
  type SecretPart,
  type Val,
} from "../model";
import { formatPojoOutput, generatePojo, PojoError, type PojoClassSchema } from "../pojo";
import {
  BodyObject,
  fromJs,
  intValue,
  isNumber,
  isObject,
  parseJsonExact,
  pyFloatRepr,
  pyNumberStr,
  pyStr,
  type BodyValue,
  type ExactNumber,
} from "../values";
import { pointerKey } from "../bodyText";
import { pathParamValue } from "../targets/common";
import { javaLongString } from "../targets/javaProject";
import { parseXml, usesNamespaces, xmlToValue } from "../xml";

/** A Java string constant holds at most 65535 bytes; 10,000 characters stay below that. */
const LITERAL_CHUNK = 10_000;
/** Above this many builder calls the test method would pass the JVM's 64 KB bytecode limit. */
const MAX_BUILDER_NODES = 1_500;
const STANDARD_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);

export interface RestAssuredOptions {
  option: "full" | "method";
  /** Test class name. */
  className: string;
  methodName: string;
  assertStatus: boolean;
  statusCode: string | number;
  logging: boolean;
  needPojo: boolean;
  pojoClassName?: string;
  /** "spec": RequestSpecification request = ...; "fluent": given().when().then(). */
  style: "spec" | "fluent";
  framework: "testng" | "junit5";
  testGroups: string[];
  priority?: number;
  description?: string;
  assertResponseTime: boolean;
  maxResponseTimeMs?: number;
  dataFormat: DataFormat;
  /** Java 8 POJOs use javax.xml.bind. */
  javaMajor: number;
  /** The raw body, for the POJO (an XML body is parsed again for its root element). */
  rawBody: unknown;
  /**
   * Read secrets through the class's env() helper (environment, then .env). A full class adds the helper
   * itself; a batch passes true and adds it to the class it assembles. A method snippet on its own reads the
   * environment directly, since it goes into a class the user already has.
   */
  envHelper?: boolean;
}

export interface RestAssuredResult {
  code: string;
  /** The import lines the code needs (without the trailing semicolon), sorted. */
  imports: string[];
  /** The test method (and, for a full class, the setup) without imports or the class line. */
  body: string;
  pojoClasses: Record<string, string>;
  pojoCode: string;
  warnings: string[];
}

class XmlNamespaceError extends PojoError {}

const POJO_WARNINGS = {
  file: "POJO classes were not generated: the request body is read from a file (-d @file), whose content is not known here.",
  namespace:
    "POJO classes were not generated: the XML body uses namespaces or prefixes (for example a SOAP envelope), which a JAXB POJO cannot reproduce faithfully. The original XML is sent as a string instead.",
  notObject:
    "POJO classes were not generated: the request body is not a JSON or XML object. The body is sent as a string instead.",
  noBody: "POJO classes were not generated: the request has no body.",
};

function countNodes(data: BodyValue, limit: number): number {
  let count = 0;
  const stack: BodyValue[] = [data];
  while (stack.length && count <= limit) {
    const item = stack.pop()!;
    count++;
    if (item instanceof BodyObject) stack.push(...item.entries.values());
    else if (Array.isArray(item)) stack.push(...item);
  }
  return count;
}

const INT_MIN = -(2n ** 31n);
const INT_MAX = 2n ** 31n;
const LONG_MIN = -(2n ** 63n);
const LONG_MAX = 2n ** 63n;

/** A Java expression for `value` that fits a builder parameter of `type`. */
export function javaValue(value: BodyValue, type: string): string {
  if (value === null) return "null";
  const num = isNumber(value) ? (value as ExactNumber) : null;
  switch (type) {
    case "String":
      return javaString(typeof value === "boolean" ? String(value) : pyStr(value));
    case "BigInteger":
      return num?.kind === "int"
        ? `new java.math.BigInteger("${intValue(num).toString()}")`
        : "null";
    case "BigDecimal":
      return num ? `new java.math.BigDecimal("${pyNumberStr(num)}")` : "null";
    case "Integer":
    case "Long":
      return num?.kind === "int"
        ? `${intValue(num).toString()}${type === "Long" ? "L" : ""}`
        : "null";
    case "Double":
      return num && num.kind !== "decimal"
        ? pyFloatRepr(Number(num.text.replace(/_/g, "")))
        : "null";
    case "Boolean":
      return typeof value === "boolean" ? String(value) : "null";
  }
  if (typeof value === "boolean") return String(value);
  if (num) {
    if (num.kind === "int") {
      const v = intValue(num);
      if (v < LONG_MIN || v >= LONG_MAX) return `new java.math.BigInteger("${v.toString()}")`;
      return v >= INT_MIN && v < INT_MAX ? v.toString() : `${v.toString()}L`;
    }
    return num.kind === "decimal"
      ? `new java.math.BigDecimal("${pyNumberStr(num)}")`
      : pyNumberStr(num);
  }
  if (typeof value === "string") return javaString(value);
  if (Array.isArray(value))
    return `Arrays.asList(${value.map((v) => javaValue(v, "Object")).join(", ")})`;
  return "null";
}

/** Imports added when the code uses the symbol. Markers are checked with string literals and comments removed. */
const USAGE_IMPORTS: Array<[RegExp, string]> = [
  [/\bRestAssured\./, "import io.restassured.RestAssured"],
  [/\bResponse response\b/, "import io.restassured.response.Response"],
  [/\bMultiPartSpecBuilder\b/, "import io.restassured.builder.MultiPartSpecBuilder"],
  [/\bRequestSpecification\b/, "import io.restassured.specification.RequestSpecification"],
  [/\bContentType\./, "import io.restassured.http.ContentType"],
  [/\bXmlPath\b/, "import io.restassured.path.xml.XmlPath"],
  [/new HashMap<>/, "import java.util.HashMap"],
  [/\bMap</, "import java.util.Map"],
  [/new File\(/, "import java.io.File"],
  [/\bArrays\.asList\(/, "import java.util.Arrays"],
  [/\bHttpClientConfig\./, "import io.restassured.config.HttpClientConfig"],
  [/\bRestAssuredConfig\./, "import io.restassured.config.RestAssuredConfig"],
  [/\bSSLConfig\./, "import io.restassured.config.SSLConfig"],
  [/\bLogConfig\./, "import io.restassured.config.LogConfig"],
  [/\bEncoderConfig\./, "import io.restassured.config.EncoderConfig"],
  [/\bProxySpecification\./, "import io.restassured.specification.ProxySpecification"],
  [/new ObjectMapper\(\)/, "import com.fasterxml.jackson.databind.ObjectMapper"],
  [/\bObjects\.requireNonNull\(/, "import java.util.Objects"],
  [/(?<![.\w])given\(\)/, "import static io.restassured.RestAssured.given"],
  [/\blessThan\(/, "import static org.hamcrest.Matchers.lessThan"],
  [/^\s*@Test\b/m, "@TEST"],
  [/^\s*@BeforeClass\b/m, "import org.testng.annotations.BeforeClass"],
  [/^\s*@BeforeAll\b/m, "import org.junit.jupiter.api.BeforeAll"],
  [/^\s*@Tag\(/m, "import org.junit.jupiter.api.Tag"],
  [/^\s*@DisplayName\(/m, "import org.junit.jupiter.api.DisplayName"],
  [/\bAssert\./, "import org.testng.Assert"],
  [/\bAssertions\./, "import org.junit.jupiter.api.Assertions"],
];

const STRING_LITERAL = /"(?:\\.|[^"\\])*"/g;

function usedImports(lines: readonly string[], framework: "testng" | "junit5"): string[] {
  const code = lines
    .filter((l) => l.length <= 500)
    .map((l) => l.replace(STRING_LITERAL, '""').replace(/\/\/.*$/, ""))
    .join("\n");
  const out = new Set<string>();
  for (const [marker, imp] of USAGE_IMPORTS) {
    if (!marker.test(code)) continue;
    out.add(
      imp === "@TEST"
        ? framework === "junit5"
          ? "import org.junit.jupiter.api.Test"
          : "import org.testng.annotations.Test"
        : imp
    );
  }
  return [...out].sort();
}

/** JUnit 5 tag names cannot hold spaces, control characters or , ( ) & | ! */
const junitTag = (tag: string) => tag.trim().replace(/[\s,()&|!\p{Cc}]+/gu, "-");

/** Content types REST Assured can encode a string for. */
const HAS_ENCODER =
  /^(?:text\/(?:plain|html|xml|json|javascript)|application\/(?:json|xml|javascript|x-www-form-urlencoded|xhtml\+xml)|.*\+(?:json|xml))$/;

export function emitRestAssured(model: RequestModel, opts: RestAssuredOptions): RestAssuredResult {
  const warnings = [...model.warnings];
  const format = opts.dataFormat;
  const junit = opts.framework === "junit5";
  const A = junit ? "Assertions" : "Assert";
  const full = opts.option === "full";
  const envHelper = full || !!opts.envHelper;

  // ── POJO ──
  const pojoModelName = sanitizePojoName(
    opts.pojoClassName || `${opts.className || "TestClass"}_Model`
  );
  let pojoClasses: Record<string, string> = {};
  let pojoSchema: PojoClassSchema | null = null;
  let builderData: BodyValue | undefined;
  if (opts.needPojo) {
    if (model.body.kind === "files") warnings.push(POJO_WARNINGS.file);
    else if (model.body.kind === "text") {
      try {
        const { data, root } = pojoInput(model.body, opts);
        const result = generatePojo(data, {
          format,
          className: pojoModelName,
          xmlRoot: root || opts.className || "TestClass",
          jaxbPackage: opts.javaMajor <= 8 ? "javax" : "jakarta",
        });
        pojoClasses = { [pojoModelName]: result.code };
        pojoSchema = result.schema;
        builderData = data;
      } catch (e) {
        warnings.push(
          e instanceof XmlNamespaceError ? POJO_WARNINGS.namespace : POJO_WARNINGS.notObject
        );
      }
    } else warnings.push(POJO_WARNINGS.noBody);
  }
  const hasPojo = Object.keys(pojoClasses).length > 0;

  // ── secrets ──
  const reserved = new Set([
    "request",
    "response",
    "headers",
    "statusCode",
    "responseBody",
    "requestBody",
    "requestBodyJson",
    "xmlPath",
    "responseTime",
    "e",
  ]);
  const locals = new Map<string, string>();
  for (const s of model.secrets) {
    let name = envVarLocal(s.env);
    while (reserved.has(name) || [...locals.values()].includes(name)) name += "Value";
    locals.set(s.env, name);
  }
  /** A Java expression for a value: literal text joined with the secret variables. */
  const jv = (v: Val): string => {
    if (!v.length) return '""';
    return v
      .map((p) => (typeof p === "string" ? javaString(p) : locals.get((p as SecretPart).env)!))
      .join(" + ");
  };
  // What the request log must not show. Judged by names and values, since secrets can be written in the test: the
  // ones in a body always are, the others when "secrets as environment variables" is off.
  const secretHeaders = model.headers
    .filter(([n, v]) => hasSecret(v) || redactHeaderValue(n, valText(v)) !== valText(v))
    .map(([n]) => n);
  // A bearer token, or a Basic password read from the environment, travels in the Authorization header.
  const basicSecret = model.auth?.type === "basic";
  if (
    (model.bearer || basicSecret) &&
    !secretHeaders.some((h) => h.toLowerCase() === "authorization")
  )
    secretHeaders.push("Authorization");
  const address = model.baseUrl + model.endpoint;
  const secretUrl =
    redactUrlString(address) !== address ||
    model.query.some(([n, v]) => {
      const pair = `?${encodeURIComponent(n)}=${encodeURIComponent(valText(v))}`;
      return hasSecret(v) || redactUrlString(pair) !== pair;
    });
  const secretCookies = model.cookies.some(
    ([n, v]) => hasSecret(v) || isSecretCookie(n, valText(v))
  );
  const secretBody =
    (model.body.kind === "text" && (!!model.body.pieces || holdsSecret(model.body.text))) ||
    (model.body.kind === "files" &&
      model.body.pieces.some((p) => !p.file && holdsSecret(p.text))) ||
    model.parts.some(
      (p) =>
        p.kind === "text" &&
        (hasSecret(p.value) || isSecretName(p.name) || holdsSecret(valText(p.value)))
    );

  const lines: string[] = [];
  const add = (...l: string[]) => lines.push(...l);
  const I = "        ";

  // ── setup (full class) ──
  const setup: string[] = [];
  if (full) {
    setup.push(
      junit ? "    @BeforeAll" : "    @BeforeClass",
      junit ? "    public static void setup() {" : "    public void setup() {"
    );
    if (model.baseUrl) setup.push(`${I}RestAssured.baseURI = ${host()};`);
    if (model.connectMs || model.maxMs || model.insecure) {
      const what: string[] = [];
      if (model.connectMs || model.maxMs)
        what.push("timeouts (--connect-timeout / -m: -m is applied as the socket read timeout)");
      if (model.insecure) what.push("disabled SSL verification (-k)");
      setup.push(
        "",
        `${I}// Configure ${what.join(" and ")}`,
        `${I}RestAssured.config = RestAssuredConfig.config()`
      );
      setup.push(...configChain(model, true));
      setup[setup.length - 1] += ";";
    }
    setup.push("    }");
  }

  // ── test method ──
  const methodName = sanitizeJavaName(String(opts.methodName || "testApiRequest"), true);
  const filePieces = model.body.kind === "files" ? model.body.pieces : null;
  const throwsIo = filePieces && filePieces.length > 1 ? " throws java.io.IOException" : "";
  add("", ...testAnnotation(opts), `    public void ${methodName}()${throwsIo} {`);
  if (model.secrets.length) {
    if (envHelper) {
      add(`${I}// Secrets come from environment variables or a .env file (names in .env.example)`);
      for (const s of model.secrets)
        add(`${I}String ${locals.get(s.env)} = env(${javaString(s.env)});`);
    } else {
      add(`${I}// Secrets are read from environment variables (names in .env.example)`);
      for (const s of model.secrets)
        add(
          `${I}String ${locals.get(s.env)} = Objects.requireNonNull(System.getenv(${javaString(s.env)}), ${javaString(`Set the ${s.env} environment variable`)});`
        );
    }
    add("");
  }

  // Per-request configuration: the snippet has no setup method, and secret headers are hidden from the log.
  const requestConfig: string[] = [];
  const snippetConfig = !full && !!(model.connectMs || model.maxMs);
  // REST Assured adds "; charset=ISO-8859-1" to a non-JSON Content-Type that names no charset, and encodes the
  // body in ISO-8859-1. curl sends the header as given and the body's bytes as typed (UTF-8), so do the same.
  const ctHeader = model.contentType;
  const ctBase = (ctHeader ?? "").split(";")[0]!.trim().toLowerCase();
  const sendsJson = !model.form && (ctHeader ? ctBase === "application/json" : format !== "xml");
  const keepCharset =
    !model.multipart &&
    (model.body.kind !== "none" || !!ctHeader) &&
    !/;\s*charset=/i.test(ctHeader ?? "") &&
    !sendsJson;
  // REST Assured has an encoder for JSON, XML, text and forms only, and its error for another type prints the body.
  const encodeAsText =
    model.body.kind === "text" && !model.form && ctBase !== "" && !HAS_ENCODER.test(ctBase);
  if (snippetConfig || secretHeaders.length || keepCharset || encodeAsText) {
    // config() replaces the specification's whole config, so the snippet sets -k again here; a full class
    // starts from RestAssured.config(), which the setup method already configured.
    if (snippetConfig) requestConfig.push(...configChain(model, false));
    if (!full && model.insecure)
      requestConfig.push("            .sslConfig(SSLConfig.sslConfig().relaxedHTTPSValidation())");
    if (secretHeaders.length)
      requestConfig.push(
        `            .logConfig(LogConfig.logConfig().blacklistHeader(${secretHeaders.map(javaString).join(", ")}))`
      );
    if (keepCharset)
      requestConfig.push(
        '            .encoderConfig(EncoderConfig.encoderConfig().defaultContentCharset("UTF-8")',
        `                .appendDefaultContentCharsetToContentTypeIfUndefined(false)${encodeAsText ? "" : ")"}`
      );
    if (encodeAsText)
      requestConfig.push(
        ...(keepCharset ? [] : ["            .encoderConfig(EncoderConfig.encoderConfig()"]),
        `                .encodeContentTypeAs(${javaString((ctHeader ?? "").split(";")[0]!.trim())}, ContentType.TEXT))`
      );
  }
  const what = [
    snippetConfig ? "timeouts (--connect-timeout / -m)" : "",
    secretHeaders.length ? "secret headers hidden from the log" : "",
    encodeAsText ? "the body sent as text" : "",
    keepCharset ? "Content-Type sent as given and the body as UTF-8, as curl does" : "",
  ].filter(Boolean);

  const method = model.method;
  const endpoint = javaEscape(restAssuredPath(model.endpoint, warnings));
  const call = STANDARD_METHODS.has(method.toLowerCase())
    ? `${method.toLowerCase()}("${endpoint}")`
    : `request("${javaEscape(method)}", "${endpoint}")`;

  const bodyLines = buildBodyLines();
  const logLines = requestLogLines();

  if (opts.style === "fluent") emitFluent();
  else emitSpec();
  add("    }");

  // ── assemble ──
  const all = [...setup, ...lines];
  const imports = usedImports(all, opts.framework);
  let code: string;
  if (full) {
    const className = sanitizeJavaName(opts.className || "ApiTest", false);
    code = [
      ...imports.map((i) => `${i};`),
      "",
      `public class ${className} {`,
      "",
      ...setup,
      ...lines,
      ...javaHelpers([...setup, ...lines].join("\n")),
      "}",
    ].join("\n");
  } else {
    code = [
      "// ============ Required Imports ============",
      ...imports.map((i) => `${i};`),
      "",
      "// ============ Test Method ============",
      ...lines,
      // The method calls them: jsonText for a secret in a body, say.
      ...javaHelpers(lines.join("\n")),
    ].join("\n");
  }
  return {
    code,
    imports,
    body: lines.join("\n"),
    pojoClasses,
    pojoCode: hasPojo ? formatPojoOutput(pojoClasses, format) : "",
    warnings,
  };

  // ── pieces ──

  /** The host: a setting, whose default is the host from the cURL command. */
  function host(): string {
    const args = `${javaString(model.baseSetting)}, ${javaString(model.baseUrl)}`;
    return envHelper ? `setting(${args})` : `System.getenv().getOrDefault(${args})`;
  }

  function emitSpec() {
    let given = "RestAssured.given()";
    if (!full && model.insecure) given += ".relaxedHTTPSValidation()";
    if (!full && model.baseUrl) given += `.baseUri(${host()})`;
    add(`${I}RequestSpecification request = ${given};`, "");
    if (requestConfig.length)
      add(
        `${I}// Request configuration: ${what.join("; ")}`,
        `${I}request.config(RestAssured.config()`,
        ...requestConfig.slice(0, -1),
        `${requestConfig[requestConfig.length - 1]});`,
        ""
      );

    contentTypeLines((l) => add(`${I}${l}`), true);
    headerLines();
    for (const l of paramLines()) add(l);
    for (const l of authLines("request.")) add(l);
    for (const l of proxyAndRedirectLines("request.")) add(l);
    add(...bodyLines.prep, ...bodyLines.spec);
    for (const l of multipartLines("request.")) add(l);

    if (opts.logging) add(`${I}// Enable request/response logging`, `${I}${logLines.spec}`, "");
    add(`${I}// Execute request`, `${I}Response response = request.${call};`, "");
    if (opts.logging) add(`${I}// Log response`, `${I}response.then().log().all();`, "");
    assertionLines();
  }

  function emitFluent() {
    // given().when().then(): the request reads top to bottom; assertions are part of the chain.
    const G = "            ";
    add(...bodyLines.prep);
    const chain: string[] = [];
    const c = (l: string) => chain.push(`${G}${l}`);
    if (!full && model.insecure) c(".relaxedHTTPSValidation()");
    if (!full && model.baseUrl) c(`.baseUri(${host()})`);
    if (requestConfig.length) {
      c(".config(RestAssured.config()");
      chain.push(...requestConfig.map((l) => `    ${l}`));
      chain[chain.length - 1] += ")";
    }
    contentTypeLines((l) => {
      if (!l.startsWith("//")) c(l.replace(/^request/, "").replace(/;$/, ""));
    }, false);
    for (const [name, value] of model.headers) c(`.header(${javaString(name)}, ${jv(value)})`);
    for (const [name, value] of model.query) c(`.queryParam(${javaString(name)}, ${jv(value)})`);
    for (const [name, value] of model.cookies) c(`.cookie(${javaString(name)}, ${jv(value)})`);
    for (const p of model.pathParams) {
      const { value, todo } = pathParamValue(model, p);
      c(
        `.pathParam(${javaString(p)}, ${javaString(value)})${todo ? "  // TODO: set the real value" : ""}`
      );
    }
    for (const l of authLines("."))
      if (!l.trim().startsWith("//") && l.trim()) c(l.trim().replace(/;$/, ""));
    for (const l of proxyAndRedirectLines("."))
      if (!l.trim().startsWith("//") && l.trim()) c(l.trim().replace(/;$/, ""));
    if (bodyLines.fluent) c(bodyLines.fluent);
    for (const l of multipartLines("."))
      if (!l.trim().startsWith("//") && l.trim()) c(l.trim().replace(/;$/, ""));
    if (opts.logging) c(logLines.fluent);

    const thenChain: string[] = [];
    if (opts.logging) thenChain.push(".log().all()");
    if (opts.assertStatus) thenChain.push(`.statusCode(${statusCode()})`);
    if (opts.assertResponseTime) thenChain.push(`.time(lessThan(${maxTime()}L))`);

    add(
      `${I}Response response = given()`,
      ...chain,
      `${I}.when()`,
      `${G}.${call}`,
      `${I}.then()`,
      ...thenChain.map((l) => `${G}${l}`),
      `${G}.extract().response();`,
      ""
    );
    if (format === "xml")
      add(
        `${I}// Example XML assertion (customize as needed; it fails when the response is not XML)`,
        `${I}// ${A}.assertNotNull(response.xmlPath().get(""), "XML response should not be null");`
      );
    else
      add(
        `${I}// Example JSON assertion (customize as needed)`,
        `${I}// ${A}.assertNotNull(response.jsonPath().get("id"), "ID should not be null");`
      );
  }

  function contentTypeLines(out: (line: string) => void, blank: boolean) {
    const header = model.contentType;
    const base = (header ?? "").split(";")[0]!.trim().toLowerCase();
    if (model.multipart) return;
    if (model.body.kind === "none" && !header) return;
    let comment: string;
    let call: string;
    if (model.form)
      [comment, call] = ["// Set form content type", "request.contentType(ContentType.URLENC);"];
    // ContentType.JSON / XML send exactly application/json / application/xml, so any other type
    // (application/merge-patch+json, text/xml, application/soap+xml) is sent as the header gives it.
    else if (header && base && base !== "application/json" && base !== "application/xml")
      [comment, call] = [
        "// Set content type (from the Content-Type header)",
        `request.contentType(${javaString(header)});`,
      ];
    else if (format === "xml")
      [comment, call] = ["// Set XML content type", "request.contentType(ContentType.XML);"];
    else if (format === "both")
      [comment, call] = [
        "// Set content type: JSON (the POJO also carries JAXB annotations; use ContentType.XML to send XML)",
        "request.contentType(ContentType.JSON);",
      ];
    else [comment, call] = ["// Set JSON content type", "request.contentType(ContentType.JSON);"];
    out(comment);
    out(call);
    if (blank) add("");
  }

  function headerLines() {
    if (!model.headers.length) return;
    add(`${I}// Add headers`, `${I}Map<String, String> headers = new HashMap<>();`);
    for (const [name, value] of model.headers)
      add(`${I}headers.put(${javaString(name)}, ${jv(value)});`);
    add(`${I}request.headers(headers);`, "");
  }

  function paramLines(): string[] {
    const out: string[] = [];
    if (model.query.length) {
      out.push(`${I}// Add query parameters`);
      for (const [name, value] of model.query)
        out.push(`${I}request.queryParam(${javaString(name)}, ${jv(value)});`);
      out.push("");
    }
    if (model.cookies.length) {
      out.push(`${I}// Add cookies`);
      for (const [name, value] of model.cookies)
        out.push(`${I}request.cookie(${javaString(name)}, ${jv(value)});`);
      out.push("");
    }
    if (model.pathParams.length) {
      const values = model.pathParams.map((p) => ({ p, ...pathParamValue(model, p) }));
      out.push(
        values.some((v) => v.todo)
          ? `${I}// TODO: Set actual path parameter values`
          : `${I}// Path parameters`
      );
      for (const { p, value, todo } of values)
        out.push(
          `${I}request.pathParam(${javaString(p)}, ${javaString(value)});${todo ? "  // Replace with actual value" : ""}`
        );
      out.push("");
    }
    return out;
  }

  function authLines(target: string): string[] {
    const out: string[] = [];
    const a = model.auth;
    if (a) {
      const user = jv(a.user);
      const pw = jv(a.password);
      out.push(`${I}// Add ${a.type} authentication`);
      // preemptive(): send the header on the first request, as curl -u does, not only after a 401 challenge.
      if (a.type === "basic") out.push(`${I}${target}auth().preemptive().basic(${user}, ${pw});`);
      else if (a.type === "digest") out.push(`${I}${target}auth().digest(${user}, ${pw});`);
      else if (a.type === "ntlm")
        out.push(`${I}${target}auth().ntlm(${user}, ${pw}, "", ${javaString(a.domain)});`);
      else
        out.push(
          `${I}// --negotiate (SPNEGO/Kerberos) has no REST Assured equivalent:`,
          `${I}// configure Kerberos in the HTTP client, or send a pre-obtained token:`,
          `${I}// request.header("Authorization", "Negotiate <token>");`
        );
      out.push("");
    }
    if (model.bearer) {
      const value: Val = ["Bearer ", ...model.bearer];
      out.push(
        `${I}// Add bearer token authentication (--oauth2-bearer)`,
        `${I}${target}header("Authorization", ${jv(merge(value))});`,
        ""
      );
    }
    return out;
  }

  function proxyAndRedirectLines(target: string): string[] {
    const out: string[] = [];
    const p = model.proxy;
    if (p) {
      let spec = `ProxySpecification.host(${javaString(p.host)}).withPort(${p.port}).withScheme(${javaString(p.scheme)})`;
      if (p.user !== null) spec += `.withAuth(${javaString(p.user)}, ${jv(p.password ?? [""])})`;
      out.push(
        `${I}// Send the request through the proxy (-x)`,
        `${I}${target}proxy(${spec});`,
        ""
      );
    }
    if (!model.followRedirects)
      out.push(
        `${I}// curl follows redirects only with -L`,
        `${I}${target}redirects().follow(false);`,
        ""
      );
    else if (model.maxRedirects !== null && model.maxRedirects >= 0)
      out.push(
        `${I}// Follow at most ${model.maxRedirects} redirects (--max-redirs)`,
        `${I}${target}redirects().max(${model.maxRedirects});`,
        ""
      );
    if (model.followRedirects)
      out.push(
        `${I}// curl follows a redirect back to the same address too; REST Assured's refusal would print that address`,
        `${I}${target}redirects().allowCircular(true);`,
        ""
      );
    return out;
  }

  function multipartLines(target: string): string[] {
    if (!model.parts.length) return [];
    const out = [`${I}// Add multipart form data (-F)`];
    for (const part of model.parts) {
      if (part.kind === "text") {
        const mime = part.mime ? `, ${javaString(part.mime)}` : "";
        // eslint-disable-next-line no-control-regex
        if (/[^\u0000-\u007f]/.test(valText(part.value))) {
          // REST Assured writes a question mark for a letter beyond ASCII unless the part names its character set.
          const type = part.mime ? `.mimeType(${javaString(part.mime)})` : "";
          out.push(
            `${I}${target}multiPart(new MultiPartSpecBuilder(${jv(part.value)}).controlName(${javaString(part.name)})${type}.charset("UTF-8").build());`
          );
        } else
          out.push(`${I}${target}multiPart(${javaString(part.name)}, ${jv(part.value)}${mime});`);
      } else {
        const mime = part.mime ? `, ${javaString(part.mime)}` : "";
        out.push(
          `${I}${target}multiPart(${javaString(part.name)}, new File(${javaString(part.path)})${mime});`
        );
      }
    }
    out.push("");
    return out;
  }

  /** Body statements: `prep` declares the body (before the request), `spec` adds it to `request`, `fluent` is the chain call. */
  function buildBodyLines(): { prep: string[]; spec: string[]; fluent: string | null } {
    const prep: string[] = [];
    const b = model.body;
    if (b.kind === "none") return { prep, spec: [], fluent: null };
    if (b.kind === "files") {
      const files = b.pieces.filter((p) => p.file).map((p) => p.text);
      warnings.push(
        `The request body comes from ${files.map((f) => `'${f}'`).join(", ")} (-d @file). The generated test reads the file at run time: put it where the test runs, or change the path. curl removes CR/LF from -d @file content; REST Assured sends the file unchanged.`
      );
      if (b.pieces.length === 1) {
        prep.push(
          `${I}// Request body read from the file given to curl (-d @file): ${commentSafe(files[0]!)}`,
          `${I}// The path is relative to the test's working directory.`
        );
        return {
          prep,
          spec: [`${I}request.body(new File(${javaString(files[0]!)}));`, ""],
          fluent: `.body(new File(${javaString(files[0]!)}))`,
        };
      }
      prep.push(
        `${I}// Request body made of text and file contents (curl -d @file ...): files are read at run time`
      );
      const exprs = b.pieces.map((p) =>
        p.file
          ? `new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(${javaString(p.text)})), java.nio.charset.StandardCharsets.UTF_8)`
          : javaString(p.text)
      );
      prep.push(
        `${I}String requestBody = ${exprs[0]}`,
        ...exprs.slice(1).map((e) => `            + ${e}`)
      );
      prep[prep.length - 1] += ";";
      return { prep, spec: [`${I}request.body(requestBody);`, ""], fluent: ".body(requestBody)" };
    }
    if (hasPojo && builderData !== undefined && pythonTruthy(builderData)) {
      if (countNodes(builderData, MAX_BUILDER_NODES) > MAX_BUILDER_NODES) {
        if (format !== "xml") {
          prep.push(
            `${I}// Create request body: the POJO is filled from the cURL JSON (too large for a builder)`
          );
          if (b.pieces)
            prep.push(
              `${I}String requestBodyJson = ${javaPieces(b.pieces, (t) => javaLongString(t, I), jv)};`
            );
          else prep.push(...stringVariable("requestBodyJson", b.text));
          prep.push(
            `${I}${pojoModelName} requestBody;`,
            `${I}try {`,
            `${I}    requestBody = new ObjectMapper()`,
            `${I}        .configure(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)`,
            `${I}        .readValue(requestBodyJson, ${pojoModelName}.class);`,
            `${I}} catch (java.io.IOException e) {`,
            `${I}    throw new RuntimeException(${javaString(`Request body does not match ${pojoModelName}`)}, e);`,
            `${I}}`
          );
          return {
            prep,
            spec: [`${I}request.body(requestBody);`, ""],
            fluent: ".body(requestBody)",
          };
        }
        warnings.push("The XML body is too large for a POJO builder; it is sent as a string.");
      } else {
        prep.push(
          format === "xml"
            ? `${I}// Create request body using POJO with JAXB`
            : `${I}// Create request body using POJO with actual values from cURL`
        );
        emitBuilder(
          prep,
          pojoSchema!,
          builderData as BodyObject,
          I,
          `${pojoModelName} requestBody = `,
          ";",
          ""
        );
        if (format === "xml") prep.push("");
        return { prep, spec: [`${I}request.body(requestBody);`, ""], fluent: ".body(requestBody)" };
      }
    }
    prep.push(
      model.form
        ? `${I}// Add form request body`
        : format === "xml"
          ? `${I}// Add XML request body`
          : `${I}// Add JSON request body`
    );
    if (b.pieces)
      prep.push(
        `${I}String requestBody = ${javaPieces(b.pieces, (t) => javaLongString(t, I), jv)};`
      );
    else prep.push(...stringVariable("requestBody", b.text));
    return { prep, spec: [`${I}request.body(requestBody);`, ""], fluent: ".body(requestBody)" };
  }

  function stringVariable(name: string, text: string): string[] {
    const chars = Array.from(text);
    if (chars.length <= LITERAL_CHUNK) return [`${I}String ${name} = ${javaString(text)};`];
    const parts: string[] = [];
    for (let i = 0; i < chars.length; i += LITERAL_CHUNK)
      parts.push(chars.slice(i, i + LITERAL_CHUNK).join(""));
    return [
      `${I}String ${name} = String.join("",`,
      ...parts.map((p, i) => `            ${javaString(p)}${i === parts.length - 1 ? ");" : ","}`),
    ];
  }

  function emitBuilder(
    out: string[],
    node: PojoClassSchema,
    data: BodyObject,
    indent: string,
    prefix: string,
    suffix: string,
    at: string
  ) {
    const holes = model.body.kind === "text" ? model.body.holes : undefined;
    /** The value's own literal, or the variable that holds it. */
    const written = (v: BodyValue, type: string, pointer: string): string => {
      const hole = holes?.get(pointer);
      if (!hole) return javaValue(v, type);
      const text = jv(hole.value);
      const boxed = type === "BigDecimal" || type === "BigInteger" ? `java.math.${type}` : type;
      return type === "String" ? text : type === "Object" ? text : `new ${boxed}(${text})`;
    };
    out.push(`${indent}${prefix}${node.qualifiedName}.builder()`);
    const inner = `${indent}    `;
    for (const [key, value] of data.entries) {
      const field = node.fields.get(key);
      if (!field) continue; // list items after the first may carry keys the item class lacks
      const child = field.cls;
      if (field.isList && Array.isArray(value)) {
        if (child) {
          const items = value.filter((v): v is BodyObject => v instanceof BodyObject);
          out.push(`${inner}.${field.fieldName}(Arrays.asList(`);
          items.forEach((item, idx) =>
            emitBuilder(
              out,
              child,
              item,
              `${inner}    `,
              "",
              idx < items.length - 1 ? "," : "",
              `${at}/${pointerKey(key)}/${value.indexOf(item)}`
            )
          );
          out.push(`${inner}))`);
        } else
          out.push(
            `${inner}.${field.fieldName}(Arrays.asList(${value.map((v, i) => written(v, field.type, `${at}/${pointerKey(key)}/${i}`)).join(", ")}))`
          );
      } else if (child && value instanceof BodyObject) {
        out.push(`${inner}.${field.fieldName}(`);
        emitBuilder(out, child, value, `${inner}    `, "", "", `${at}/${pointerKey(key)}`);
        out.push(`${inner})`);
      } else
        out.push(
          `${inner}.${field.fieldName}(${written(value, field.type, `${at}/${pointerKey(key)}`)})`
        );
    }
    out.push(`${inner}.build()${suffix}`);
  }

  function requestLogLines(): { spec: string; fluent: string } {
    if (!secretUrl && !secretCookies && !secretBody)
      return { spec: "request.log().all();", fluent: ".log().all()" };
    // log().all() would print the secret in the address, the cookies or the body: log the other parts only.
    const parts = [
      "method",
      ...(secretUrl ? [] : ["uri"]),
      "headers",
      ...(secretCookies ? [] : ["cookies"]),
      ...(secretBody ? [] : ["body"]),
    ];
    const chain = parts.map((p) => `.log().${p}()`).join("");
    return { spec: `request${chain};`, fluent: chain };
  }

  function statusCode(): number {
    const text = String(opts.statusCode ?? "200").trim();
    return /^[+-]?\d+$/.test(text) ? Number(text) : 200;
  }

  function maxTime(): number {
    const v = opts.maxResponseTimeMs ?? 2000;
    if (typeof v === "number") return Number.isFinite(v) ? Math.trunc(v) : 2000;
    return /^\s*[+-]?\d+\s*$/.test(String(v)) ? Number(String(v).trim()) : 2000;
  }

  function assertionLines() {
    add(
      `${I}// Extract response details`,
      `${I}int statusCode = response.getStatusCode();`,
      `${I}String responseBody = response.getBody().asString();`
    );
    add("");
    if (opts.logging)
      add(
        `${I}// Print response details`,
        `${I}System.out.println("Status Code: " + statusCode);`,
        `${I}System.out.println("Response Body: " + responseBody);`,
        ""
      );
    if (opts.assertStatus) {
      const s = statusCode();
      add(
        `${I}// Status code assertion`,
        junit
          ? `${I}Assertions.assertEquals(${s}, statusCode,`
          : `${I}Assert.assertEquals(statusCode, ${s},`,
        `${I}    "Expected status code ${s}");`,
        ""
      );
    }
    if (format === "xml")
      add(
        `${I}// Example XML assertion (customize as needed; it fails when the response is not XML)`,
        `${I}// ${A}.assertNotNull(response.xmlPath().get(""), "XML response should not be null");`,
        ""
      );
    else
      add(
        `${I}// Example JSON assertions (customize as needed)`,
        `${I}// ${A}.assertNotNull(response.jsonPath().get("id"), "ID should not be null");`,
        ""
      );
    if (opts.assertResponseTime) {
      const t = maxTime();
      add(
        `${I}// Response time assertion`,
        `${I}long responseTime = response.getTime();`,
        `${I}${A}.assertTrue(responseTime < ${t}, `,
        `${I}    "Response time " + responseTime + "ms exceeded maximum of ${t}ms");`
      );
    }
  }

  function testAnnotation(o: RestAssuredOptions): string[] {
    if (junit) {
      const out = ["    @Test"];
      if (o.description) out.push(`    @DisplayName(${javaString(o.description)})`);
      for (const g of o.testGroups ?? []) {
        const tag = junitTag(String(g));
        if (tag) out.push(`    @Tag(${javaString(tag)})`);
      }
      return out;
    }
    const attrs: string[] = [];
    if (o.priority !== undefined && o.priority !== null && o.priority > 0)
      attrs.push(`priority = ${o.priority}`);
    if (o.description) attrs.push(`description = ${javaString(o.description)}`);
    if (o.testGroups?.length)
      attrs.push(`groups = {${o.testGroups.map((g) => javaString(String(g))).join(", ")}}`);
    return [attrs.length ? `    @Test(${attrs.join(", ")})` : "    @Test"];
  }
}

/** `.httpClient(...)` (timeouts) and, with `withSsl`, `.sslConfig(...)` (-k) lines of a RestAssuredConfig chain. */
function configChain(model: RequestModel, withSsl: boolean): string[] {
  const out: string[] = [];
  const params: string[] = [];
  if (model.connectMs) params.push(`.setParam("http.connection.timeout", ${model.connectMs})`);
  if (model.maxMs) params.push(`.setParam("http.socket.timeout", ${model.maxMs})`);
  if (params.length) {
    out.push("            .httpClient(HttpClientConfig.httpClientConfig()");
    params.forEach((p, i) => out.push(`                ${p}${i === params.length - 1 ? ")" : ""}`));
  }
  if (withSsl && model.insecure)
    out.push("            .sslConfig(SSLConfig.sslConfig().relaxedHTTPSValidation())");
  return out;
}

/** Joins adjacent literal pieces of a value. */
function merge(v: Val): Val {
  const out: Array<string | SecretPart> = [];
  for (const p of v) {
    const last = out[out.length - 1];
    if (typeof p === "string" && typeof last === "string") out[out.length - 1] = last + p;
    else out.push(p);
  }
  return out;
}

function pythonTruthy(v: BodyValue): boolean {
  if (v instanceof BodyObject) return v.size > 0;
  if (Array.isArray(v)) return v.length > 0;
  return !!v;
}

function sanitizePojoName(name: string): string {
  let pascal = name.replace(/^[@_]+/, "").replace(/-/g, " ");
  if (pascal && /^\d/.test(pascal)) pascal = `Class${pascal}`;
  return pascal ? sanitizeJavaName(pascal, false) : "GeneratedClass";
}

/** The body as the POJO generator reads it: parsed JSON, or the XML tree (namespaced XML is refused). */
function pojoInput(
  body: Extract<Body, { kind: "text" }>,
  opts: RestAssuredOptions
): { data: BodyValue; root: string | null } {
  const format = opts.dataFormat;
  if (
    format !== "xml" &&
    body.value !== undefined &&
    (isObject(body.value) || Array.isArray(body.value))
  )
    return { data: body.value, root: null };
  if (opts.rawBody !== null && typeof opts.rawBody === "object")
    return { data: fromJs(opts.rawBody), root: null };
  const text = body.text;
  if (format === "json" || format === "both") {
    try {
      return { data: parseJsonExact(text), root: null };
    } catch {
      /* not JSON */
    }
  }
  if (format === "xml" || format === "both") {
    let root;
    try {
      root = parseXml(text);
    } catch {
      throw new PojoError("Failed to parse XML data");
    }
    if (usesNamespaces(root))
      throw new XmlNamespaceError("XML namespaces cannot be represented in the generated POJO");
    return { data: repeatedAsLists(xmlToValue(root)), root: root.tag };
  }
  throw new PojoError("Data is not valid JSON or XML");
}

/**
 * XML has no difference between one child element and a list of one, but the XML tree makes a single child a
 * value and a repeated one a list. Where an element is repeated anywhere (two <item>s in one order's <items>,
 * one in another's), that element becomes a list everywhere it appears at the same path, so the POJO field is
 * a List that JAXB writes as the same elements.
 */
function repeatedAsLists(value: BodyValue): BodyValue {
  const repeated = new Set<string>();
  const find = (v: BodyValue, path: string) => {
    if (Array.isArray(v)) v.forEach((item) => find(item, path));
    else if (v instanceof BodyObject)
      for (const [key, child] of v.entries) {
        const childPath = `${path}/${key}`;
        if (Array.isArray(child)) repeated.add(childPath);
        find(child, childPath);
      }
  };
  const rebuild = (v: BodyValue, path: string): BodyValue => {
    if (Array.isArray(v)) return v.map((item) => rebuild(item, path));
    if (!(v instanceof BodyObject)) return v;
    const out = new BodyObject();
    for (const [key, child] of v.entries) {
      const childPath = `${path}/${key}`;
      const next = rebuild(child, childPath);
      out.set(
        key,
        repeated.has(childPath) && next !== null && !Array.isArray(next) ? [next] : next
      );
    }
    return out;
  };
  find(value, "");
  return repeated.size ? rebuild(value, "") : value;
}

/**
 * REST Assured URL-encodes the path itself, so a path copied from cURL with `%20` would go out as `%2520`.
 * Decode each segment so REST Assured sends the original bytes. A segment whose escapes stand for `/`, `?`,
 * `#`, `{`, `}` or `.` stays as it is, because decoded it would change the URL (`%2e%2e` → `..`) or read as a
 * path parameter.
 */
export function restAssuredPath(path: string, warnings: string[]): string {
  if (!/%[0-9A-Fa-f]{2}/.test(path)) return path;
  let kept = false;
  const next = path
    .split("/")
    .map((segment) => {
      if (!/%[0-9A-Fa-f]{2}/.test(segment)) return segment;
      if (/%(?:2F|3F|23|7B|7D|2E)/i.test(segment)) {
        kept = true;
        return segment;
      }
      try {
        return decodeURIComponent(segment);
      } catch {
        kept = true;
        return segment;
      }
    })
    .join("/");
  if (kept)
    warnings.push(
      "The path has percent-encoded characters that REST Assured will encode again (for example %2F). If the server rejects it, add .urlEncodingEnabled(false) and encode the query values yourself."
    );
  return next;
}
