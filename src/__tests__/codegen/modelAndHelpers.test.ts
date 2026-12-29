/** Edges of the request model, the XML and JSON readers and the pom that the golden corpus does not reach. */
import { describe, expect, it } from "vitest";
import { generateResponse } from "@/lib/codegen";
import { buildRequestModel, pyText, valText } from "@/lib/codegen/model";
import { collectDependencies, generatePom } from "@/lib/codegen/pom";
import { gradleFromPom } from "@/lib/utils/gradle";
import { fromJs, parseJsonExact, pyDecimalStr, pyJsonDumps, pyStr } from "@/lib/codegen/values";
import { parseXml, xmlToValue, XmlSyntaxError } from "@/lib/codegen/xml";
import { parseCurl } from "@/lib/curl/parser";
import type { CodeGenerationConfig } from "@/types/curl";

const TOKEN = ["tok", "abc", "123"].join("_");
const env = (curl: string) => buildRequestModel(parseCurl(curl), { secrets: "env" });

describe("request model", () => {
  it("writes values the way Python's str() did", () => {
    expect(pyText(true)).toBe("True");
    expect(pyText(false)).toBe("False");
    expect(pyText(3)).toBe("3");
    expect(pyText(0.5)).toBe("0.5");
    expect(pyText({ a: "b" })).toBe("{'a': 'b'}");
  });

  it("warns for --noproxy and a proxy it cannot read", () => {
    const parsed = parseCurl("curl https://api.example.com/u");
    const model = buildRequestModel(
      { ...parsed, proxy_config: { basic: { proxy: "::", noproxy: "localhost" } } },
      { secrets: "inline" }
    );
    expect(model.proxy).toBeNull();
    expect(model.warnings[0]).toMatch(/^--noproxy localhost is not applied/);
  });

  it("reads proxy credentials, decoding percent escapes", () => {
    const model = buildRequestModel(
      parseCurl("curl -x http://a%40b:p%ZZ@proxy:81 https://api.example.com/u"),
      {
        secrets: "env",
      }
    );
    expect(model.proxy).toMatchObject({ host: "proxy", port: 81, user: "a@b" });
    expect(valText(model.proxy!.password!)).toBe("p%ZZ");
    expect(model.secrets.map((s) => s.env)).toEqual(["PROXY_PASSWORD"]);
  });

  it("splits user:password given only in the user field", () => {
    const parsed = parseCurl("curl https://api.example.com/u");
    const model = buildRequestModel(
      { ...parsed, auth_config: { user: "bob:pw", type: "basic" } },
      { secrets: "inline" }
    );
    expect(model.auth).toMatchObject({ user: ["bob"], password: ["pw"] });
  });

  it("names secrets by header, reusing a variable for the same value", () => {
    const model = env(
      `curl -H 'Authorization: Basic ${TOKEN}' -H 'Proxy-Authorization: ${TOKEN}' -H 'X-Token: a' -b 'x_token=a; sid=${TOKEN}s' 'https://api.example.com/u?x-token=b'`
    );
    expect(model.secrets.map((s) => s.env)).toEqual([
      "API_BASIC_CREDENTIALS",
      "PROXY_TOKEN",
      "X_TOKEN",
      "X_TOKEN_2",
      "SID",
    ]);
    expect(model.headers[0]![1][0]).toBe("Basic ");
  });

  it("moves only the secret cookies of a Cookie header an importer passes through", () => {
    const parsed = parseCurl("curl https://api.example.com/u");
    const model = buildRequestModel(
      { ...parsed, headers: { Cookie: `theme=dark; session_id=${TOKEN}; =x` } },
      { secrets: "env" }
    );
    const cookie = model.headers.find(([n]) => n === "Cookie")![1];
    expect(cookie[0]).toBe("theme=dark; session_id=");
    expect(cookie[1]).toEqual({ env: "SESSION_ID", value: TOKEN });
    expect(cookie[2]).toBe("; =x");
  });

  it("reads the secrets of a JSON, form or XML body from the environment", () => {
    const json = env(
      `curl -X POST https://api.example.com/u -H 'Content-Type: application/json' -d '{"user":{"password":"p"},"list":[{"api_key":"k"}],"n":1}'`
    );
    expect(json.warnings).toEqual([]);
    expect(json.secrets.map((s) => [s.env, s.value])).toEqual([
      ["PASSWORD", "p"],
      ["API_KEY", "k"],
    ]);
    const body = json.body as Extract<typeof json.body, { kind: "text" }>;
    expect([...body.holes!.keys()]).toEqual(["/user/password", "/list/0/api_key"]);
    expect(body.pieces!.map((p) => (typeof p === "string" ? p : "?")).join("")).toBe(
      '{"user":{"password":"?"},"list":[{"api_key":"?"}],"n":1}'
    );
    const form = env(
      "curl -X POST https://api.example.com/u -d 'client_secret=s&bad=%E0%A4&page=1'"
    );
    expect(form.warnings).toEqual([]);
    expect(form.secrets.map((s) => s.env)).toEqual(["CLIENT_SECRET"]);
    expect((form.body as { pieces: unknown[] }).pieces).toEqual([
      "client_secret=",
      { value: form.secrets, encoding: "form" },
      "&bad=%E0%A4&page=1",
    ]);
    const xml = env(
      `curl https://api.example.com/u -H 'Content-Type: text/xml' -d '<a pin="12&amp;3"><password>p</password></a>'`
    );
    expect(xml.secrets.map((s) => [s.env, s.value])).toEqual([
      ["PIN", "12&3"],
      ["PASSWORD", "p"],
    ]);
    // A count of tokens is a setting of a language model, not a credential.
    expect(env(`curl https://api.example.com/u -d '{"max_tokens":100}'`).secrets).toEqual([]);
    expect(env("curl -X POST https://api.example.com/u -d @f.json").warnings).toEqual([]);
  });
});

