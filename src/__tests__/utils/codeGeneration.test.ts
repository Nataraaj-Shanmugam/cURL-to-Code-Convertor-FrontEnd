import { describe, it, expect } from "vitest";
import { generateResponse } from "@/lib/codegen";
import { parseCurl as parseCurlFor } from "@/lib/curl/parser";
import type { ParsedCurl } from "@/types/curl";
import {
  DEFAULT_FORM,
  buildGenerateConfig,
  buildTestngXml,
  downloadAllFiles,
  downloadPlan,
  generateForTarget,
  isNonBodyMethod,
  publicTypeNames,
  readGenerateResponse,
  resultFiles,
  suiteFileFromPom,
  testngFiles,
  validateForm,
  type CodeGenForm,
} from "@/lib/utils/codeGeneration";

const full = (patch: Partial<CodeGenForm> = {}): CodeGenForm => ({
  ...DEFAULT_FORM,
  option: "full",
  ...patch,
});
const ctx = { pojoDisabled: false };

describe("Method Only mode (E2E-09)", () => {
  it("neither validates nor sends the hidden class name", () => {
    const form = { ...DEFAULT_FORM, option: "method" as const, className: "123 Bad" };
    expect(validateForm(form, ctx)).toEqual({});
    expect(
      buildGenerateConfig(form, { dataFormat: "json", pojoDisabled: false })
    ).not.toHaveProperty("serviceName");
  });
});

describe("buildGenerateConfig (production contract)", () => {
  it("sends exactly the field set production sends, with serviceName and no className", () => {
    const config = buildGenerateConfig(full(), { dataFormat: "json", pojoDisabled: false });
    expect(Object.keys(JSON.parse(JSON.stringify(config))).sort()).toEqual(
      [
        "assertResponseTime",
        "assertionRequired",
        "dataFormat",
        "generatePom",
        "loggingRequired",
        "maxResponseTimeMs",
        "methodName",
        "needPojo",
        "option",
        "serviceName",
        "statusCode",
        "testDescription",
        "testGroups",
        "testPriority",
        "useFluentApi",
        "secretsAsEnv",
        "testFramework",
      ].sort()
    );
    expect(config).toMatchObject({
      option: "full",
      serviceName: "ApiTest",
      methodName: "testApiRequest",
      statusCode: "200",
      testGroups: ["smoke"],
      testPriority: 1,
      useFluentApi: false,
      dataFormat: "json",
      maxResponseTimeMs: 2000,
      assertResponseTime: false,
      generatePom: false,
      needPojo: false,
    });
    expect(config).not.toHaveProperty("className");
  });

  it("adds pojoClassName with POJOs on and pomConfig (production shape) with a POM", () => {
    const config = buildGenerateConfig(
      full({
        needPojo: true,
        pojoClassName: "UserRequest",
        generatePom: true,
        javaVersion: "17",
        testGroups: "smoke, api ,",
      }),
      { dataFormat: "both", pojoDisabled: false }
    );
    expect(config.pojoClassName).toBe("UserRequest");
    expect(config.testGroups).toEqual(["smoke", "api"]);
    expect(config.dataFormat).toBe("both");
    expect(config.pomConfig).toEqual({
      pomType: "full",
      projectInfo: {
        groupId: "com.example",
        artifactId: "rest-assured-tests",
        version: "1.0-SNAPSHOT",
        name: "REST Assured Test Project",
        description: "Automated REST API tests using REST Assured",
      },
      includeJunit: false,
      includeAllure: false,
      includeLogging: true,
      includeCommonsIo: false,
      javaVersion: "17",
    });
  });

  it("forces a dependency-only POM for Method-only and never sends POJOs when they are disabled", () => {
    const config = buildGenerateConfig(
      { ...full({ needPojo: true, generatePom: true, pomType: "full" }), option: "method" },
      { dataFormat: "json", pojoDisabled: true }
    );
    expect(config.pomConfig?.pomType).toBe("dependencies_only");
    expect(config.needPojo).toBe(false);
    expect(config).not.toHaveProperty("pojoClassName");
  });
});

