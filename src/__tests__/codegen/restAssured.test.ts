/** What 3.1 changes in the REST Assured output (the golden test covers what stays the same as 3.0). */
import { describe, expect, it } from "vitest";
import { envExample, generateResponse, TARGETS } from "@/lib/codegen";
import { emitRestAssured, javaValue } from "@/lib/codegen/emitters/restAssured";
import { buildRequestModel } from "@/lib/codegen/model";
import { BodyObject, parseJsonExact } from "@/lib/codegen/values";
import { parseCurl } from "@/lib/curl/parser";
import type { CodeGenerationConfig } from "@/types/curl";

const BASE: CodeGenerationConfig = {
  option: "full",
  serviceName: "UserService",
  methodName: "testCreateUser",
  assertionRequired: true,
  statusCode: "200",
  loggingRequired: true,
  needPojo: false,
  useFluentApi: false,
  assertResponseTime: false,
  generatePom: false,
};

const gen = (curl: string, config: Partial<CodeGenerationConfig> = {}) =>
  generateResponse(parseCurl(curl), { ...BASE, ...config });
const code = (curl: string, config: Partial<CodeGenerationConfig> = {}) =>
  gen(curl, config).generated_code ?? "";
// A token-shaped value built at run time, so no secret-looking literal sits in the source.
const TOKEN = ["tok", "abc", "123"].join("_");

describe("class and imports", () => {
  it("names the class after the service, without _Test", () => {
    expect(code("curl https://api.example.com/u")).toContain("public class UserService {");
  });

  it("imports only what the code uses", () => {
    const out = code("curl https://api.example.com/u");
    expect(out).toContain("import io.restassured.RestAssured;");
    expect(out).toContain("import io.restassured.response.Response;");
    expect(out).toContain("import org.testng.Assert;");
    expect(out).toContain("import org.testng.annotations.Test;");
    expect(out).not.toContain("import java.util.HashMap;");
    expect(out).not.toContain("ContentType;");
    expect(out).not.toContain("XmlPath");
  });

  it("does not import for words inside strings or comments", () => {
    const out = code(
      `curl -H 'X-Note: new HashMap<>() ContentType.JSON' https://api.example.com/u`
    );
    expect(out).toContain("import java.util.HashMap;"); // the headers map itself
    expect(out).not.toContain("import io.restassured.http.ContentType;");
  });

  it("lists TARGETS with REST Assured first", () => {
    expect(TARGETS[0]!.id).toBe("java-restassured");
  });
});

