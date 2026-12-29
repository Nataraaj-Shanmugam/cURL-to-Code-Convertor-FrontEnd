/**
 * The four new targets. CI compiles and runs their output against a mock server (scripts/targets); these tests
 * pin the shape of the code and cover the options and curl features the mock-server cases do not.
 */
import { describe, expect, it } from "vitest";
import { buildRequestModel, type SecretPart } from "@/lib/codegen/model";
import {
  DEFAULT_TARGET,
  TARGETS,
  isTargetId,
  targetInfo,
  usesJavaFramework,
  type TargetId,
  type TargetOptions,
  type TestCase,
} from "@/lib/codegen/targets/info";
import { loadTarget } from "@/lib/codegen/targets/load";
import { literal, requestContentType, snakeCase } from "@/lib/codegen/targets/common";
import { parseCurl } from "@/lib/curl/parser";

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

// A token-shaped value built at run time, so no secret-looking literal sits in the source.
const TOKEN = ["tok", "abc", "123"].join("_");

function cases(curls: string[], secrets: "env" | "inline" = "env"): TestCase[] {
  const registry: SecretPart[] = [];
  return curls.map((curl, i) => ({
    model: buildRequestModel(parseCurl(curl), { secrets, registry }),
    name: `testRequest${i + 1}`,
    statusCode: 200,
    ...(curls.length > 1 ? { title: `Request ${i + 1}` } : {}),
  }));
}

async function emit(
  target: TargetId,
  curls: string | string[],
  opts: Partial<TargetOptions> = {},
  secrets: "env" | "inline" = "env"
) {
  const mod = await loadTarget(target);
  const result = mod.emit(cases(Array.isArray(curls) ? curls : [curls], secrets), {
    ...OPTS,
    ...opts,
  });
  const code = result.files.find((f) => f.tab === "test")!.content;
  const file = (name: string) => result.files.find((f) => f.name === name)?.content;
  return { ...result, code, file };
}

describe("target list", () => {
  it("names five targets with REST Assured first and the default", () => {
    expect(TARGETS.map((t) => t.id)).toEqual([
      "java-restassured",
      "java-httpclient",
      "playwright-ts",
      "playwright-java",
      "python-pytest",
    ]);
    expect(DEFAULT_TARGET).toBe("java-restassured");
    expect(targetInfo("python-pytest").language).toBe("python");
    expect(isTargetId("playwright-ts")).toBe(true);
    expect(isTargetId("cobol")).toBe(false);
    expect(usesJavaFramework("playwright-java")).toBe(true);
    expect(usesJavaFramework("playwright-ts")).toBe(false);
  });

  it("does not load a module for REST Assured, which has its own generator", async () => {
    await expect(loadTarget("java-restassured")).rejects.toThrow();
  });
});

describe("shared helpers", () => {
  it("picks the request's Content-Type", () => {
    const ct = (curl: string) =>
      requestContentType(buildRequestModel(parseCurl(curl), { secrets: "env" }));
    expect(ct("curl https://a.io")).toBeNull();
    expect(ct("curl https://a.io -F a=1")).toBeNull();
    expect(ct("curl https://a.io -d a=1")).toBe("application/x-www-form-urlencoded");
    expect(ct("curl https://a.io -d '<a/>'")).toBe("application/xml");
    expect(ct(`curl https://a.io -H 'Content-Type: text/plain' -d hi`)).toBe("text/plain");
    // No header: JSON only for a JSON body, otherwise what curl sends for -d.
    expect(ct(`curl https://a.io -d '{"a":1}'`)).toBe("application/json");
    expect(ct("curl https://a.io -d 'plain text'")).toBe("application/x-www-form-urlencoded");
    expect(ct("curl https://a.io -d @order.json")).toBe("application/json");
    expect(ct("curl https://a.io -d @order.XML")).toBe("application/xml");
    expect(ct("curl https://a.io -d @data.csv")).toBe("application/x-www-form-urlencoded");
    expect(ct("curl https://a.io -d @a.json -d @b.csv")).toBe("application/x-www-form-urlencoded");
  });

  it("writes snake_case names", () => {
    expect(snakeCase("UserAPITest")).toBe("user_api_test");
    expect(snakeCase("testGetUser")).toBe("test_get_user");
    expect(snakeCase("--x y--")).toBe("x_y");
  });

  it("prints a literal with empty containers and long arrays on several lines", () => {
    const syntax = {
      string: (s: string) => JSON.stringify(s),
      key: (s: string) => JSON.stringify(s),
      null: "null",
      bool: String,
      step: "  ",
    };
    expect(literal([], "", syntax)).toBe("[]");
    const long = Array.from({ length: 30 }, (_, i) => `item${i}`);
    expect(literal(long, "", syntax).split("\n").length).toBe(32);
  });
});

