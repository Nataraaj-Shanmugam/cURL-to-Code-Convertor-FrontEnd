/** The support package of a Java project: the files its tests use, and the shared set-up written for this suite. */
import type { TargetFile } from "../targets/info";
import { javaString } from "../java";
import { plainName } from "../places";
import type { Val } from "../model";
import {
  allRequests,
  p12Name,
  type Connection,
  type CredentialGroup,
  type Entry,
  type SuitePlan,
} from "./plan";
import { flagsOf, otherEnvironments } from "./files";
import { withFlags } from "./support";
import apiRequest from "./support/java/ApiRequest.java?raw";
import apiResponse from "./support/java/ApiResponse.java?raw";
import caseFile from "./support/java/Case.java?raw";
import certificates from "./support/java/Certificates.java?raw";
import checks from "./support/java/Checks.java?raw";
import cleanUp from "./support/java/CleanUp.java?raw";
import connectionHttp from "./support/java/ConnectionHttp.java?raw";
import connectionPlaywright from "./support/java/ConnectionPlaywright.java?raw";
import curl from "./support/java/Curl.java?raw";
import curlFilter from "./support/java/CurlFilter.java?raw";
import custom from "./support/java/Custom.java?raw";
import env from "./support/java/Env.java?raw";
import failure from "./support/java/Failure.java?raw";
import json from "./support/java/Json.java?raw";
import onFailureJUnit from "./support/java/OnFailureJUnit.java?raw";
import onFailureTestNG from "./support/java/OnFailureTestNG.java?raw";
import parts from "./support/java/Parts.java?raw";
import redirect from "./support/java/Redirect.java?raw";
import redirectFilter from "./support/java/RedirectFilter.java?raw";
import schema from "./support/java/Schema.java?raw";
import signFilter from "./support/java/SignFilter.java?raw";
import take from "./support/java/Take.java?raw";
import unique from "./support/java/Unique.java?raw";
import wait from "./support/java/Wait.java?raw";

export interface JavaSupportOptions {
  flavour: "restAssured" | "httpClient" | "playwright";
  /** The support package. */
  pkg: string;
  junit: boolean;
  /** A value as a Java expression. */
  val: (v: Val) => string;
  host: (c: Connection) => string;
  /** The test classes, to see which files they need. */
  tests: string;
}

export function javaSupport(plan: SuitePlan, o: JavaSupportOptions): TargetFile[] {
  const flags = new Set(flagsOf(plan));
  if (plan.settings.setup === "framework") flags.add("own");
  const ra = o.flavour === "restAssured";
  if (plan.connections.some((c) => c.certificate?.cert)) flags.add("clientCertificate");
  const jsonOn = flags.has("json");
  const api = ra ? specFile(plan, o) : clientFile(plan, o);
  const files: Array<[string, string]> = [];
  const add = (name: string, text: string, on: unknown = true) => {
    if (on) files.push([name, text]);
  };
  const uses = (name: string) => new RegExp(`\\b${name}\\b`).test(`${o.tests}\n${api ?? ""}`);
  if (api) add(ra ? "ApiSpec" : "ApiClient", api);
  add(
    "Custom",
    custom.replace("SIGNED_HEADERS", plan.signedHeaders.join(", ")),
    flags.has("signed")
  );
  add("Case", caseFile, flags.has("cases") || !ra);
  add("Checks", checks, uses("Checks"));
  add("CleanUp", cleanUp, uses("CleanUp"));
  add("Curl", curl);
  add(
    "Env",
    env.replace(
      "OTHER_ENVIRONMENTS",
      otherEnvironments(plan)
        .map((e) => JSON.stringify(e))
        .join(", ")
    )
  );
  add("Failure", failure);
  add("Json", json, jsonOn);
  add("OnFailure", o.junit ? onFailureJUnit : onFailureTestNG);
  add("Redirect", redirect, flags.has("redirects"));
  add("Schema", schema, uses("Schema"));
  add("Take", take, uses("Take"));
  add("Unique", unique, uses("Unique"));
  add("Wait", wait, uses("Wait"));
  if (ra) {
    add("Certificates", certificates, uses("Certificates"));
    add("CurlFilter", curlFilter);
    add("Parts", parts, uses("Parts"));
    add("RedirectFilter", redirectFilter, flags.has("redirects"));
    add("SignFilter", signFilter, flags.has("signed"));
  } else {
    add("ApiRequest", apiRequest);
    add("ApiResponse", apiResponse);
    add("Connection", o.flavour === "httpClient" ? connectionHttp : connectionPlaywright);
  }
  const folder = `src/test/java/${o.pkg.replace(/\./g, "/")}`;
  return files.map(([name, text]) => ({
    tab: `support-${name}`,
    label: `support/${name}.java`,
    name: `${name}.java`,
    path: `${folder}/${name}.java`,
    language: "java",
    content: withFlags(text, flags).replace(/^package support;/, `package ${o.pkg};`),
    ...(name === "Custom" && {
      hint: "Yours to fill in: keep this file when you make the project again.",
    }),
  }));
}

