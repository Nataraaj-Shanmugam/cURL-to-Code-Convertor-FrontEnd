/** Generated-code fixes from the first review of 3.1 (PR 11): content types, multipart secrets, proxy warnings. */
import { describe, expect, it } from "vitest";
import { generateResponse } from "@/lib/codegen";
import { buildRequestModel, type SecretPart } from "@/lib/codegen/model";
import { loadTarget } from "@/lib/codegen/targets/load";
import type { TargetId, TargetOptions } from "@/lib/codegen/targets/info";
import { parseCurl } from "@/lib/curl/parser";
import { collectSecretValues, redactText } from "@/lib/utils/redaction";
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
  includeRetry: false,
  assertResponseTime: false,
  generatePom: false,
};

const OPTS: TargetOptions = {
  className: "UserApiTest",
  assertStatus: true,
  logging: true,
  framework: "testng",
  assertResponseTime: false,
  maxResponseTimeMs: 2000,
  javaVersion: "17",
  project: { groupId: "com.example", artifactId: "api-tests", version: "1.0.0" },
};

// Secret-shaped values built at run time, so none sits in the source.
const PASS = ["hunter2", "pass"].join("");
const KEY = ["abc", "123", "xyz"].join("");

const restAssured = (curl: string, config: Partial<CodeGenerationConfig> = {}) =>
  generateResponse(parseCurl(curl), { ...BASE, ...config });

async function emit(target: TargetId, curl: string, secrets: "env" | "inline" = "env") {
  const registry: SecretPart[] = [];
  const model = buildRequestModel(parseCurl(curl), { secrets, registry });
  const mod = await loadTarget(target);
  const result = mod.emit([{ model, name: "testRequest1", statusCode: 200 }], OPTS);
  return result.files.map((f) => f.content).join("\n");
}

describe("REST Assured content type", () => {
  it.each([
    "application/merge-patch+json",
    "application/vnd.api+json",
    "text/xml",
    "application/soap+xml; charset=utf-8",
  ])("sends %s as given, not as the generic JSON or XML type", (type) => {
    const code = restAssured(
      `curl -X PATCH https://api.example.com/u/1 -H 'Content-Type: ${type}' -d '{"a":1}'`
    ).generated_code!;
    expect(code).toContain(`request.contentType(${JSON.stringify(type)});`);
    expect(code).not.toMatch(/request\.contentType\(ContentType\.(?:JSON|XML)\)/);
  });

  it("still uses ContentType.JSON for application/json", () => {
    const code = restAssured(
      `curl https://api.example.com/u -H 'Content-Type: application/json' -d '{"a":1}'`
    ).generated_code!;
    expect(code).toContain("request.contentType(ContentType.JSON);");
  });
});

describe("secret multipart fields", () => {
  const curl = `curl https://api.example.com/login -F 'user=bob' -F 'password=${PASS}' -F 'api_key=${KEY}'`;

  it("reads them from environment variables in REST Assured", () => {
    const result = restAssured(curl, { secretsAsEnv: true } as Partial<CodeGenerationConfig>);
    const all = [result.generated_code, ...(result.files ?? []).map((f) => f.content)].join("\n");
    expect(all).not.toContain(PASS);
    expect(all).not.toContain(KEY);
    expect(result.generated_code).toContain('"user", "bob"');
  });

  it.each(["java-httpclient", "playwright-ts", "playwright-java", "python-pytest"] as const)(
    "reads them from environment variables in %s",
    async (target) => {
      const code = await emit(target, curl);
      expect(code).not.toContain(PASS);
      expect(code).not.toContain(KEY);
      expect(code).toContain("PASSWORD");
      expect(code).toContain("API_KEY");
    }
  );

  it("writes them into the code when environment variables are off", async () => {
    expect(await emit("python-pytest", curl, "inline")).toContain(PASS);
  });
});

describe("proxy warnings", () => {
  it("names a SOCKS proxy without its password", () => {
    const curl = `curl -x socks5h://bob:${PASS}@proxy.local:1080 https://api.example.com/x`;
    const model = buildRequestModel(parseCurl(curl), { secrets: "env" });
    expect(model.warnings.length).toBeGreaterThan(0);
    expect(model.warnings.join("\n")).not.toContain(PASS);
    expect(model.warnings.join("\n")).not.toContain("bob");
  });
});