describe("validateForm", () => {
  it("only validates fields that are in use (QF-9)", () => {
    const bad = { className: "my class", pojoClassName: "bad name!", groupId: "" };
    expect(validateForm(full(bad), ctx)).toMatchObject({ className: expect.any(String) });
    // Method-only: the class name is hidden
    expect(validateForm({ ...full(bad), option: "method" }, ctx)).toEqual({});
    // POJO off: its name is not checked; POM off: coordinates are not checked
    expect(validateForm(full({ className: "Ok", pojoClassName: "bad name!" }), ctx)).toEqual({});
    expect(validateForm(full({ needPojo: true, pojoClassName: "bad name!" }), ctx)).toHaveProperty(
      "pojoClassName"
    );
    // POJO disabled for the method: its name is not checked either
    expect(
      validateForm(full({ needPojo: true, pojoClassName: "" }), { pojoDisabled: true })
    ).toEqual({});
  });

  it("requires coordinates only for a full POM of a full class", () => {
    const blank = { groupId: "", artifactId: " ", version: "" };
    expect(Object.keys(validateForm(full({ ...blank, generatePom: true }), ctx))).toEqual([
      "groupId",
      "artifactId",
      "version",
    ]);
    expect(
      validateForm(full({ ...blank, generatePom: true, pomType: "dependencies_only" }), ctx)
    ).toEqual({});
    expect(
      validateForm({ ...full({ ...blank, generatePom: true }), option: "method" }, ctx)
    ).toEqual({});
  });

  it("checks status code and response time only when those options are on", () => {
    expect(validateForm(full({ statusCode: "99" }), ctx)).toHaveProperty("statusCode");
    expect(validateForm(full({ statusCode: "99", assertionRequired: false }), ctx)).toEqual({});
    expect(
      validateForm(full({ assertResponseTime: true, maxResponseTimeMs: "0" }), ctx)
    ).toHaveProperty("maxResponseTimeMs");
    expect(validateForm(full({ assertResponseTime: false, maxResponseTimeMs: "" }), ctx)).toEqual(
      {}
    );
  });
});

describe("isNonBodyMethod", () => {
  it.each(["GET", "delete", "HEAD", "OPTIONS"])("%s has no POJO", (m) =>
    expect(isNonBodyMethod(m)).toBe(true)
  );
  it.each(["POST", "PUT", "PATCH"])("%s keeps POJOs", (m) =>
    expect(isNonBodyMethod(m)).toBe(false)
  );
});

const TEST_CODE = `package com.acme.api;

import org.testng.annotations.*;

public class UserApiTest {
    @Test
    public void testApiRequest() {}
}`;

describe("result files", () => {
  const fullConfig = buildGenerateConfig(full({ needPojo: true, generatePom: true }), {
    dataFormat: "json",
    pojoDisabled: false,
  });
  const POM = "<project><suiteXmlFile>src/test/resources/testng.xml</suiteXmlFile></project>";
  const result = readGenerateResponse(
    {
      success: true,
      generated_code: TEST_CODE,
      pojo_code: "public class RequestBody {}",
      pomXml: POM,
    },
    fullConfig
  );

  it("reads production response fields", () => {
    expect(result.testCode).toBe(TEST_CODE);
    expect(result.pojoCode).toContain("RequestBody");
    expect(result.pomXml).toBe(POM);
    expect(result.pomIsFull).toBe(true);
  });

  it("names Java files after the class inside and offers testng.xml with a full POM", () => {
    expect(resultFiles(result).map((f) => f.name)).toEqual([
      "UserApiTest.java",
      "RequestBody.java",
      "pom.xml",
      "testng.xml",
    ]);
    expect(result.testngXml).toContain('<class name="com.acme.api.UserApiTest"/>');
    expect(result.testngHint).toContain("src/test/resources/testng.xml");
  });

  it("falls back to {Service}_Test and {Service}_Model when no public class can be found", () => {
    const r = readGenerateResponse(
      { success: true, generated_code: "@Test void a() {}", pojo_code: "class A {}\nclass B {}" },
      fullConfig
    );
    expect(resultFiles(r).map((f) => f.name)).toEqual(["ApiTest_Test.java", "ApiTest_Model.java"]);
  });

  it("has no testng.xml for a dependencies-only POM, and Download All leaves the fragment out", () => {
    const cfg = buildGenerateConfig(full({ generatePom: true, pomType: "dependencies_only" }), {
      dataFormat: "json",
      pojoDisabled: false,
    });
    const r = readGenerateResponse(
      { success: true, generated_code: TEST_CODE, pomXml: "<dependencies/>" },
      cfg
    );
    expect(r.testngXml).toBe("");
    expect(r.pomIsFull).toBe(false);
    expect(resultFiles(r).map((f) => f.name)).toEqual(["UserApiTest.java", "pom-dependencies.xml"]);
    expect(downloadAllFiles(r).map((f) => f.name)).toEqual(["UserApiTest.java"]);
  });

  it("gives a Method-only result a downloadable snippet file", () => {
    const cfg = buildGenerateConfig(
      { ...full(), option: "method" },
      { dataFormat: "json", pojoDisabled: false }
    );
    const r = readGenerateResponse(
      { success: true, generated_code: "@Test\npublic void testApiRequest() {}" },
      cfg
    );
    expect(resultFiles(r).map((f) => f.name)).toEqual(["testApiRequest.java"]);
  });
});