const I = "    ";

const mapMethod = (
  name: string,
  about: string,
  entries: readonly Entry[],
  val: (v: Val) => string,
  basic: CredentialGroup["basic"]
): string[] => [
  "",
  `${I}/** ${about} */`,
  `${I}public static Map<String, String> ${name}() {`,
  `${I}${I}Map<String, String> values = new LinkedHashMap<>();`,
  ...entries.map((e) => `${I}${I}values.put(${javaString(e.key)}, ${val(e.value)});`),
  ...(basic
    ? [`${I}${I}values.put("Authorization", basic(${val(basic.user)}, ${val(basic.password)}));`]
    : []),
  `${I}${I}return values;`,
  `${I}}`,
];

/** One function per set of credentials: apart from the set-up, so a row can leave them out. */
function credentialMethods(plan: SuitePlan, val: (v: Val) => string): string[] {
  if (plan.settings.setup === "framework" && plan.suite.framework.addsCredentials) return [];
  const about = {
    headers:
      "The headers that sign a request in. Kept apart from the set-up, so a test can leave them out.",
    query: "The keys that go in the address.",
    cookies: "The cookies that sign a request in.",
  };
  return plan.credentials.flatMap((c) => mapMethod(c.name, about[c.kind], c.entries, val, c.basic));
}

const aboutConnection = (c: Connection): string => {
  const extra = [
    c.certificate?.cert && "with the client certificate",
    c.insecure && "accepting any certificate",
    c.proxy && "through the proxy",
    c.redirects === null && "following redirects",
    c.redirects !== null && c.redirects > 0 && `following up to ${c.redirects} redirects`,
  ].filter(Boolean);
  return `What every request to ${c.setting} has in common${extra.length ? `, ${extra.join(", ")}` : ""}.`;
};

/** Content types REST Assured can't encode text for: it would refuse the body. */
const HAS_ENCODER =
  /^(?:text\/(?:plain|html|xml|json|javascript)|application\/(?:json|xml|javascript|x-www-form-urlencoded|xhtml\+xml)|.*\+(?:json|xml))$/;