describe("authentication output", () => {
  const BASE: CodeGenerationConfig = {
    option: "method",
    methodName: "m",
    assertionRequired: false,
    loggingRequired: false,
    needPojo: false,
    useFluentApi: false,
    assertResponseTime: false,
    generatePom: false,
  };
  it.each([
    ["--negotiate -u a:b", "// --negotiate (SPNEGO/Kerberos) has no REST Assured equivalent:"],
    ["--digest -u a:b", 'request.auth().digest("a", "b");'],
    ["--ntlm -u 'DOM\\a:b'", 'request.auth().ntlm("a", "b", "", "DOM");'],
  ])("%s", (flags, line) => {
    const out = generateResponse(
      parseCurl(`curl ${flags} https://api.example.com/u`),
      BASE
    ).generated_code;
    expect(out).toContain(line);
  });

  it("names the POJO class after a digit or an empty name", () => {
    const curl = `curl -X POST https://api.example.com/u -H 'Content-Type: application/json' -d '{"a":1}'`;
    const digit = generateResponse(parseCurl(curl), {
      ...BASE,
      needPojo: true,
      pojoClassName: "9lives",
    });
    expect(Object.keys(digit.pojo_classes!)).toEqual(["Class9lives"]);
    const empty = generateResponse(parseCurl(curl), {
      ...BASE,
      needPojo: true,
      pojoClassName: "__",
    });
    expect(Object.keys(empty.pojo_classes!)).toEqual(["GeneratedClass"]);
  });
});

describe("XML reader", () => {
  it("reads comments, CDATA, processing instructions, a DOCTYPE and entities", () => {
    const root = parseXml(
      `<?xml version="1.0"?><!-- c --><!DOCTYPE a [<!ENTITY x "y">]><a k="&amp;"><!-- in --><?pi x?>t&#65;&#x42;<![CDATA[<raw>]]></a>`
    );
    expect(root.text).toBe("tAB<raw>");
    expect(root.attrs).toEqual([["k", "&"]]);
    const mixed = parseXml("<a>x<b/>tail &lt;<![CDATA[z]]></a>");
    expect(mixed.children).toHaveLength(1);
    expect(xmlToValue(parseXml("<a><b>1</b><b>2</b></a>"))).toBeTruthy();
  });

  it.each([
    "<a>&bogus;</a>",
    "<a>&amp</a>",
    "<a>&#x110000;</a>",
    "<?xml",
    "<!-- x",
    "<!DOCTYPE a",
    "<a>",
    "<a></b>",
    "<a></a x",
    "<a><!-- x</a>",
    "<a><![CDATA[x</a>",
    "<a><?x</a>",
  ])("rejects %s", (xml) => {
    expect(() => parseXml(xml)).toThrow(XmlSyntaxError);
  });
});