describe("Java · HttpClient", () => {
  it("writes a TestNG class, pom.xml and testng.xml", async () => {
    const r = await emit(
      "java-httpclient",
      `curl https://api.example.com/users/{id}?q=a%20b -H 'Accept: application/json'`
    );
    expect(r.code).toContain("public class UserApiTest {");
    expect(r.code).toContain("import org.testng.annotations.Test;");
    expect(r.code).toContain('String id = "idValue";  // Replace with actual value');
    expect(r.code).toContain('setting("BASE_URL", "https://api.example.com") + "/users/" + id + "?q=a%20b"');
    expect(r.code).toContain("Assert.assertEquals(response.statusCode(), 200");
    expect(r.files.map((f) => f.name)).toEqual(["UserApiTest.java", "pom.xml", "testng.xml"]);
    expect(r.file("pom.xml")).toContain("<artifactId>testng</artifactId>");
  });

  it("writes JUnit 5 with Java 11 at least, secrets from the environment, and no logging", async () => {
    const r = await emit(
      "java-httpclient",
      `curl 'https://api.example.com/items?api_key=${TOKEN}' -H 'Authorization: Bearer ${TOKEN}'`,
      { framework: "junit5", javaVersion: "8", logging: false, assertStatus: false }
    );
    expect(r.code).toContain("import org.junit.jupiter.api.Test;");
    expect(r.code).not.toContain("Assertions");
    expect(r.code).not.toContain(TOKEN);
    expect(r.code).toContain('enc(env("API_KEY"))');
    expect(r.code).toContain('"Bearer " + env("API_TOKEN")');
    expect(r.code).not.toContain("System.out.println");
    expect(r.warnings.join(" ")).toMatch(/Java 11/);
    expect(r.file(".env.example")).toContain("API_TOKEN=");
    expect(r.file("testng.xml")).toBeUndefined();
  });

  it("handles proxy, -k, timeouts, redirects, auth and restricted headers", async () => {
    const r = await emit(
      "java-httpclient",
      `curl -k -L --max-redirs 3 --connect-timeout 2 -m 5 -x http://bob:secret@proxy:8080 -u alice:pw -H 'Host: other' https://a.io/x`,
      { assertResponseTime: true }
    );
    expect(r.code).toContain("HttpClient.Redirect.NORMAL");
    expect(r.code).toContain("insecureSslContext()");
    expect(r.code).toContain("jdk.httpclient.redirects.retrylimit");
    expect(r.code).toContain("connectTimeout(Duration.ofMillis(2000))");
    expect(r.code).toContain(".timeout(Duration.ofMillis(5000))");
    expect(r.code).toContain("ProxySelector.of");
    expect(r.code).toContain('"Basic " + Base64');
    expect(r.code).toContain("System.nanoTime()");
    expect(r.warnings.join(" ")).toMatch(/Host/);
  });

  it("sets one redirect limit for the class, with curl's default for -L", async () => {
    const limit = (code: string) => /redirects\.retrylimit", "(\d+)"/.exec(code)?.[1] ?? "none";
    expect(limit((await emit("java-httpclient", "curl https://a.io")).code)).toBe("none");
    expect(limit((await emit("java-httpclient", "curl -L https://a.io")).code)).toBe("50");
    expect(limit((await emit("java-httpclient", "curl -L --max-redirs 5 https://a.io")).code)).toBe(
      "none"
    );
    const mixed = await emit("java-httpclient", [
      "curl -L --max-redirs 1 https://a.io/a",
      "curl -L https://a.io/b",
    ]);
    expect(limit(mixed.code)).toBe("50");
    expect(mixed.warnings.join(" ")).toMatch(/different numbers of redirects \(1, 50\)/);
  });

  it("warns about digest auth and reads bodies from files and multipart parts", async () => {
    const odd = await emit("java-httpclient", "curl 'https://a.io/a|b/[c]/100%/%20?q=x|y'");
    expect(odd.code).toContain('setting("BASE_URL", "https://a.io") + "/a%7Cb/%5Bc%5D/100%25/%20?q=x%7Cy"');
    const digest = await emit("java-httpclient", "curl --digest -u a:b https://a.io");
    expect(digest.warnings.join(" ")).toMatch(/digest/);
    const file = await emit("java-httpclient", "curl https://a.io -d @body.json");
    expect(file.code).toContain('ofFile(Path.of("body.json"))');
    const mixed = await emit("java-httpclient", "curl https://a.io -d 'a=1' -d @rest.txt");
    expect(mixed.code).toContain('Files.readString(Path.of("rest.txt"))');
    const multi = await emit(
      "java-httpclient",
      "curl https://a.io -F name=x -F 'doc=@a.pdf;type=application/pdf'"
    );
    expect(multi.code).toContain("addPart(");
    expect(multi.code).toContain('"a.pdf"');
  });
});