function specFile(plan: SuitePlan, o: JavaSupportOptions): string | null {
  const own = plan.settings.setup === "framework";
  const types = new Set<string>();
  const contentTypes = [
    ...plan.connections.flatMap((c) => c.headers),
    ...allRequests(plan).flatMap((r) => r.headers),
  ].filter((e) => e.key.toLowerCase() === "content-type");
  const given = contentTypes.map((e) =>
    e.value.map((p) => (typeof p === "string" ? p : "")).join("")
  );
  // A row can send another type, as a test for 415 does.
  for (const r of allRequests(plan))
    for (const row of [...(r.accepted?.rows ?? []), ...(r.rejected?.rows ?? [])])
      for (const { place, value } of row.set)
        if (/^header content-type$/i.test(place) && "json" in value)
          given.push(value.json.startsWith('"') ? (JSON.parse(value.json) as string) : value.json);
  for (const type of given) {
    const base = type.split(";")[0]!.trim().toLowerCase();
    if (base && !HAS_ENCODER.test(base)) types.add(base);
  }
  const jsonOn = plan.settings.target !== "java-httpclient";
  const config = [
    "",
    ...(own
      ? [
          `${I}/** Your specification, for a request that is sent as the command did. Your own settings stay as they are. */`,
          `${I}public static RequestSpecification on(RequestSpecification yours) {`,
          `${I}${I}return yours.config(config(((FilterableRequestSpecification) yours).getConfig()));`,
          `${I}}`,
          "",
        ]
      : []),
    `${I}/** Sends the Content-Type as given and text as UTF-8, as curl does, and reads numbers with all their digits. */`,
    ...(own
      ? [
          `${I}private static RestAssuredConfig config(RestAssuredConfig yours) {`,
          `${I}${I}return yours`,
          `${I}${I}${I}${I}.redirect(yours.getRedirectConfig().followRedirects(false))`,
          `${I}${I}${I}${I}.encoderConfig(yours.getEncoderConfig().defaultContentCharset("UTF-8")`,
        ]
      : [
          `${I}public static RestAssuredConfig config() {`,
          `${I}${I}return RestAssuredConfig.config()`,
          `${I}${I}${I}${I}.encoderConfig(EncoderConfig.encoderConfig().defaultContentCharset("UTF-8")`,
        ]),
    `${I}${I}${I}${I}${I}${I}.appendDefaultContentCharsetToContentTypeIfUndefined(false)${types.size ? "" : ")"}`,
    ...[...types].map(
      (t, i) =>
        `${I}${I}${I}${I}${I}${I}.encodeContentTypeAs(${javaString(t)}, ContentType.TEXT)${i === types.size - 1 ? ")" : ""}`
    ),
    `${I}${I}${I}${I}.jsonConfig(${own ? "yours.getJsonConfig()" : "JsonConfig.jsonConfig()"}.numberReturnType(JsonPathConfig.NumberReturnType.BIG_DECIMAL));`,
    `${I}}`,
  ];
  const connections = own
    ? []
    : plan.connections.flatMap((c) => {
        const configs: string[] = [];
        configs.push(".redirect(RedirectConfig.redirectConfig().followRedirects(false))");
        if (c.connectMs || c.maxMs)
          configs.push(
            `.httpClient(HttpClientConfig.httpClientConfig()${c.connectMs ? `.setParam("http.connection.timeout", ${c.connectMs})` : ""}${c.maxMs ? `.setParam("http.socket.timeout", ${c.maxMs})` : ""})`
          );
        const ssl: string[] = [];
        // REST Assured's own key store setting refuses one without a password, and is lost beside -k.
        if (c.certificate?.cert)
          ssl.push(
            `.sslSocketFactory(Certificates.client(${certificateSetting(c, "java")}, ${c.certificate.password ? o.val(c.certificate.password) : '""'}, ${c.certificate.ca && !c.insecure ? caSetting(c) : "null"}, ${c.insecure}))`
          );
        else if (c.insecure) ssl.push(".relaxedHTTPSValidation()");
        else if (c.certificate?.ca)
          ssl.push(`.trustStore(Certificates.authority(${caSetting(c)}))`);
        if (ssl.length) configs.push(`.sslConfig(SSLConfig.sslConfig()${ssl.join("")})`);
        const spec = [
          `.setBaseUri(${o.host(c)})`,
          `.setConfig(config()${configs.map((l) => `\n${I}${I}${I}${I}${I}${I}${l}`).join("")})`,
          ...(c.proxy
            ? [
                `.setProxy(ProxySpecification.host(${javaString(c.proxy.host)}).withPort(${c.proxy.port}).withScheme(${javaString(c.proxy.scheme)})${c.proxy.user === null ? "" : `.withAuth(${javaString(c.proxy.user)}, ${o.val(c.proxy.password ?? [""])})`})`,
              ]
            : []),
          ...c.headers.map((e) =>
            e.key.toLowerCase() === "content-type"
              ? `.setContentType(${o.val(e.value)})`
              : `.addHeader(${javaString(e.key)}, ${o.val(e.value)})`
          ),
          ...c.query.map(
            (e) => `.addQueryParam(${javaString(plainName(e.key))}, ${o.val(e.value)})`
          ),
          ".addFilter(new CurlFilter())",
          ...(c.redirects === 0 ? [] : [`.addFilter(new RedirectFilter(${c.redirects ?? 50}))`]),
          ".build();",
        ];
        return [
          "",
          `${I}/** ${aboutConnection(c)} */`,
          `${I}public static RequestSpecification ${c.name}() {`,
          `${I}${I}return new RequestSpecBuilder()`,
          ...spec.map((l) => `${I}${I}${I}${I}${l}`),
          `${I}}`,
        ];
      });
  const body = [...connections, ...credentialMethods(plan, o.val), ...(jsonOn ? config : [])];
  return javaClass(o.pkg, "ApiSpec", "The set-up every request shares.", body);
}