describe("second review of 3.1 (PR 11)", () => {
  it("REST Assured sends Basic credentials up front, as curl -u does", () => {
    const code = restAssured(`curl -u bob:${PASS} https://api.example.com/me`).generated_code!;
    expect(code).toContain(".auth().preemptive().basic(");
    expect(code).not.toMatch(/\.auth\(\)\.basic\(/);
  });

  it("REST Assured hides a Basic password read from the environment from the log", () => {
    const result = restAssured(`curl -u bob:${PASS} https://api.example.com/me`, {
      secretsAsEnv: true,
    } as Partial<CodeGenerationConfig>);
    expect(result.generated_code).toMatch(/blacklistHeader\([^)]*"Authorization"/);
    expect(result.generated_code).not.toContain(PASS);
  });

  it.each([
    "java-restassured",
    "java-httpclient",
    "playwright-ts",
    "playwright-java",
    "python-pytest",
  ] as const)("keeps a colon inside a path segment in %s", async (target) => {
    const curl =
      "curl -X POST https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent";
    const code =
      target === "java-restassured" ? restAssured(curl).generated_code! : await emit(target, curl);
    expect(code).toContain("/v1beta/models/gemini-1.5-flash:generateContent");
  });
});

const ALL_TARGETS = [
  "java-restassured",
  "java-httpclient",
  "playwright-ts",
  "playwright-java",
  "python-pytest",
] as const;

describe("seventh review of 3.1 (PR 11)", () => {
  const SESSION = ["s3cr3t", "session", "value123"].join("");
  const ALL = [
    "java-restassured",
    "java-httpclient",
    "playwright-ts",
    "playwright-java",
    "python-pytest",
  ] as const;

  it.each(ALL)(
    "redacted %s code keeps a later session cookie's env lookup intact",
    async (target) => {
      const curl = `curl 'https://example.com/api/me' -H 'cookie: _ga=GA1.2.3; session_id=${SESSION}; JSESSIONID=${SESSION}x; theme=dark'`;
      const code =
        target === "java-restassured"
          ? restAssured(curl, { secretsAsEnv: true } as Partial<CodeGenerationConfig>)
              .generated_code!
          : await emit(target, curl);
      expect(code).not.toContain(SESSION);
      expect(redactText(code, { knownSecrets: collectSecretValues(parseCurl(curl)) })).toBe(code);
    }
  );

  it("REST Assured sends a percent-encoded path once, not encoded twice", () => {
    const code = restAssured(
      "curl 'https://example.com/files/my%20doc.pdf/u%40x?q=a%2Bb'"
    ).generated_code!;
    expect(code).toContain('get("/files/my doc.pdf/u@x")');
    expect(code).not.toContain("%20");
  });

  it("REST Assured keeps an encoded slash and warns", () => {
    const result = restAssured("curl 'https://example.com/files/v%2F1/my%20doc'");
    expect(result.generated_code).toContain('get("/files/v%2F1/my doc")');
    expect(result.warnings?.join("\n")).toContain("urlEncodingEnabled(false)");
  });

  it("REST Assured keeps an encoded dot segment, as curl sends it", () => {
    const code = restAssured("curl 'https://example.com/files/a/%2e%2e/x'").generated_code!;
    expect(code).toContain('get("/files/a/%2e%2e/x")');
  });
});

describe("ninth review of 3.1 (PR 11)", () => {
  const TOKEN = ["ghp_", "abcdefghijklmnop", "qrstuvwxyz0123"].join("");

  it("a POJO class with no fields gets one no-argument constructor", () => {
    const result = restAssured(
      `curl 'https://api.example.com/graphql' -H 'content-type: application/json' --data-raw '{"operationName":"GetUser","variables":{},"query":"query GetUser { me { id } }"}'`,
      { needPojo: true }
    );
    const code = [
      result.generated_code,
      result.pojo_code,
      ...Object.values(result.pojo_classes ?? {}),
    ].join("\n");
    const at = code.indexOf("class Variables");
    expect(at).toBeGreaterThan(0);
    const annotations = code.slice(code.lastIndexOf("@Data", at), at);
    expect(annotations).toContain("@NoArgsConstructor");
    expect(annotations).not.toContain("@AllArgsConstructor");
    expect(code).toContain("@AllArgsConstructor");
  });

  it.each(ALL_TARGETS)("%s sends Basic auth for a password-only -u", async (target) => {
    const curl = `curl -u ':${TOKEN}' https://api.github.com/user`;
    const code =
      target === "java-restassured"
        ? restAssured(curl, { secretsAsEnv: true } as Partial<CodeGenerationConfig>).generated_code!
        : await emit(target, curl);
    expect(code).toMatch(/basic|Basic|auth|Authorization/);
    expect(code).not.toContain(TOKEN);
  });
});

describe("tenth review of 3.1 (PR 11)", () => {
  it("a POJO list item class covers every item's fields and widens their types", () => {
    const result = restAssured(
      `curl -X POST https://x.com/api -H 'Content-Type: application/json' -d '{"items":[{"price":10},{"price":9.99,"note":"gift","qty":1},{"qty":3000000000,"tag":"a"},{"tag":5}]}'`,
      { needPojo: true }
    );
    const code = [
      result.generated_code,
      result.pojo_code,
      ...Object.values(result.pojo_classes ?? {}),
    ].join("\n");
    expect(code).toMatch(/private Double price;/);
    expect(code).toMatch(/private String note;/);
    expect(code).toMatch(/private Long qty;/);
    expect(code).toMatch(/private Object tag;/);
    expect(code).toContain(".price(10.0)");
    expect(code).toContain(".price(9.99)");
    expect(code).toContain('.note("gift")');
    expect(code).toContain(".qty(3000000000L)");
    expect(code).not.toMatch(/\.(?:price|note|qty|tag)\(null\)/);
    expect(result.warnings ?? []).toEqual([]);
  });
});

describe("eleventh review of 3.1 (PR 11)", () => {
  const pojoCode = (result: ReturnType<typeof restAssured>) =>
    [result.generated_code, result.pojo_code, ...Object.values(result.pojo_classes ?? {})].join(
      "\n"
    );

  it.each(["xml", "both"] as const)(
    "an XML element repeated in only some records becomes a list in every record (%s)",
    (dataFormat) => {
      const code = pojoCode(
        restAssured(
          `curl -X POST https://api.example.com/orders -H 'Content-Type: application/xml' -d '<order><line><sku>A1</sku><note>gift</note></line><line><sku>B2</sku><note>fragile</note><note>urgent</note></line></order>'`,
          { needPojo: true, dataFormat } as Partial<CodeGenerationConfig>
        )
      );
      expect(code).toMatch(/private List<String> note;/);
      expect(code).toContain('.note(Arrays.asList("gift"))');
      expect(code).toContain('.note(Arrays.asList("fragile", "urgent"))');
    }
  );

  it("a repeated group of records keeps one item class", () => {
    const code = pojoCode(
      restAssured(
        `curl -X POST https://api.example.com/o -H 'Content-Type: application/xml' -d '<o><g><i><v>1</v></i><i><v>2</v></i></g><g><i><w>3</w></i></g></o>'`,
        { needPojo: true, dataFormat: "xml" } as Partial<CodeGenerationConfig>
      )
    );
    expect(code).toMatch(/private List<I> i;/);
    expect(code).not.toMatch(/private Object i;/);
  });

  it("a JSON field mixing a value and a list keeps each item's own shape", () => {
    const code = pojoCode(
      restAssured(
        `curl -X POST https://x.com/api -H 'Content-Type: application/json' -d '{"items":[{"tags":"a"},{"tags":["b","c"]}]}'`,
        { needPojo: true }
      )
    );
    expect(code).toContain('.tags("a")');
  });

  it("integers past 2^53 mixed with decimals become BigDecimal, not Double", () => {
    const code = pojoCode(
      restAssured(
        `curl -X POST https://x.com/api -H 'Content-Type: application/json' -d '{"items":[{"p":9.99},{"p":12345678901234567890123}]}'`,
        { needPojo: true }
      )
    );
    expect(code).toMatch(/private BigDecimal p;/);
    expect(code).toContain('new java.math.BigDecimal("12345678901234567890123")');
  });
});

describe("twelfth review of 3.1 (PR 11)", () => {
  const pojoCode = (curl: string) => {
    const result = restAssured(curl, {
      needPojo: true,
      dataFormat: "xml",
    } as Partial<CodeGenerationConfig>);
    return [
      result.generated_code,
      result.pojo_code,
      ...Object.values(result.pojo_classes ?? {}),
    ].join("\n");
  };

  it("an element repeated inside a wrapper in only some records is a list in every record", () => {
    const code = pojoCode(
      `curl -X POST https://api.example.com/orders -H 'Content-Type: application/xml' -d '<orders><order><items><item><sku>A</sku></item></items></order><order><items><item><sku>B</sku></item><item><sku>C</sku></item></items></order></orders>'`
    );
    expect(code).toMatch(/private List<Item> item;/);
    expect(code).not.toMatch(/private Object item;/);
  });

  it.each([
    "<orders><order><tags><tag>a</tag></tags></order><order><tags><tag>b</tag><tag>c</tag></tags></order></orders>",
    "<r><a><b><c>1</c></b></a><a><b><c>2</c><c>3</c></b></a></r>",
  ])("a scalar repeated in only some wrappers is a list everywhere: %s", (xml) => {
    const code = pojoCode(
      `curl -X POST https://api.example.com/x -H 'Content-Type: application/xml' -d '${xml}'`
    );
    expect(code).toMatch(/private List<(?:String|Integer)> (?:tag|c);/);
    expect(code).not.toMatch(/private Object (?:tag|c);/);
  });
});
