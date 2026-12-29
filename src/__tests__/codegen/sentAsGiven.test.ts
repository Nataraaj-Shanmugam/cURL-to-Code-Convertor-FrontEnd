/** Requests that reach the API as the command sent them, in every target. */
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import type { TargetId } from "@/lib/codegen";
import { generateSuite } from "@/lib/codegen/suite";
import { EMPTY_TABLE } from "@/lib/design/cases";
import { emptySuite } from "@/lib/design/defaults";
import { DEFAULT_SUITE_SETTINGS, suiteJob } from "@/lib/design/generateSettings";
import type { CaseTable } from "@/types/design";
import type { SuiteSettings } from "@/lib/codegen/suite";

const TARGET_IDS: TargetId[] = [
  "playwright-ts",
  "playwright-java",
  "python-pytest",
  "java-restassured",
  "java-httpclient",
];

async function suite(
  target: TargetId,
  curl: string,
  more: Partial<SuiteSettings> = {},
  cases?: CaseTable
) {
  const parsed = parseCurl(curl);
  const item = {
    id: "a",
    name: "upload",
    originalCurl: curl,
    parsed: { ...parsed, ...(cases && { test_design: { cases } }) },
    baseline: parsed,
  };
  const result = await generateSuite(
    suiteJob([item], emptySuite("s"), { ...DEFAULT_SUITE_SETTINGS, target, ...more })
  );
  return {
    all: result.files.map((f) => f.content).join("\n"),
    warnings: result.warnings.join("\n"),
  };
}

const RAW = `curl https://a.example.com/batch -H 'Content-Type: multipart/mixed; boundary=b1' --data-binary $'--b1\\r\\n\\r\\nx\\r\\n--b1--'`;

describe("a multipart body that was written out by hand", () => {
  it.each(TARGET_IDS)("keeps its Content-Type: %s", async (target) => {
    const { all } = await suite(target, RAW);
    expect(all).toContain("multipart/mixed; boundary=b1");
    if (target === "java-restassured")
      expect(all).toContain('.encodeContentTypeAs("multipart/mixed", ContentType.TEXT)');
  });
});

describe("the length of the body", () => {
  it.each(TARGET_IDS)("is counted by the library: %s", async (target) => {
    const { all } = await suite(
      target,
      `curl https://a.example.com/x -H 'Content-Type: text/plain' -H 'Content-Length: 7' -d 'seven77'`
    );
    expect(all).not.toMatch(/Content-Length", "7"|"Content-Length": "7"/i);
  });
});

describe("the type of a text part", () => {
  const PART = `curl https://a.example.com/x -F 'j={"a":1};type=application/json' -F 't=x'`;
  const rows: CaseTable = {
    ...EMPTY_TABLE,
    fields: [{ place: "part j", good: [{ value: { json: '"2"' } }], bad: [] }],
  };

  it("stays when a row changes the text: python-pytest", async () => {
    const { all } = await suite("python-pytest", PART, {}, rows);
    expect(all).toContain("given[1] if isinstance(given, tuple) else None");
  });

  it.each(["playwright-java", "playwright-ts"] as const)(
    "is said to be left out: %s",
    async (t) => {
      expect((await suite(t, PART)).warnings).toContain(";type=");
    }
  );
});

it("a name with spaces becomes one that Maven takes", async () => {
  const project = { ...DEFAULT_SUITE_SETTINGS.project, artifactId: " my api tests " };
  const { all } = await suite("java-restassured", RAW, { project });
  expect(all).toContain("<artifactId>my-api-tests</artifactId>");
});