describe("JSON values", () => {
  it.each(["{", '{"a" 1}', '{"a":1,}', "[1,", "[1 2]", '"\\x"', "1 2", "NaN"])(
    "rejects %s",
    (text) => {
      expect(() => parseJsonExact(text)).toThrow();
    }
  );

  it("converts JavaScript values", () => {
    expect(fromJs(Number.NaN)).toBeNull();
    expect(fromJs(1e21)).toEqual({ kind: "float", text: "1e+21" });
    expect(fromJs(undefined)).toBeNull();
    expect(fromJs(Symbol.iterator)).toBe("Symbol(Symbol.iterator)");
    expect(pyJsonDumps(fromJs({ a: [true, null, 1.5, "x"] }))).toBe(
      '{"a": [true, null, 1.5, "x"]}'
    );
    expect(pyJsonDumps(parseJsonExact("0.10000000000000000001"))).toBe("0.10000000000000000001");
  });

  it("writes Python repr of nested strings and decimals", () => {
    expect(
      pyStr(
        parseJsonExact(
          `["it's", "a\\"b'", "\\n\\r\\t\\u0001\\\\", null, false, 0.10000000000000000001]`
        )
      )
    ).toBe(
      `["it's", 'a"b\\'', '\\n\\r\\t\\x01\\\\', None, False, Decimal('0.10000000000000000001')]`
    );
    expect(pyStr(parseJsonExact('{"k": {"n": 1}}'))).toBe("{'k': {'n': 1}}");
    expect(pyDecimalStr("0.0000001")).toBe("1E-7");
    expect(pyDecimalStr("0.000123")).toBe("0.000123");
  });
});

describe("pom dependencies", () => {
  it("adds XMLUnit when asked", () => {
    const ids = collectDependencies({
      pomType: "full",
      needPojo: false,
      dataFormat: "json",
      includeXmlUnit: true,
    }).map((d) => d.artifactId);
    expect(ids).toEqual(expect.arrayContaining(["xmlunit-core", "xmlunit-matchers"]));
  });

  it("uses a Lombok that builds on new Java and names it as the annotation processor", () => {
    for (const pomType of ["full", "dependencies_only"] as const) {
      const pom = generatePom({ pomType, needPojo: true, dataFormat: "json" });
      expect(pom).toMatch(/<artifactId>lombok<\/artifactId>\s*<version>1\.18\.48<\/version>/);
      expect(pom).toMatch(
        /<annotationProcessorPaths>\s*<path>\s*<groupId>org\.projectlombok<\/groupId>\s*<artifactId>lombok<\/artifactId>\s*<version>1\.18\.48<\/version>\s*<\/path>\s*<\/annotationProcessorPaths>/
      );
    }
    const gradle = gradleFromPom(
      generatePom({ pomType: "full", needPojo: true, dataFormat: "both" })
    );
    expect(gradle).toContain("testCompileOnly 'org.projectlombok:lombok:1.18.48'");
    expect(gradle).toContain("testAnnotationProcessor 'org.projectlombok:lombok:1.18.48'");
  });

  it("names no annotation processor without POJOs", () => {
    expect(generatePom({ pomType: "full", needPojo: false, dataFormat: "json" })).not.toContain(
      "annotationProcessorPaths"
    );
  });
});

describe("follow redirects", () => {
  const base = parseCurl("curl -L https://api.example.com/u");
  const transfer = (t: Record<string, unknown>) =>
    buildRequestModel({ ...base, transfer_config: t }, { secrets: "inline" }).followRedirects;

  it("goes by the editor's switch when it is there, even with -L", () => {
    expect(transfer({ location: true, follow_redirects: true })).toBe(true);
    expect(transfer({ location: true, follow_redirects: "" })).toBe(false);
    expect(transfer({ location: true, follow_redirects: false })).toBe(false);
  });

  it("falls back to curl's location when the switch is absent", () => {
    expect(transfer({ location: true })).toBe(true);
    expect(transfer({ location: true, follow_redirects: null })).toBe(true);
    expect(transfer({})).toBe(false);
  });
});
