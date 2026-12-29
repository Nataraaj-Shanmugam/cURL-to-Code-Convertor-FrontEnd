import { describe, expect, it } from "vitest";
import { generateSuite } from "@/lib/codegen/suite";
import type { TargetId } from "@/lib/codegen/targets/info";
import { parseCurl } from "@/lib/curl/parser";
import { emptySuite } from "@/lib/design/defaults";
import { DEFAULT_SUITE_SETTINGS, suiteJob } from "@/lib/design/generateSettings";
import type { BatchItem } from "@/types/batch";
import type { SuiteDesign, TestDesign } from "@/types/design";

const item = (id: string, curl: string, test_design?: TestDesign): BatchItem => ({
  id,
  name: id,
  originalCurl: curl,
  parsed: { ...parseCurl(curl), ...(test_design && { test_design }) },
});
const generate = async (
  items: BatchItem[],
  target: TargetId,
  suite: Partial<SuiteDesign> = {},
  settings: Partial<typeof DEFAULT_SUITE_SETTINGS> = {}
) => {
  const result = await generateSuite(
    suiteJob(
      items,
      { ...emptySuite("Links"), ...suite },
      {
        ...DEFAULT_SUITE_SETTINGS,
        ...settings,
        target,
      }
    )
  );
  return { ...result, code: result.files.map((f) => f.content).join("\n") };
};
const ALL: TargetId[] = [
  "java-restassured",
  "java-httpclient",
  "playwright-java",
  "playwright-ts",
  "python-pytest",
];

const HOST = "https://a.example.com";
/** One host reached in every way curl can: each needs a client of its own. */
const WAYS = [
  item("plain", `curl ${HOST}/1`),
  item("any certificate", `curl -k ${HOST}/2`),
  item("through a proxy", `curl -x http://proxy.example.com:8080 ${HOST}/3`),
  item("proxy with a sign-in", `curl -x http://bob:live-pw-1@proxy.example.com:8080 ${HOST}/4`),
  item("follows", `curl -L --max-redirs 3 ${HOST}/5`),
  item("quick", `curl -m 5 --connect-timeout 2 ${HOST}/6`),
  item("quicker", `curl -m 1 ${HOST}/7`),
  item("own certificate", `curl --cert a.pem --key a.key ${HOST}/8`),
  item("another certificate", `curl --cert b.p12:live-pw-2 ${HOST}/9`),
];

describe("one host reached in several ways", () => {
  it.each(ALL)("%s has a client for each, told apart by name", async (target) => {
    const { code } = await generate(WAYS, target);
    expect(code).toMatch(/base_?any_?certificate/i);
    expect(code).toMatch(/base_?proxy/i);
    expect(code).toMatch(/base_?proxy_?2|base_?proxy2/i);
    expect(code).toMatch(/base_?redirects/i);
    expect(code).toMatch(/base_?timeout/i);
    expect(code).toMatch(/base_?certificate/i);
    expect(code).not.toContain("live-pw");
  });

  it("the first one's own way names the others by what they lack", async () => {
    const { code } = await generate(
      [
        item("a", `curl -k -L -x http://proxy.example.com:8080 ${HOST}/1`),
        item("b", `curl -L -x http://proxy.example.com:8080 ${HOST}/2`),
        item("c", `curl -k -L ${HOST}/3`),
        item("d", `curl -k -x http://proxy.example.com:8080 ${HOST}/4`),
      ],
      "playwright-ts"
    );
    expect(code).toContain("baseVerified");
    expect(code).toContain("baseDirect");
    expect(code).toContain("baseNoRedirects");
  });

  it("an own framework is told which of these its client has to do", async () => {
    const { left } = await generate(WAYS, "java-restassured", {}, { setup: "framework" });
    const text = left.join("\n");
    expect(text).toMatch(/any certificate: -k\..*set this there/);
    expect(text).toMatch(/through a proxy: -x\./);
    expect(text).toMatch(/quick: the time limits\./);
    expect(text).toMatch(/own certificate: --cert\./);
  });
});

describe("cookies and bodies in pieces", () => {
  it.each(ALL)(
    "%s: a cookie header's secret goes with the credentials, the rest stays",
    async (target) => {
      const { code } = await generate(
        [
          item("cookies", `curl ${HOST}/1 -H "Cookie: theme=dark; sid=live-sid-1; ; lang=en"`),
          item("no pairs", `curl ${HOST}/2 -H "Cookie: whatever"`),
        ],
        target
      );
      expect(code).toContain("dark");
      expect(code).toContain("whatever");
      expect(code).not.toContain("live-sid-1");
    }
  );

  it.each(ALL)(
    "%s: rows of a form and of XML change one value and keep the rest",
    async (target) => {
      const vary = (place: string): TestDesign => ({
        cases: {
          fields: [
            {
              place,
              required: "user",
              good: [{ value: { json: '"US"' } }],
              bad: [{ value: { json: '""' }, label: "empty" }],
            },
          ],
          combine: "each",
          rules: [],
          pinned: [],
          deleted: [],
        },
      });
      const { code } = await generate(
        [
          item(
            "form",
            `curl ${HOST}/1 -d "country=IN&password=live-pw-3&country=GB"`,
            vary("form country")
          ),
          item(
            "xml",
            `curl ${HOST}/2 -H "Content-Type: application/xml" -d '<a><b>IN</b><password>live-pw-4</password></a>'`,
            vary("xml /a/b")
          ),
        ],
        target
      );
      expect(code).toContain("US");
      expect(code).toContain("GB");
      expect(code).not.toContain("live-pw");
    }
  );
});
