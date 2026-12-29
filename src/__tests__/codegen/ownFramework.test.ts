/** "My framework": the user's own client decides how it connects, and the tests still do what the commands did. */
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { generateSuite } from "@/lib/codegen/suite";
import { emptySuite } from "@/lib/design/defaults";
import { DEFAULT_SUITE_SETTINGS, suiteJob } from "@/lib/design/generateSettings";
import { envName } from "@/lib/codegen/model";
import { settingName } from "@/lib/design/importDesign";
import { variableProblem } from "@/lib/design/settings";
import type { TargetId } from "@/lib/codegen";
import type { BatchItem } from "@/types/batch";

const item = (id: string, curl: string): BatchItem => {
  const parsed = parseCurl(curl);
  return { id, name: id, originalCurl: curl, parsed, baseline: parsed };
};
const HOST = "https://api.example.com";
const items = [
  item("follows", `curl -L ${HOST}/moved`),
  item("up to two", `curl -L --max-redirs 2 ${HOST}/moved`),
  item("stays", `curl ${HOST}/moved`),
  item("sign in", "curl https://auth.example.com/x"),
];

/** The code alone: the README may speak of a host. */
const codeOf = (files: ReadonlyArray<{ path?: string; name: string; content: string }>) =>
  files
    .filter((f) => !/\.md$/.test(f.path ?? f.name))
    .map((f) => f.content)
    .join("\n");

async function project(target: TargetId, setsBaseUrl: boolean) {
  const suite = emptySuite("s");
  const result = await generateSuite(
    suiteJob(
      items,
      {
        ...suite,
        hosts: { "https://auth.example.com": { name: "AUTH_BASE_URL" } },
        framework: { ...suite.framework, location: "", setsBaseUrl },
      },
      { ...DEFAULT_SUITE_SETTINGS, target, setup: "framework" }
    )
  );
  const all = codeOf(result.files);
  return { all, left: result.left.join("\n") };
}

describe("the user's own framework", () => {
  it.each([
    ["java-restassured", ".filter(new RedirectFilter(50))", ".filter(new RedirectFilter(2))"],
    ["java-httpclient", ".followRedirects(50)", ".followRedirects(2)"],
    ["playwright-java", ".followRedirects(50)", ".followRedirects(2)"],
    ["playwright-ts", "maxRedirects: 50", "maxRedirects: 2"],
    ["python-pytest", "redirects=50", "redirects=2"],
  ] as const)("follows redirects as the command did: %s", async (target, all50, two) => {
    const { all, left } = await project(target, false);
    expect(all.split(all50)).toHaveLength(2);
    expect(all.split(two)).toHaveLength(2);
    expect(left).not.toContain("-L");
  });

  it.each([
    "java-restassured",
    "java-httpclient",
    "playwright-java",
    "playwright-ts",
    "python-pytest",
  ] as const)("writes a second host out when the client knows only one: %s", async (target) => {
    const { all } = await project(target, true);
    expect(all).toContain("https://auth.example.com");
    expect(all).toContain("AUTH_BASE_URL");
    if (target !== "java-httpclient") expect(all).not.toContain(HOST);
  });

  it("keeps the settings of the user's REST Assured specification", async () => {
    const { all } = await project("java-restassured", true);
    // Before the first body or field, which are written as the settings say; and set, not merged, because a merge
    // would send the user's headers once more.
    expect(all).toContain("ApiSpec.on(given()");
    expect(all).not.toContain("RestAssuredConfig.config()");
  });

  it("takes the host most requests go to for the client's own, whatever comes first", async () => {
    const suite = emptySuite("s");
    const job = suiteJob(
      [items[3]!, ...items.slice(0, 3)],
      { ...suite, framework: { ...suite.framework, setsBaseUrl: true } },
      { ...DEFAULT_SUITE_SETTINGS, target: "playwright-ts", setup: "framework" }
    );
    const result = await generateSuite(job);
    const all = codeOf(result.files);
    expect(all).toContain("https://auth.example.com");
    expect(all).not.toContain(HOST);
    expect(result.left.join()).toContain(`the one for ${HOST}`);
  });

  it("never reads a variable that the system sets", async () => {
    expect(["pwd", "username", "home", "Path", "password"].map(envName)).toEqual([
      "API_PWD",
      "API_USERNAME",
      "API_HOME",
      "API_PATH",
      "PASSWORD",
    ]);
    expect(settingName("username")).toBe("API_USERNAME");
    expect(variableProblem("PWD")).toMatch(/set by the system/);
  });
});
