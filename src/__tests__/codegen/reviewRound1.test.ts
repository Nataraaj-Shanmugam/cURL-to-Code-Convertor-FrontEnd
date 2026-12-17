/** Generated-code fixes from the first review of 3.1 (PR 11): content types, multipart secrets, proxy warnings. */
import { describe, expect, it } from "vitest";
import { generateResponse } from "@/lib/codegen";
import { buildRequestModel, type SecretPart } from "@/lib/codegen/model";
import { loadTarget } from "@/lib/codegen/targets/load";
import type { TargetId, TargetOptions } from "@/lib/codegen/targets/info";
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