describe("Playwright · TypeScript", () => {
  it("writes a spec with the request fixture and a package.json", async () => {
    const r = await emit(
      "playwright-ts",
      `curl https://a.io/users/{userId} -H 'X-A: 1' -d '{"n":1,"ok":true,"tags":["a"]}'`
    );
    expect(r.code).toContain(
      'import { test, expect, type APIRequestContext, type APIResponse } from "@playwright/test";'
    );
    expect(r.code).toContain('test.describe("UserApiTest", () => {');
    expect(r.code).toContain("async ({ request }) =>");
    expect(r.code).toContain('const userId = "userIdValue";');
    expect(r.code).toContain('setting("BASE_URL", "https://a.io") + `/users/${userId}`');
    expect(r.code).toContain("data: {");
    expect(r.code).toContain("maxRedirects: 0");
    expect(r.files.map((f) => f.name)).toEqual([
      "user-api-test.spec.ts",
      "package.json",
      "playwright.config.ts",
      "hide-secrets.ts",
    ]);
    expect(JSON.parse(r.file("package.json")!).devDependencies["@playwright/test"]).toMatch(
      /^\^1\./
    );
  });

  it("keeps a __proto__ key in a JSON body as a key", async () => {
    const r = await emit(
      "playwright-ts",
      `curl https://a.io -d '{"__proto__":{"admin":true},"a":1}'`
    );
    expect(r.code).toContain('["__proto__"]: {');
    expect(r.code).not.toMatch(/[^"[]__proto__:/);
  });

  it("uses a proxied context, URLSearchParams for repeated names, files and a response-time check", async () => {
    const r = await emit(
      "playwright-ts",
      "curl -k -L --max-redirs 2 -m 3 --connect-timeout 1 -x http://u:p@proxy:3128 'https://a.io?t=1&t=2' -d @x.bin",
      { assertResponseTime: true }
    );
    expect(r.code).toContain("async ({ playwright }) =>");
    expect(r.code).toContain("playwright.request.newContext({ proxy:");
    // The context is disposed even when an assertion fails.
    expect(r.code).toMatch(
      /newContext\(\{ proxy: [^\n]*\n\n {4}try \{\n[\s\S]*toBeLessThan\(2000\);\n {4}\} finally \{\n {6}await request\.dispose\(\);\n {4}\}\n {2}\}\);/
    );
    expect(r.code).toContain("      const response = await send(request, ");
    expect(r.code).toContain("new URLSearchParams([");
    expect(r.code).toContain('readFileSync("x.bin")');
    expect(r.code).toContain("ignoreHTTPSErrors: true");
    expect(r.code).toContain("maxRedirects: 2");
    expect(r.code).toContain("timeout: 3000");
    expect(r.code).toContain("toBeLessThan(2000)");
    expect(r.warnings.join(" ")).toMatch(/connect-timeout/);
  });

  it("writes Basic auth, multipart, form text and an env() helper; warns about NTLM", async () => {
    const basic = await emit("playwright-ts", "curl -u alice:pw https://a.io");
    expect(basic.code).toContain('Buffer.from("alice:" + env("API_PASSWORD"))');
    expect(basic.code).toContain("function env(name: string)");
    const multi = await emit(
      "playwright-ts",
      "curl https://a.io -F 'a=1;type=text/plain' -F f=@dir/p.png"
    );
    expect(multi.code).toContain("multipart: {");
    expect(multi.code).toContain('name: "p.png"');
    expect(multi.warnings.join(" ")).toMatch(/;type=/);
    const form = await emit("playwright-ts", "curl https://a.io -d 'a=1&b=2'");
    expect(form.code).toContain('data: "a=1&b=2"');
    const ntlm = await emit("playwright-ts", "curl --ntlm -u a:b https://a.io");
    expect(ntlm.warnings.join(" ")).toMatch(/ntlm/);
    const concat = await emit("playwright-ts", "curl https://a.io -d 'x' -d @y.txt");
    expect(concat.code).toContain('readFileSync("y.txt", "utf8")');
  });

  it("prefixes each warning with the test's title when there are several", async () => {
    const r = await emit("playwright-ts", ["curl --ntlm -u a:b https://a.io", "curl https://b.io"]);
    expect(r.warnings[0]).toMatch(/^Request 1: /);
    expect(r.code).toContain("// Request 1");
  });
});

describe("Playwright · Java", () => {
  it("closes the request options on the last option, whatever it is", async () => {
    // A multi-line multipart option last (-L, no limits): the ");" goes after its final line.
    const multipart = await emit(
      "playwright-java",
      "curl -L https://a.io/up -F name=x -F file=@a.png"
    );
    expect(multipart.code).toContain('Paths.get("a.png"))))));\n');
    // " //" inside a string is not taken for a comment.
    const slashes = await emit(
      "playwright-java",
      `curl -L https://a.io -d '{"note":"see // here"}'`
    );
    expect(slashes.code).toContain('see // here\\"}"));');
    // An option with a comment closes before the comment.
    const timed = await emit("playwright-java", "curl https://a.io -m 5");
    expect(timed.code).toContain(".setTimeout(5000));  // --max-time");
    expect(timed.code).toContain(".setMaxRedirects(0)  // curl follows redirects only with -L");
  });

  it("keeps a path parameter's own name when it is a valid Java name", async () => {
    const r = await emit("playwright-java", "curl https://a.io/{userId}/{class}/{user-id}");
    expect(r.code).toContain('String userId = "userIdValue";');
    expect(r.code).toContain('String class_ = "classValue";');
    expect(r.code).toContain('String userId2 = "user-idValue";');
  });

  it("creates Playwright once per class and a request context per test", async () => {
    const r = await emit(
      "playwright-java",
      "curl https://a.io/users/{id}?a=1 -H 'Accept: text/plain'"
    );
    expect(r.code).toContain("@BeforeClass");
    expect(r.code).toContain("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD");
    expect(r.code).toContain("playwright.request().newContext();");
    expect(r.code).toContain('.setQueryParam("a", "1")');
    expect(r.code).toContain("request.dispose();");
    expect(r.code).toContain(".setMaxRedirects(0));  // curl follows redirects only with -L");
    expect(r.file("pom.xml")).toContain("<artifactId>playwright</artifactId>");
    expect(r.file("testng.xml")).toBeDefined();
  });

  it("writes JUnit 5 static hooks, a repeated query in the URL, and context options", async () => {
    const r = await emit(
      "playwright-java",
      `curl -k -L --max-redirs 4 -m 9 --connect-timeout 1 -x http://u:p@px:1 'https://a.io/q?t=1&t=${TOKEN}&t=x%20y' -u me:pw`,
      { framework: "junit5", assertResponseTime: true }
    );
    expect(r.code).toContain("@BeforeAll");
    expect(r.code).toContain("static void setUp()");
    expect(r.code).toContain("new APIRequest.NewContextOptions()");
    expect(r.code).toContain(".setIgnoreHTTPSErrors(true)");
    expect(r.code).toContain('.setProxy(new Proxy("http://px:1").setUsername("u")');
    expect(r.code).toContain('setting("BASE_URL", "https://a.io") + "/q?t=1&t=');
    expect(r.code).toContain("t=x%20y");
    expect(r.code).toContain('"Basic " + Base64');
    expect(r.code).toContain(".setMaxRedirects(4)");
    expect(r.code).toContain(".setTimeout(9000)");
    expect(r.code).toContain("Assertions.assertTrue(elapsedMs < 2000");
    expect(r.warnings.join(" ")).toMatch(/connect-timeout/);
  });

  it("encodes a secret in a repeated query at run time with a Java 8 helper", async () => {
    const r = await emit("playwright-java", `curl 'https://a.io?api_key=${TOKEN}&api_key=2'`);
    expect(r.code).toContain('enc(env("API_KEY"))');
    expect(r.code).toContain('URLEncoder.encode(value, "UTF-8")');
    expect(r.code).not.toContain(TOKEN);
  });

  it("writes multipart and file bodies, and warns about digest auth", async () => {
    const multi = await emit(
      "playwright-java",
      "curl https://a.io -F 'a=1;type=text/plain' -F f=@x/y.csv"
    );
    expect(multi.code).toContain("FormData.create()");
    expect(multi.code).toContain('new FilePayload("y.csv", "application/octet-stream"');
    const one = await emit("playwright-java", "curl https://a.io -d @b.json");
    expect(one.code).toContain('.setData(Files.readAllBytes(Paths.get("b.json")))');
    const two = await emit("playwright-java", "curl https://a.io -d a -d @b.txt");
    expect(two.code).toContain("new String(Files.readAllBytes");
    const text = await emit("playwright-java", `curl https://a.io -d '{"a":1}'`, {
      logging: false,
    });
    expect(text.code).toContain('.setData("{\\"a\\":1}")');
    expect(text.code).not.toContain("System.out");
    const digest = await emit("playwright-java", "curl --digest -u a:b https://a.io");
    expect(digest.warnings.join(" ")).toMatch(/digest/);
  });
});

// What the reports hold is proved by running the projects against dead hosts (scripts/targets/leaks.ts, in CI).
describe("a request that gets no answer", () => {
  const curls = [`curl https://a.io/x -H 'Authorization: Bearer ${TOKEN}'`, "curl https://a.io/y"];

  it("fails with the reason only in Playwright TypeScript, and its raw error is cut first", async () => {
    const r = await emit("playwright-ts", curls);
    expect(r.code.match(/request\.fetch\(/g)).toHaveLength(1);
    expect(r.code.match(/await send\(request, /g)).toHaveLength(2);
    expect(r.code).toContain('.split("Call log:")[0]');
    // The reporter that cleans the errors has to run before any other.
    expect(r.file("playwright.config.ts")).toMatch(/reporter: \[\["\.\/hide-secrets\.ts"\], /);
    expect(r.file("hide-secrets.ts")).toContain("onStepEnd");
  });

  it.each(["testng", "junit5"] as const)(
    "fails with the reason only in Playwright Java (%s)",
    async (framework) => {
      const r = await emit("playwright-java", curls, { framework });
      expect(r.code.match(/request\.fetch\(/g)).toHaveLength(1);
      expect(r.code.match(/APIResponse response = send\(request, url, /g)).toHaveLength(2);
      expect(r.code).toContain("import com.microsoft.playwright.PlaywrightException;");
      expect(r.code).not.toMatch(/AssertionError\([^;]*, e\)/); // no cause: it holds the headers
    }
  );

  it("fails without a traceback in pytest", async () => {
    const r = await emit("python-pytest", curls);
    expect(r.code).toContain("import pytest\nimport requests\n");
    expect(r.code.match(/response = send\(/g)).toHaveLength(2);
    expect(r.code).toContain("pytrace=False");
    expect(r.code).toContain("options.clear()");
  });

  it("keeps a path parameter named send from hiding the helper", async () => {
    const url = "curl https://a.io/{send}/{pytest}";
    expect((await emit("playwright-ts", url)).code).toContain("const send2 =");
    const py = (await emit("python-pytest", url)).code;
    expect(py).toContain("send_2 =");
    expect(py).toContain("pytest_2 =");
  });
});

describe("Python · pytest", () => {
  it("sends a text body as UTF-8 bytes, as curl does (a str goes out Latin-1)", async () => {
    const r = await emit(
      "python-pytest",
      "curl -X PUT https://a.io/x -H 'Content-Type: text/plain' -d 'héllo ✓'"
    );
    expect(r.code).toContain('data="héllo ✓".encode("utf-8"),');
  });

  it("reads a secret from .env when the environment has none, like every target", async () => {
    const r = await emit("python-pytest", `curl https://a.io -H 'Authorization: Bearer ${TOKEN}'`);
    expect(r.code).toContain("value = os.environ.get(name) or _dot_env().get(name)");
    expect(r.code).toContain('path.read_text(encoding="utf-8-sig")');
    expect(r.code).toContain("from pathlib import Path");
  });

  it("writes a test module and requirements.txt", async () => {
    const r = await emit(
      "python-pytest",
      `curl https://a.io/users/{class}?a=1 -H 'Accept: application/json' -d '{"n":1,"ok":false,"x":null}'`
    );
    expect(r.code).toContain("import requests");
    expect(r.code).toContain("def test_request1():");
    expect(r.code).toContain('param_class = "classValue"  # Replace with actual value');
    expect(r.code).toContain('url = setting("BASE_URL", "https://a.io") + "/users/" + param_class');
    expect(r.code).toContain('params={\n            "a": "1",');
    expect(r.code).toContain('"ok": False');
    expect(r.code).toContain('"x": None');
    expect(r.code).toContain("allow_redirects=False");
    expect(r.code).toContain("timeout=30");
    expect(r.code).toContain('assert response.status_code == 200, "Unexpected status code"');
    expect(r.files.map((f) => f.name)).toEqual(["test_user_api_test.py", "requirements.txt"]);
    expect(r.file("requirements.txt")).toContain("requests");
  });

  it("covers secrets, proxy, -k, timeouts, redirects, digest auth and timing", async () => {
    const r = await emit(
      "python-pytest",
      `curl -k -L --max-redirs 5 --connect-timeout 1.5 -m 10 -x http://bob:${TOKEN}@px:8080 --digest -u me:pw 'https://a.io?t=1&t=2' -H 'Authorization2: x'`,
      { assertResponseTime: true }
    );
    expect(r.code).toContain("import os");
    expect(r.code).toContain("import time");
    expect(r.code).toContain("from urllib.parse import quote");
    expect(r.code).toContain("import urllib3");
    expect(r.code).toContain("from requests.auth import HTTPDigestAuth");
    expect(r.code).toContain("urllib3.disable_warnings");
    expect(r.code).toContain('params=[\n            ("t", "1"),');
    expect(r.code).toContain("session.max_redirects = 5");
    expect(r.code).toContain("response = send(\n        session.request,\n        \"GET\",");
    expect(r.code).toContain("verify=False");
    expect(r.code).toContain("timeout=(1.5, 10)");
    expect(r.code).toContain('quote(env("PROXY_PASSWORD"), safe="")');
    expect(r.code).toContain('auth=HTTPDigestAuth("me", env("API_PASSWORD"))');
    expect(r.code).toContain("elapsed_ms < 2000");
    expect(r.code).not.toContain(TOKEN);
    expect(r.warnings.join(" ")).toMatch(/read timeout/);
  });

  it("writes basic auth, multipart, file and form bodies, and keeps exact decimals as text", async () => {
    const basic = await emit("python-pytest", "curl -u a:b https://a.io", {}, "inline");
    expect(basic.code).toContain('auth=("a", "b")');
    expect(basic.code).not.toContain("def env(");
    const multi = await emit(
      "python-pytest",
      "curl https://a.io -F 'a=1;type=text/plain' -F f=@d/p.png"
    );
    expect(multi.code).toContain('("a", (None, "1", "text/plain"))');
    expect(multi.code).toContain(
      '("f", ("p.png", Path("d/p.png").read_bytes(), "application/octet-stream"))'
    );
    const file = await emit("python-pytest", "curl https://a.io -d @b.json");
    expect(file.code).toContain('data=Path("b.json").read_bytes()');
    const two = await emit("python-pytest", "curl https://a.io -d a -d @b.txt");
    expect(two.code).toContain('Path("b.txt").read_text(encoding="utf-8")');
    const form = await emit("python-pytest", "curl https://a.io -d 'a=1&b=2'");
    expect(form.code).toContain('data="a=1&b=2"');
    const exact = await emit("python-pytest", `curl https://a.io -d '{"r":0.1000000000000000055}'`);
    expect(exact.code).toContain("data=");
    const ntlm = await emit("python-pytest", "curl --ntlm -u a:b https://a.io");
    expect(ntlm.warnings.join(" ")).toMatch(/requests-ntlm/);
  });

  it("keeps test names unique and valid, and a test with nothing to check still parses", async () => {
    const r = await emit("python-pytest", ["curl https://a.io", "curl https://b.io"], {
      assertStatus: false,
      logging: false,
      className: "test_things",
    });
    expect(r.code).toContain("def test_request1():");
    expect(r.code).toContain("def test_request2():");
    expect(r.code).toContain("# Request 2");
    expect(r.files[0]!.name).toBe("test_things.py");
  });
});