function clientFile(plan: SuitePlan, o: JavaSupportOptions): string | null {
  const own = plan.settings.setup === "framework";
  const pw = o.flavour === "playwright";
  const connections = own
    ? []
    : plan.connections.flatMap((c) => {
        const calls = [
          ...c.headers.map((e) => `.header(${javaString(e.key)}, ${o.val(e.value)})`),
          ...c.query.map((e) => `.query(${javaString(e.key)}, ${o.val(e.value)})`),
          ...(c.redirects === 0 ? [] : [`.followRedirects(${c.redirects ?? 50})`]),
          ...(c.connectMs && !pw ? [`.connectTimeout(${c.connectMs})`] : []),
          ...(c.maxMs ? [`.timeout(${c.maxMs})`] : []),
          ...(c.proxy
            ? [
                `.proxy(${javaString(c.proxy.scheme)}, ${javaString(c.proxy.host)}, ${c.proxy.port})`,
              ]
            : []),
          ...(c.proxy && c.proxy.user !== null
            ? [`.proxyLogin(${javaString(c.proxy.user)}, ${o.val(c.proxy.password ?? [""])})`]
            : []),
          ...(c.insecure ? [".insecure()"] : []),
          ...(c.certificate?.cert
            ? [
                pw && !c.certificate.p12
                  ? `.certificate(${certificateSetting(c, "pem")}, ${keySetting(c)}, ${c.certificate.password ? o.val(c.certificate.password) : '""'})`
                  : `.certificate(${certificateSetting(c, "java")}, ${c.certificate.password ? o.val(c.certificate.password) : '""'})`,
              ]
            : []),
          ...(c.certificate?.ca && !c.insecure && !pw ? [`.authority(${caSetting(c)})`] : []),
        ];
        const field = `${c.name}Connection`;
        return [
          "",
          `${I}private static Connection ${field};`,
          "",
          `${I}/** ${aboutConnection(c)} */`,
          `${I}public static synchronized Connection ${c.name}() {`,
          `${I}${I}if (${field} == null) {`,
          `${I}${I}${I}${field} = new Connection(${o.host(c)})${calls.map((l) => `\n${I}${I}${I}${I}${I}${l}`).join("")};`,
          `${I}${I}}`,
          `${I}${I}return ${field};`,
          `${I}}`,
        ];
      });
  const body = [...connections, ...credentialMethods(plan, o.val)];
  return body.length
    ? javaClass(o.pkg, "ApiClient", "The set-up every request shares.", body)
    : null;
}

const certificateSetting = (c: Connection, as: "java" | "pem"): string => {
  const cert = c.certificate!.cert!;
  return `setting("CLIENT_CERT${c.certificateSuffix}", ${javaString(as === "java" && !c.certificate!.p12 ? p12Name(cert) : cert)})`;
};
const keySetting = (c: Connection): string =>
  `setting("CLIENT_KEY${c.certificateSuffix}", ${javaString(c.certificate!.key ?? c.certificate!.cert!)})`;
const caSetting = (c: Connection): string =>
  `setting("CA_CERT${c.certificateSuffix}", ${javaString(c.certificate!.ca!)})`;

const API_IMPORTS: Array<[RegExp, string]> = [
  [/\bRequestSpecBuilder\b/, "io.restassured.builder.RequestSpecBuilder"],
  [/\bEncoderConfig\b/, "io.restassured.config.EncoderConfig"],
  [/\bHttpClientConfig\b/, "io.restassured.config.HttpClientConfig"],
  [/\bJsonConfig\b/, "io.restassured.config.JsonConfig"],
  [/\bRedirectConfig\b/, "io.restassured.config.RedirectConfig"],
  [/\bRestAssuredConfig\b/, "io.restassured.config.RestAssuredConfig"],
  [/\bSSLConfig\b/, "io.restassured.config.SSLConfig"],
  [/\bContentType\.TEXT\b/, "io.restassured.http.ContentType"],
  [/\bJsonPathConfig\b/, "io.restassured.path.json.config.JsonPathConfig"],
  [/\bProxySpecification\b/, "io.restassured.specification.ProxySpecification"],
  [
    /\bFilterableRequestSpecification\b/,
    "io.restassured.specification.FilterableRequestSpecification",
  ],
  [/\bRequestSpecification\b/, "io.restassured.specification.RequestSpecification"],
  [/\bLinkedHashMap\b/, "java.util.LinkedHashMap"],
  [/\bMap</, "java.util.Map"],
];

function javaClass(pkg: string, name: string, about: string, body: string[]): string {
  const code = body.join("\n");
  const statics = ["basic", "env", "setting", "settingNumber"].filter((n) =>
    new RegExp(`(?<![.\\w])${n}\\(`).test(code)
  );
  const imports = API_IMPORTS.filter(([used]) => used.test(code)).map(([, n]) => n);
  return [
    `package ${pkg};`,
    "",
    ...statics.map((n) => `import static ${pkg}.Env.${n};`),
    ...(statics.length ? [""] : []),
    ...imports.map((n) => `import ${n};`),
    ...(imports.length ? [""] : []),
    `/** ${about} */`,
    `public final class ${name} {`,
    `${I}private ${name}() {`,
    `${I}}`,
    ...body,
    "}",
    "",
  ].join("\n");
}
