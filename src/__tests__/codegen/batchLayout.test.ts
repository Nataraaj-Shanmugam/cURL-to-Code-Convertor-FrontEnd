import { describe, it, expect } from "vitest";
import {
  DEFAULT_BATCH_SETTINGS,
  generateBatch,
  perRequestClassNames,
  type BatchJob,
  type BatchSettings,
} from "@/lib/codegen/batch";
import { loadTarget } from "@/lib/codegen/targets/load";
import type { TargetId } from "@/lib/codegen/targets/info";
import { parseCurl } from "@/lib/curl/parser";
import { downloadAllFiles, resultFromTarget } from "@/lib/utils/codeGeneration";

const isTestTab = (tab: string) => tab === "test" || /^test-\d+$/.test(tab);
const token = ["tok", "zzz", "999"].join("_");

const job = (
  curls: string[],
  settings: Partial<BatchSettings> = {},
  methodNames = curls.map((_, i) => `test${i + 1}`)
): BatchJob => ({
  className: "BatchApiTest",
  settings: { ...DEFAULT_BATCH_SETTINGS, ...settings },
  items: curls.map((curl, i) => ({
    id: String(i),
    name: `Request ${i + 1}`,
    parsed: parseCurl(curl),
    methodName: methodNames[i]!,
    statusCode: "200",
  })),
});

const TWO = [
  "curl https://a.test/users",
  `curl -X POST https://b.test/items -H 'Authorization: Bearer ${token}' -H 'Content-Type: application/json' -d '{"n":1}'`,
];

describe("perRequestClassNames", () => {
  it("names each class after its method and keeps clashing names apart", () => {
    expect(
      perRequestClassNames(["getUsers", "createItem", "GetUsers", "smokeTest", "testPost_orders"])
    ).toEqual(["GetUsersTest", "CreateItemTest", "GetUsers2Test", "SmokeTest", "PostOrdersTest"]);
    // A name that is only "test" or a number after it keeps something usable, and never a bare "Test",
    // which would clash with the imported @Test annotation.
    expect(perRequestClassNames(["test1", "test", "test_"])).toEqual([
      "Test1Test",
      "TestTest",
      "Test2Test",
    ]);
    // "$" is a valid Java method name but sanitises away; it still never gives a bare "Test".
    expect(perRequestClassNames(["$", "$Test"])).toEqual(["ClassNameTest", "TestTest"]);
    // A lowercase "test" ending is not "Test": JUnit 5's default surefire patterns need *Test.
    expect(perRequestClassNames(["getLatest", "testGet_repos_a_b_releases_latest", "postContest"])).toEqual([
      "GetLatestTest",
      "GetReposABReleasesLatestTest",
      "PostContestTest",
    ]);
  });
});