describe("testng.xml", () => {
  it("escapes names and works without a package", () => {
    expect(buildTestngXml("public class A {}", "A")).toContain('<class name="A"/>');
    expect(buildTestngXml("", "My&Test")).toContain('<class name="My&amp;Test"/>');
  });
  it("finds the suite file a pom runs", () => {
    expect(suiteFileFromPom("<suiteXmlFile> testng.xml </suiteXmlFile>")).toBe("testng.xml");
    expect(suiteFileFromPom("<suiteXmlFile>${suite}</suiteXmlFile>")).toBeUndefined();
    expect(suiteFileFromPom("<project/>")).toBeUndefined();
  });
  it("lists only public top-level types", () => {
    expect(publicTypeNames("public final class A {}\nclass B {}\npublic interface C {}")).toEqual([
      "A",
      "C",
    ]);
    // Nested static classes are not separate files (a POJO with a nested object stays User.java).
    expect(
      publicTypeNames(
        'public class User {\n  String s = "{";\n  // }\n  public static class Address {}\n}'
      )
    ).toEqual(["User"]);
  });
});

describe("readGenerateResponse passes method-only code through", () => {
  // The browser emitter writes .baseUri(...) and .relaxedHTTPSValidation() itself (see
  // codegen/restAssured.test.ts), so the response is never post-processed.
  const METHOD = '@Test\npublic void testApiRequest() {\n    given().when().get("/posts/1");\n}';

  it("leaves method and full-class code as generated", () => {
    const methodCfg = buildGenerateConfig(
      { ...DEFAULT_FORM, option: "method" },
      { dataFormat: "json", pojoDisabled: true }
    );
    const fullCfg = buildGenerateConfig(
      { ...DEFAULT_FORM, option: "full" },
      { dataFormat: "json", pojoDisabled: true }
    );
    expect(
      readGenerateResponse({ success: true, generated_code: METHOD }, methodCfg).testCode
    ).toBe(METHOD);
    expect(readGenerateResponse({ success: true, generated_code: METHOD }, fullCfg).testCode).toBe(
      METHOD
    );
  });
});

describe("test style options", () => {
  const POM = "<project><suiteXmlFile>testng.xml</suiteXmlFile></project>";
  const bearer = ["eyJhbGciOiJIUzI1NiJ9", "sig"].join(".");
  const parsed: ParsedCurl = {
    method: "GET",
    url: "https://api.example.com/users",
    base_url: "https://api.example.com",
    endpoint: "/users",
    headers: { Authorization: `Bearer ${bearer}` },
  };

  it("sends TestNG, the spec style and environment secrets by default", () => {
    const config = buildGenerateConfig(full({ generatePom: true }), {
      dataFormat: "json",
      pojoDisabled: true,
    });
    expect(config).toMatchObject({
      testFramework: "testng",
      useFluentApi: false,
      secretsAsEnv: true,
    });
    expect(config.pomConfig?.includeJunit).toBe(false);
  });

  it("passes JUnit 5, given/when/then and environment secrets to the generator and the POM", () => {
    const config = buildGenerateConfig(
      full({ generatePom: true, testFramework: "junit5", fluentStyle: true, secretsAsEnv: true }),
      { dataFormat: "json", pojoDisabled: true }
    );
    expect(config).toMatchObject({
      testFramework: "junit5",
      useFluentApi: true,
      secretsAsEnv: true,
    });
    expect(config.pomConfig?.includeJunit).toBe(true);
  });

  it("offers no testng.xml for a JUnit 5 test, even with a full POM", () => {
    const config = buildGenerateConfig(full({ generatePom: true, testFramework: "junit5" }), {
      dataFormat: "json",
      pojoDisabled: true,
    });
    const r = readGenerateResponse(
      { success: true, generated_code: TEST_CODE, pomXml: POM },
      config
    );
    expect(r.testngXml).toBe("");
    expect(resultFiles(r).map((f) => f.name)).toEqual(["UserApiTest.java", "pom.xml"]);
    expect(testngFiles(TEST_CODE, POM, "A", "testng").testngXml).not.toBe("");
    expect(testngFiles(TEST_CODE, POM, "A", "junit5").testngXml).toBe("");
  });

  it("adds .env.example to the files and to Download All when the code reads environment variables", () => {
    const config = buildGenerateConfig(full({ secretsAsEnv: true }), {
      dataFormat: "json",
      pojoDisabled: true,
    });
    const r = readGenerateResponse(generateResponse(parsed, config), config);
    expect(r.testCode).toContain("System.getenv(");
    expect(r.testCode).not.toContain(bearer);
    expect(r.envExample).toMatch(/^[A-Z_]+=$/m);
    expect(r.envExample).not.toContain(bearer);
    const env = resultFiles(r).find((f) => f.tab === "env");
    expect(env).toEqual({ tab: "env", name: ".env.example", content: r.envExample });
    expect(downloadAllFiles(r).map((f) => f.name)).toContain(".env.example");
  });

  it("has no .env.example when the secrets stay in the code", () => {
    const config = buildGenerateConfig(full({ secretsAsEnv: false }), {
      dataFormat: "json",
      pojoDisabled: true,
    });
    const r = readGenerateResponse(generateResponse(parsed, config), config);
    expect(r.envExample).toBe("");
    expect(resultFiles(r).some((f) => f.tab === "env")).toBe(false);
  });

  it("writes JUnit 5 annotations and a given/when/then chain", () => {
    const config = buildGenerateConfig(full({ testFramework: "junit5", fluentStyle: true }), {
      dataFormat: "json",
      pojoDisabled: true,
    });
    const code = readGenerateResponse(generateResponse(parsed, config), config).testCode;
    expect(code).toContain("org.junit.jupiter");
    expect(code).not.toContain("org.testng");
    expect(code).toMatch(/given\(\)[\s\S]*\.when\(\)[\s\S]*\.then\(\)/);
  });
});