describe("redirects, proxy and timeouts", () => {
  it("turns redirects off unless -L, as curl does", () => {
    expect(code("curl https://api.example.com/u")).toContain("request.redirects().follow(false);");
    const followed = code("curl -L https://api.example.com/u");
    expect(followed).not.toContain("redirects().follow");
    expect(followed).toContain("request.redirects().allowCircular(true);");
    expect(code("curl -L --max-redirs 3 https://api.example.com/u")).toContain(
      "request.redirects().max(3);"
    );
  });

  it("sends the request through an HTTP proxy with its credentials", () => {
    const out = code("curl -x http://alice:pw@proxy.local:3128 https://api.example.com/u");
    expect(out).toContain(
      'request.proxy(ProxySpecification.host("proxy.local").withPort(3128).withScheme("http").withAuth("alice", "pw"));'
    );
    expect(out).toContain("import io.restassured.specification.ProxySpecification;");
  });

  it("warns for a SOCKS proxy and leaves it out", () => {
    const res = gen("curl --socks5-hostname localhost:9050 https://api.example.com/u");
    const out = gen("curl -x socks5://localhost:9050 https://api.example.com/u");
    expect(out.generated_code).not.toContain("request.proxy(");
    expect(out.warnings!.some((w) => w.startsWith("The SOCKS proxy"))).toBe(true);
    expect(res.success).toBe(true);
  });

  it("uses parameter names for timeouts and configures the method snippet", () => {
    const full = code("curl --connect-timeout 2 -m 5 https://api.example.com/u");
    expect(full).toContain('.setParam("http.connection.timeout", 2000)');
    expect(full).toContain('.setParam("http.socket.timeout", 5000));');
    expect(full).not.toContain("CoreConnectionPNames");
    const method = code("curl -k --connect-timeout 2 https://api.example.com/u", {
      option: "method",
    });
    expect(method).toContain(
      'RequestSpecification request = RestAssured.given().relaxedHTTPSValidation().baseUri(System.getenv().getOrDefault("BASE_URL", "https://api.example.com"));'
    );
    expect(method).toContain("request.config(RestAssured.config()");
    expect(method).toContain('.setParam("http.connection.timeout", 2000))');
    // config() replaces the whole config, so -k is set again
    expect(method).toContain(".sslConfig(SSLConfig.sslConfig().relaxedHTTPSValidation()));");
    const full2 = code(`curl -k -H 'Authorization: Bearer ${TOKEN}' https://api.example.com/u`, {
      secretsAsEnv: true,
    });
    expect(full2.match(/^ +\.sslConfig\(/gm)).toHaveLength(1); // in the setup method only
  });
});

describe("multipart", () => {
  it("keeps a text part's ;type=", () => {
    const out = code(
      `curl -F 'meta={"a":1};type=application/json' -F 'file=@a.png;type=image/png' https://api.example.com/u`
    );
    expect(out).toContain('request.multiPart("meta", "{\\"a\\":1}", "application/json");');
    expect(out).toContain('request.multiPart("file", new File("a.png"), "image/png");');
  });
});

describe("JUnit 5", () => {
  it("uses JUnit 5 annotations and assertion order", () => {
    const out = code("curl https://api.example.com/u", {
      testFramework: "junit5",
      testGroups: ["smoke tests", "api"],
      testDescription: "Gets a user",
      testPriority: 3,
      assertResponseTime: true,
      maxResponseTimeMs: 900,
    });
    expect(out).toContain("    @BeforeAll\n    public static void setup() {");
    expect(out).toContain(
      '    @Test\n    @DisplayName("Gets a user")\n    @Tag("smoke-tests")\n    @Tag("api")'
    );
    expect(out).not.toContain("priority");
    expect(out).toContain("Assertions.assertEquals(200, statusCode,");
    expect(out).toContain("Assertions.assertTrue(responseTime < 900, ");
    expect(out).toContain("import org.junit.jupiter.api.Test;");
    expect(out).not.toContain("org.testng");
  });

  it("puts JUnit in the pom", () => {
    const res = gen("curl https://api.example.com/u", {
      testFramework: "junit5",
      generatePom: true,
    });
    expect(res.pomXml).toContain("<artifactId>junit-jupiter-api</artifactId>");
    expect(res.pomXml).not.toContain("testng.xml");
  });
});

describe("given/when/then", () => {
  it("chains the request, the call and the checks", () => {
    const out = code(
      `curl -X POST 'https://api.example.com/users/{id}?q=1' -H 'Content-Type: application/json' -H 'X-A: b' -b 'c=d' -u bob:pw -d '{"a":1}'`,
      { useFluentApi: true, assertResponseTime: true, maxResponseTimeMs: 800, statusCode: "201" }
    );
    expect(out).toContain("Response response = given()");
    expect(out).toContain(".contentType(ContentType.JSON)");
    expect(out).toContain('.header("X-A", "b")');
    expect(out).toContain('.queryParam("q", "1")');
    expect(out).toContain('.cookie("c", "d")');
    expect(out).toContain('.pathParam("id", "idValue")  // TODO: set the real value');
    expect(out).toContain('.auth().preemptive().basic("bob", "pw")');
    expect(out).toContain(".redirects().follow(false)");
    expect(out).toContain(".body(requestBody)");
    expect(out).toContain('.post("/users/{id}")');
    expect(out).toContain(".statusCode(201)");
    expect(out).toContain(".time(lessThan(800L))");
    expect(out).toContain(".extract().response();");
    expect(out).toContain("import static io.restassured.RestAssured.given;");
    expect(out).toContain("import static org.hamcrest.Matchers.lessThan;");
    expect(out).not.toContain("RequestSpecification");
  });

  it("sets the base URI, -k and timeouts in the method snippet and checks XML", () => {
    const out = code(
      "curl -k --connect-timeout 1 -X DELETE https://api.example.com/u -H 'Content-Type: application/xml' -d '<a/>'",
      {
        useFluentApi: true,
        option: "method",
        dataFormat: "xml",
      }
    );
    expect(out).toContain(
      '.baseUri(System.getenv().getOrDefault("BASE_URL", "https://api.example.com"))'
    );
    expect(out).toContain(".relaxedHTTPSValidation()");
    expect(out).toContain(".config(RestAssured.config()");
    expect(out).toContain(
      'Assert.assertNotNull(response.xmlPath().get(""), "XML response should not be null");'
    );
  });

  it("reads a -d @file body and sends a proxy, bearer and multipart parts", () => {
    const file = code(
      "curl -X POST -x proxy:8080 --oauth2-bearer t -d @body.json https://api.example.com/u",
      { useFluentApi: true }
    );
    expect(file).toContain('.body(new File("body.json"))');
    expect(file).toContain(
      '.proxy(ProxySpecification.host("proxy").withPort(8080).withScheme("http"))'
    );
    expect(file).toContain('.header("Authorization", "Bearer t")');
    const parts = code("curl -F a=1 https://api.example.com/u", { useFluentApi: true });
    expect(parts).toContain('.multiPart("a", "1")');
    expect(parts).not.toContain(".contentType(");
  });
});

describe("secrets as environment variables", () => {
  const curl = `curl -H 'Authorization: Bearer ${TOKEN}' -H 'X-Api-Key: ${TOKEN}k' -b 'session=${TOKEN}s; theme=dark' 'https://api.example.com/u?api_key=${TOKEN}q&page=2' -u bob:${TOKEN}p`;

  it("reads each secret from the environment and keeps it out of the code", () => {
    const res = gen(curl, { secretsAsEnv: true });
    const out = res.generated_code!;
    expect(out).not.toContain(TOKEN);
    expect(out).toContain('String apiToken = env("API_TOKEN");');
    // The full class declares env(): the environment first, then a .env file
    expect(out).toContain("private static String env(String name) {");
    expect(out).toContain('java.nio.file.Paths.get(".env")');
    expect(out).toContain('headers.put("Authorization", "Bearer " + apiToken);');
    expect(out).toContain('request.auth().preemptive().basic("bob", apiPassword);');
    expect(out).toContain('request.cookie("theme", "dark");');
    expect(out).not.toContain("import java.util.Objects;");
    expect(out).toContain('.blacklistHeader("Authorization", "X-Api-Key")');
    // log().all() would print the secret query string and cookies
    expect(out).toContain("request.log().method().log().headers().log().body();");
    expect(res.env_example).toContain("API_TOKEN=\n");
    expect(res.env_example).not.toContain(TOKEN);
  });

  it("reads the environment directly in a method snippet, which goes into the user's own class", () => {
    const out = code(curl, { secretsAsEnv: true, option: "method" });
    expect(out).toContain(
      'String apiToken = Objects.requireNonNull(System.getenv("API_TOKEN"), "Set the API_TOKEN environment variable");'
    );
    expect(out).not.toContain("private static String env(");
  });

  it("logs the parts without secrets in the given/when/then style", () => {
    const out = code(curl, { secretsAsEnv: true, useFluentApi: true });
    expect(out).toContain(".log().method().log().headers().log().body()");
    expect(out).toContain(".config(RestAssured.config()");
  });

  it("leaves the body out of the log when a form field holds a secret", () => {
    const form = "curl https://api.example.com/up -F password=pw-123456 -F note=hi";
    expect(code(form, { secretsAsEnv: true })).toContain(
      "request.log().method().log().uri().log().headers().log().cookies();"
    );
    expect(code(form, { secretsAsEnv: false })).not.toContain(".log().all();\n\n        // Execute");
    expect(code("curl https://api.example.com/up -F note=hi", { secretsAsEnv: true })).toContain(
      "request.log().all();"
    );
  });

  it.each([
    ["a form login", "-d 'grant_type=password&username=bob&password=pw-123456'"],
    ["a JSON login", `-H 'Content-Type: application/json' -d '{"user":"bob","password":"pw-123456"}'`],
    ["a JSON part", `-F 'data={"password":"pw-123456"};type=application/json'`],
    ["JSON in a form field", `--data-urlencode 'payload={"password":"pw-123456"}'`],
    ["text next to a file", "-d @a.txt -d 'password=pw-123456'"],
    ["a YAML body", "-H 'Content-Type: text/plain' -d 'user: bob\npassword: pw-123456'"],
    ["an XML body", "-H 'Content-Type: application/xml' -d '<a><password>pw-123456</password></a>'"],
  ])("leaves the body out of the log for %s, wherever its secrets are written", (_name, options) => {
    for (const secretsAsEnv of [true, false]) {
      const out = code(`curl https://api.example.com/login ${options}`, { secretsAsEnv });
      expect(out).toContain("request.log().method().log().uri().log().headers().log().cookies();");
      expect(out).not.toContain("request.log().all()");
    }
  });

  it("hides secrets from the log when they are written in the test", () => {
    const inline = (options: string) => code(`curl ${options}`, { secretsAsEnv: false });
    const headers = inline("https://a.io -H 'Authorization: Bearer x' -H 'Referer: https://r.io/?token=abc' -H 'X-Page: 1'");
    expect(headers).toContain('.blacklistHeader("Authorization", "Referer")');
    expect(inline("https://a.io -u bob:pw")).toContain('.blacklistHeader("Authorization")');
    expect(inline("'https://a.io?api_key=k&page=1'")).toContain("request.log().method().log().headers()");
    expect(inline("https://a.io -b 'session_id=abc'")).toContain(".log().uri().log().headers().log().body();");
    expect(inline("'https://a.io?page=1' -b theme=dark")).toContain("request.log().all();");
  });

  it("reads a key given as the user name from the environment, and hides it from the log", () => {
    for (const secretsAsEnv of [true, false]) {
      const out = code("curl https://a.io/charges -u made-up-key: -d amount=5", { secretsAsEnv });
      expect(out).toContain('.blacklistHeader("Authorization")');
      expect(out.includes("made-up-key")).toBe(!secretsAsEnv);
    }
    expect(code("curl https://a.io -u alice:pw", { secretsAsEnv: true })).toContain('.basic("alice", apiPassword)');
  });

  it("sends a text body of a type REST Assured has no encoder for as text", () => {
    const encode = (type: string) => code(`curl https://a.io -H 'Content-Type: ${type}' -d '{"index":{}}'`);
    expect(encode("application/x-ndjson")).toContain('.encodeContentTypeAs("application/x-ndjson", ContentType.TEXT))');
    expect(encode("application/graphql; charset=utf-8")).toContain(
      '.encoderConfig(EncoderConfig.encoderConfig()\n                .encodeContentTypeAs("application/graphql", ContentType.TEXT))'
    );
    // REST Assured compares the type letter by letter.
    expect(encode("Application/X-NDJSON")).toContain('encodeContentTypeAs("Application/X-NDJSON"');
    for (const type of ["application/json", "application/vnd.api+json", "text/xml", "text/plain"])
      expect(encode(type)).not.toContain("encodeContentTypeAs");
  });

  it("writes secrets into the code by default", () => {
    const res = gen(curl);
    expect(res.generated_code).toContain(TOKEN);
    expect(res.env_example).toBeUndefined();
  });

  it("avoids local names the test already uses", () => {
    const model = buildRequestModel(parseCurl("curl https://api.example.com/u"), {
      secrets: "env",
    });
    const request = { env: "REQUEST", value: "a" };
    const other = { env: "REQUEST_VALUE", value: "b" };
    model.secrets.push(request, other);
    model.headers.push(["X-A", [request]], ["X-B", [other]]);
    const out = emitRestAssured(model, {
      option: "method",
      className: "S",
      methodName: "m",
      assertStatus: false,
      statusCode: 200,
      logging: false,
      needPojo: false,
      style: "spec",
      framework: "testng",
      testGroups: [],
      assertResponseTime: false,
      dataFormat: "json",
      javaMajor: 11,
      rawBody: null,
    }).code;
    expect(out).toContain('String requestValue = Objects.requireNonNull(System.getenv("REQUEST")');
    expect(out).toContain(
      'String requestValueValue = Objects.requireNonNull(System.getenv("REQUEST_VALUE")'
    );
    expect(out).toContain('headers.put("X-A", requestValue);');
    expect(envExample(model)).toBe(
      "# Environment variables the generated test reads. Set them before running it;\n# never commit real values.\nREQUEST=\nREQUEST_VALUE=\n\n# Settings with a default. Remove the # to run the tests against another environment.\n# BASE_URL=https://api.example.com\n"
    );
  });

  it("hides a bearer token given with --oauth2-bearer from the log", () => {
    const out = code(`curl --oauth2-bearer ${TOKEN} https://api.example.com/u`, {
      secretsAsEnv: true,
    });
    expect(out).toContain('.blacklistHeader("Authorization")');
    expect(out).toContain('request.header("Authorization", "Bearer " + apiToken);');
  });
});

describe("POJOs", () => {
  it("returns the POJO code and the combined code", () => {
    const res = gen(
      `curl -X POST https://api.example.com/u -H 'Content-Type: application/json' -d '{"name":"Ann"}'`,
      { needPojo: true }
    );
    expect(res.pojo_classes).toHaveProperty("UserService_Model");
    expect(res.complete_code).toBe(`${res.pojo_code}\n\n${res.generated_code}`);
  });

  it("uses an object body handed over by an importer", () => {
    const parsed = {
      ...parseCurl("curl -X POST https://api.example.com/u -H 'Content-Type: application/xml'"),
      data: { a: 1 },
    };
    const res = generateResponse(parsed, { ...BASE, needPojo: true, dataFormat: "xml" });
    expect(res.pojo_code).toContain("class UserService_Model");
  });

  it("sends a JSON body too large for a builder through Jackson", () => {
    const big = JSON.stringify({
      items: Array.from({ length: 600 }, (_, i) => ({ id: i, n: "x" })),
    });
    const res = gen(
      `curl -X POST https://api.example.com/u -H 'Content-Type: application/json' -d '${big}'`,
      { needPojo: true, useFluentApi: true }
    );
    expect(res.generated_code).toContain("readValue(requestBodyJson, UserService_Model.class)");
    expect(res.generated_code).toContain("import com.fasterxml.jackson.databind.ObjectMapper;");
  });
});

describe("method snippet dependencies", () => {
  it("adds the dependency list when no pom is asked for", () => {
    const res = gen("curl https://api.example.com/u", { option: "method" });
    expect(res.pom_dependencies).toContain("<artifactId>rest-assured</artifactId>");
    expect(res.pomXml).toBeUndefined();
  });
});

describe("javaValue", () => {
  const v = (text: string) => parseJsonExact(text);
  it.each([
    ["true", "String", '"true"'],
    ["12", "BigInteger", 'new java.math.BigInteger("12")'],
    ['"x"', "BigInteger", "null"],
    ["1.5", "BigDecimal", 'new java.math.BigDecimal("1.5")'],
    ['"x"', "BigDecimal", "null"],
    ["7", "Long", "7L"],
    ["7.5", "Integer", "null"],
    ["7", "Double", "7.0"],
    ['"x"', "Double", "null"],
    ["true", "Boolean", "true"],
    ["1", "Boolean", "null"],
    ["false", "Object", "false"],
    ["3000000000", "Object", "3000000000L"],
    [
      "123456789012345678901234567890",
      "Object",
      'new java.math.BigInteger("123456789012345678901234567890")',
    ],
    ["2.5", "Object", "2.5"],
    ['"s"', "Object", '"s"'],
    ['[1, "a"]', "Object", 'Arrays.asList(1, "a")'],
    ["null", "Object", "null"],
  ])("%s as %s", (text, type, expected) => {
    expect(javaValue(v(text), type)).toBe(expected);
  });

  it("gives null for an object in a mixed list", () => {
    expect(javaValue(new BodyObject(), "Object")).toBe("null");
  });
});

describe("Content-Type and body encoding as curl sends them", () => {
  const ENCODER = 'EncoderConfig.encoderConfig().defaultContentCharset("UTF-8")';
  it("stops REST Assured adding a charset to form, XML and other non-JSON types", () => {
    for (const curl of [
      "curl https://api.example.com/f -H 'Content-Type: application/x-www-form-urlencoded' -d 'a=1&b=2'",
      "curl -X PUT https://api.example.com/x -H 'Content-Type: application/xml' -d '<a>1</a>'",
      "curl https://api.example.com/t -H 'Content-Type: text/plain' -d 'héllo'",
    ]) {
      for (const useFluentApi of [false, true]) {
        const out = code(curl, { useFluentApi });
        expect(out).toContain(ENCODER);
        expect(out).toContain(".appendDefaultContentCharsetToContentTypeIfUndefined(false))");
        expect(out).toContain("import io.restassured.config.EncoderConfig;");
      }
    }
  });

  it("leaves JSON, multipart, a type with its own charset and a bodyless request alone", () => {
    for (const curl of [
      "curl https://api.example.com/j -H 'Content-Type: application/json' -d '{\"a\":1}'",
      "curl https://api.example.com/m -F 'name=x'",
      "curl https://api.example.com/c -H 'Content-Type: text/plain; charset=UTF-8' -d 'x'",
      "curl https://api.example.com/g",
    ])
      expect(code(curl)).not.toContain("EncoderConfig");
  });

  it("re-applies -k in a method snippet whose only config is the encoder", () => {
    const out = code(
      "curl -k https://api.example.com/x -H 'Content-Type: application/xml' -d '<a/>'",
      {
        option: "method",
      }
    );
    expect(out).toContain(ENCODER);
    expect(out).toContain(".sslConfig(SSLConfig.sslConfig().relaxedHTTPSValidation())");
  });
});

describe("XML responses", () => {
  it("leaves the XML assertion as a commented example, so a JSON or empty response does not fail the test", () => {
    const curl =
      "curl -X PUT https://api.example.com/x -H 'Content-Type: application/xml' -d '<a>1</a>'";
    for (const useFluentApi of [false, true]) {
      const out = code(curl, { useFluentApi });
      expect(out).toContain(
        '// Assert.assertNotNull(response.xmlPath().get(""), "XML response should not be null");'
      );
      expect(out).not.toMatch(/^\s*Assert\.assertNotNull\(.*xmlPath/m);
      expect(out).not.toContain("XmlPath xmlPath");
      expect(out).not.toContain("import io.restassured.path.xml.XmlPath;");
    }
  });
});