describe("one class per request: REST Assured", () => {
  it("is the default one-file layout when the setting is absent", () => {
    const { layout: _unused, ...legacy } = DEFAULT_BATCH_SETTINGS;
    const result = generateBatch({ ...job(TWO), settings: legacy });
    expect(result.files).toBeUndefined();
    expect(result.code).toContain("public class BatchApiTest {");
  });

  it("writes one class per request with only its own imports, plus shared pom and env files", () => {
    const result = generateBatch(
      job(TWO, { layout: "perRequest", pom: "full" }, ["getUsers", "createItem"])
    );
    const files = result.files!;
    expect(files.map((f) => f.tab)).toEqual(["test", "test-2", "pom", "testng", "env"]);
    expect(files.map((f) => f.name)).toEqual([
      "GetUsersTest.java",
      "CreateItemTest.java",
      "pom.xml",
      "testng.xml",
      ".env.example",
    ]);
    const [users, items] = files;
    expect(users!.content).toContain("public class GetUsersTest {");
    expect(users!.content).toContain("public void getUsers()");
    expect(users!.content).not.toContain("createItem");
    expect(users!.content).not.toContain("import io.restassured.http.ContentType;");
    expect(items!.content).toContain("public class CreateItemTest {");
    expect(items!.content).toContain("import io.restassured.http.ContentType;");
    expect(files.find((f) => f.tab === "testng")!.content).toContain(
      '<class name="GetUsersTest"/>'
    );
    expect(files.find((f) => f.tab === "testng")!.content).toContain(
      '<class name="CreateItemTest"/>'
    );
    expect(result.code).toBe(users!.content);
    expect(result.pomIsFull).toBe(true);
    expect(result.envExample).toContain("=");
  });

  it("labels a dependency-only pom as a fragment and adds no testng.xml", () => {
    const files = generateBatch(job(TWO, { layout: "perRequest", pom: "dependencies" })).files!;
    const pom = files.find((f) => f.tab === "pom")!;
    expect(pom.name).toBe("pom-dependencies.xml");
    expect(pom.label).toBe("Dependencies (pom.xml)");
    expect(files.some((f) => f.tab === "testng")).toBe(false);
  });

  it("keeps the full pom.xml in Download All, also through the dialog's result", () => {
    const out = generateBatch(job(TWO, { layout: "perRequest", pom: "full" }));
    const viaDialog = resultFromTarget({ files: out.files!, warnings: [] }, "Batch", "Batch");
    expect(downloadAllFiles(viaDialog).map((f) => f.name)).toContain("pom.xml");
  });

  it("leaves the dependency-only pom fragment out of Download All, like the one-file layout", () => {
    const result = generateBatch(job(TWO, { layout: "perRequest", pom: "dependencies" }));
    const names = downloadAllFiles(result as Parameters<typeof downloadAllFiles>[0]).map((f) => f.name);
    expect(names).not.toContain("pom-dependencies.xml");
    expect(names.some((n) => n.endsWith(".java"))).toBe(true);
    const full = generateBatch(job(TWO, { layout: "perRequest", pom: "full" }));
    expect(downloadAllFiles(full as Parameters<typeof downloadAllFiles>[0]).map((f) => f.name)).toContain(
      "pom.xml"
    );
  });

  it("leaves a request that fails out of the classes and lists it", () => {
    const bad = job([TWO[0]!, "curl https://c.test"], { layout: "perRequest", pom: "none" });
    bad.items[1]!.parsed = null as unknown as BatchJob["items"][number]["parsed"];
    const result = generateBatch(bad);
    expect(result.failures).toHaveLength(1);
    expect(result.files!.filter((f) => isTestTab(f.tab))).toHaveLength(1);
    expect(result.files!.some((f) => f.tab === "pom")).toBe(false);
  });
});

describe.each<[TargetId, RegExp, RegExp]>([
  ["java-httpclient", /^GetUsersTest\.java$/, /class GetUsersTest\b/],
  ["playwright-java", /^GetUsersTest\.java$/, /class GetUsersTest\b/],
  ["playwright-ts", /\.spec\.ts$/, /test\(/],
  ["python-pytest", /\.py$/, /def test_/],
])("one file per request: %s", (target, fileName, marker) => {
  it("writes a test file per request and keeps one build, suite and env file", async () => {
    const emitter = await loadTarget(target);
    const single = generateBatch(
      job(TWO, { target }, ["getUsers", "createItem"]),
      undefined,
      emitter
    );
    const split = generateBatch(
      job(TWO, { target, layout: "perRequest" }, ["getUsers", "createItem"]),
      undefined,
      emitter
    );
    const tests = split.files!.filter((f) => isTestTab(f.tab));
    expect(tests.map((f) => f.tab)).toEqual(["test", "test-2"]);
    expect(tests[0]!.name).toMatch(fileName);
    expect(tests[0]!.content).toMatch(marker);
    expect(new Set(tests.map((f) => f.name)).size).toBe(2);
    expect(tests[0]!.content).toContain("a.test");
    expect(tests[0]!.content).not.toContain("b.test");
    expect(tests[1]!.content).toContain("b.test");

    // Everything but the test file is shared, and the same as in the one-file layout (testng aside).
    const shared = (files: typeof tests) =>
      files.filter((f) => !isTestTab(f.tab)).map((f) => f.name);
    expect(shared(split.files!)).toEqual(shared(single.files!));
    const testng = split.files!.find((f) => f.tab === "testng");
    if (testng) {
      expect(testng.content).toContain('<class name="GetUsersTest"/>');
      expect(testng.content).toContain('<class name="CreateItemTest"/>');
    }
    expect(split.envExample).toBe(single.envExample);
  });
});