describe("Download All: one .zip per project, Java ones in Maven layout with build.gradle", () => {
  const curl = parseCurlFor(
    "curl -X POST https://api.example.com/users -H 'Content-Type: application/json' -d '{\"a\":1}'"
  );

  it("saves a full REST Assured project as ApiTest.zip with the tests under src/test/java", () => {
    const config = buildGenerateConfig(full({ generatePom: true, generatePojo: true }), {
      dataFormat: "json",
      pojoDisabled: false,
    });
    const r = readGenerateResponse(generateResponse(curl, config), config);
    const plan = downloadPlan(r);
    expect(plan.zip).toBe(`${r.serviceName}.zip`);
    const paths = plan.files.map((f) => f.path);
    expect(
      paths.filter((p) => p.endsWith(".java")).every((p) => p.startsWith("src/test/java/"))
    ).toBe(true);
    expect(paths).toEqual(
      expect.arrayContaining(["pom.xml", "build.gradle", "testng.xml", ".gitignore"])
    );
    expect(plan.files.find((f) => f.path === ".gitignore")!.content).toBe(
      ".env*\n!.env*.example\ntarget/\nbuild/\n.gradle/\n"
    );
    expect(resultFiles(r).map((f) => f.name)).toContain("build.gradle");
  });

  it.each([
    ["playwright-ts", ["node_modules/", "test-results/", "playwright-report/"]],
    ["python-pytest", ["__pycache__/", ".pytest_cache/", ".venv/"]],
    ["playwright-java", ["target/", ".gradle/"]],
    ["java-httpclient", ["target/", ".gradle/"]],
  ] as const)("saves a %s project as one .zip with a .gitignore", async (target, output) => {
    const r = await generateForTarget(full({ target }), curl);
    const plan = downloadPlan(r);
    expect(plan.zip).toBe("ApiTest.zip");
    const ignored = plan.files.find((f) => f.path === ".gitignore")!.content.split("\n");
    // The example is let back in after every .env file is left out.
    expect(ignored.slice(0, 2)).toEqual([".env*", "!.env*.example"]);
    expect(ignored).toEqual(expect.arrayContaining([...output]));
    if (target === "playwright-ts")
      expect(plan.files.map((f) => f.path)).toEqual(
        expect.arrayContaining(["package.json", "playwright.config.ts", "hide-secrets.ts"])
      );
  });

  it("keeps a method snippet and a dependency list as plain files", () => {
    const config = buildGenerateConfig(
      { ...DEFAULT_FORM, option: "method" },
      { dataFormat: "json", pojoDisabled: true }
    );
    const r = readGenerateResponse(generateResponse(curl, config), config);
    expect(downloadPlan(r).zip).toBeNull();
    expect(resultFiles(r).map((f) => f.name)).not.toContain("build.gradle");
  });

  it("names the zip with only the characters a file name can safely hold", () => {
    const config = buildGenerateConfig(full({ generatePom: true }), {
      dataFormat: "json",
      pojoDisabled: true,
    });
    const r = readGenerateResponse(generateResponse(curl, config), config);
    expect(downloadPlan({ ...r, serviceName: "My Api/../x" }).zip).toBe("MyApi..x.zip");
  });

  it("uses the zip name it is given, for a per-request batch", () => {
    const config = buildGenerateConfig(full({ generatePom: true }), {
      dataFormat: "json",
      pojoDisabled: true,
    });
    const r = readGenerateResponse(generateResponse(curl, config), config);
    expect(downloadPlan(r, "Batch.zip").zip).toBe("Batch.zip");
  });
});
