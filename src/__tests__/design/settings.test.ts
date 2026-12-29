import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { browserHeaders, removeHeaders } from "@/lib/curl/browserHeaders";
import { splitNext } from "@/lib/curl/next";
import { emptySuite } from "@/lib/design/defaults";
import {
  DEFAULT_SUITE_SETTINGS,
  isDesigned,
  isSuiteDesigned,
  methodNameOf,
  readSettings,
  settingProblems,
  suiteJob,
} from "@/lib/design/generateSettings";
import { readyList, readySummary } from "@/lib/design/ready";
import { renameSetting, suiteSecrets, suiteSettings, variableProblem } from "@/lib/design/settings";
import { safeSuite } from "@/lib/design/safeSuite";
import { suiteFileName } from "@/lib/codegen/suite/fileName";
import type { BatchItem } from "@/types/batch";
import type { SuiteDesign, TestDesign } from "@/types/design";

const item = (id: string, curl: string, design?: TestDesign): BatchItem => ({
  id,
  name: id,
  originalCurl: curl,
  parsed: { ...parseCurl(curl), ...(design && { test_design: design }) },
});

describe("the settings of a suite", () => {
  const items = [
    item("a", "curl 'https://a.io/x?region=in' -H 'Authorization: Bearer t-1234567'", {
      sources: { "query region": { kind: "setting", name: "REGION" } },
    }),
    item("b", "curl https://files.io/y -H 'Authorization: Bearer t-1234567'"),
  ];
  const suite = (patch: Partial<SuiteDesign> = {}): SuiteDesign => ({ ...emptySuite(), ...patch });

  it("are its hosts and the values made a setting, with the requests that use them", () => {
    const rows = suiteSettings(items, suite());
    expect(rows).toContainEqual({ name: "REGION", value: "in", used: ["a"] });
    expect(rows.filter((r) => r.host).map((r) => r.value)).toEqual([
      "https://a.io",
      "https://files.io",
    ]);
    expect(new Set(rows.map((r) => r.name)).size).toBe(3);
    expect(
      suiteSettings(
        items,
        suite({ hosts: { "https://a.io": { name: "MAIN", required: true } } })
      )[0]
    ).toMatchObject({
      name: "MAIN",
      value: null,
    });
  });

  it("list secrets by name only", () => {
    expect(suiteSecrets(items)).toEqual([{ name: "API_TOKEN", used: ["a", "b"] }]);
  });

  it("take another name everywhere at once", () => {
    const doc = {
      items,
      suite: suite({ environments: [{ name: "qa", values: { REGION: "us" } }] }),
    };
    const row = suiteSettings(items, doc.suite).find((r) => r.name === "REGION")!;
    const next = renameSetting(doc, row, "AREA");
    expect(suiteSettings(next.items, next.suite).map((r) => r.name)).toContain("AREA");
    expect(next.suite.environments[0]!.values).toEqual({ AREA: "us" });
    const host = suiteSettings(items, doc.suite).find((r) => r.host)!;
    expect(renameSetting(doc, host, "MAIN_URL").suite.hosts).toEqual({
      "https://a.io": { name: "MAIN_URL" },
    });
  });

  it("need a name a shell accepts", () => {
    expect(variableProblem("REGION_2")).toBeNull();
    expect(variableProblem("")).toBeTruthy();
    expect(variableProblem("2REGION")).toBeTruthy();
    expect(variableProblem("my-region")).toBeTruthy();
  });

  it("never keep a real secret typed into an environment", () => {
    const out = safeSuite(
      suite({
        environments: [
          {
            name: "qa",
            values: { NOTE: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijk" },
          },
        ],
      }),
      []
    );
    expect(JSON.stringify(out)).not.toContain("eyJzdWIiOiIxIn0");
  });
});

describe("the ready list", () => {
  it("puts what keeps the tests from running first, and says where to fix it", () => {
    const items = [
      item("Read", "curl https://a.io/users/:id"),
      item(
        "Pay",
        `curl -X POST https://a.io/pay -H 'Content-Type: application/json' -d '{"ref":"{{payRef}}"}'`,
        {
          sources: { "/ref": { kind: "fixed" } },
        }
      ),
      item("Sign", "curl https://a.io/s -H 'X-Signature: x'", {
        sources: { "header X-Signature": { kind: "custom" } },
      }),
      item("Upload", "curl https://a.io/u -F file=@invoice.pdf --cert client.pem"),
      item(
        "Create",
        `curl -X POST https://a.io/c -H 'Content-Type: application/json' -d '{"n":1}'`,
        {
          cases: {
            fields: [
              {
                place: "/n",
                good: [{ value: { json: "2" } }, { value: { json: "3" } }],
                bad: [{ value: { json: "-1" } }],
              },
            ],
            combine: "each",
            rules: [],
            pinned: [],
            deleted: [],
          },
          parked: {
            fields: [{ place: "/old", good: [], bad: [] }],
            checks: [],
            rules: [],
            pinned: [],
          },
        }
      ),
    ];
    const lines = readyList(items, emptySuite(), {
      needs: ["API_TOKEN"],
      warnings: ["Careful", "Careful"],
      left: ["No flows"],
    });
    const of = (kind: string) => lines.filter((l) => l.kind === kind).map((l) => l.text);
    expect(lines[0]).toMatchObject({ kind: "stops", at: { item: "Read", tab: "request" } });
    expect(of("stops").join("\n")).toMatch(/sign\(\)/);
    expect(of("supply")).toEqual(
      expect.arrayContaining([
        "API_TOKEN, a secret",
        expect.stringContaining("invoice.pdf"),
        expect.stringContaining("client.pem"),
      ])
    );
    expect(of("weak").filter((t) => t === "Careful")).toHaveLength(1);
    expect(of("weak").join("\n")).toMatch(/only the status is checked/);
    expect(of("weak").join("\n")).toMatch(/400 or 422/);
    expect(of("weak").join("\n")).toMatch(/1 entry of fields no longer in the request/);
    expect(of("data").join()).toMatch(/about 3 are made on each run/);
  });

  it("sums itself up in one line", () => {
    expect(readySummary([{ kind: "stops", text: "x" }], 1, "pytest")).toBe(
      "1 thing keeps the tests from running."
    );
    expect(readySummary([], 2, "mvn test")).toBe("Ready: set 2 variables and run mvn test");
    expect(readySummary([], 0, "pytest")).toBe("Ready: run pytest");
  });
});

describe("the Generate choices", () => {
  it("read what a file saved and leave out what this version doesn't know", () => {
    expect(
      readSettings(
        {
          target: "python-pytest",
          layout: "sideways",
          tags: ["a", 5],
          project: { groupId: "io.x" },
          extra: 1,
          allure: true,
          log: "never",
        },
        DEFAULT_SUITE_SETTINGS
      )
    ).toEqual({
      ...DEFAULT_SUITE_SETTINGS,
      target: "python-pytest",
      tags: ["a"],
      project: { ...DEFAULT_SUITE_SETTINGS.project, groupId: "io.x" },
      allure: true,
      log: "never",
    });
    expect(readSettings({ target: "cobol" }, DEFAULT_SUITE_SETTINGS)).toEqual(
      DEFAULT_SUITE_SETTINGS
    );
    expect(readSettings(null, DEFAULT_SUITE_SETTINGS)).toBe(DEFAULT_SUITE_SETTINGS);
  });

  it("name what is wrong with a class or a Maven project", () => {
    expect(settingProblems(DEFAULT_SUITE_SETTINGS)).toEqual({});
    expect(
      Object.keys(
        settingProblems({
          ...DEFAULT_SUITE_SETTINGS,
          className: "my class",
          project: { groupId: "1.x", artifactId: "a b", version: "" },
        })
      )
    ).toEqual(["className", "groupId", "artifactId", "version"]);
    expect(
      settingProblems({
        ...DEFAULT_SUITE_SETTINGS,
        target: "python-pytest",
        project: { groupId: "", artifactId: "", version: "" },
      })
    ).toEqual({});
  });

  it("make a method's name from the request's own, or its address", () => {
    const named = (name: string) =>
      methodNameOf(item("a", "curl https://a.io/users", { name }).parsed, 0);
    expect(named("Create account")).toBe("createAccount");
    expect(named("List Café orders (v2)")).toBe("listCafeOrdersV2");
    expect(named("200 OK")).toBe("test200OK");
    expect(named("new")).toBe("testNew");
    expect(named("日本")).toBe("testGet_users");
  });

  it("send a request with nothing designed to today's generator, and the rest to the suite's", () => {
    const plain = item("a", "curl https://a.io -H 'Authorization: Bearer t-123456'");
    expect(isDesigned(plain.parsed)).toBe(false);
    expect(isDesigned(item("a", "curl https://a.io", { name: "n", status: [204] }).parsed)).toBe(
      false
    );
    expect(isDesigned(item("a", "curl https://a.io", { tags: ["smoke"] }).parsed)).toBe(true);
    expect(isDesigned(item("a", "curl --cert c.pem https://a.io").parsed)).toBe(true);
    expect(isSuiteDesigned([plain], emptySuite())).toBe(false);
    expect(
      isSuiteDesigned([plain], { ...emptySuite(), hosts: { "https://a.io": { name: "X" } } })
    ).toBe(true);
  });

  it("leave out requests that are set aside, with the flows that need them", () => {
    const items = [
      item("a", "curl https://a.io/1"),
      item("b", "curl https://a.io/2", { off: true }),
    ];
    const job = suiteJob(
      items,
      {
        ...emptySuite(),
        flows: [
          {
            id: "f",
            name: "f",
            links: [],
            steps: [
              { id: "1", item: "a", kind: "step" },
              { id: "2", item: "b", kind: "step" },
            ],
          },
        ],
      },
      DEFAULT_SUITE_SETTINGS
    );
    expect(job.items.map((i) => i.id)).toEqual(["a"]);
    expect(job.suite.flows).toEqual([]);
  });

  it("name the suite's file after it", () => {
    expect(suiteFileName("Payments API")).toBe("payments-api.curlcraft.json");
    expect(suiteFileName("")).toBe("api-tests.curlcraft.json");
    expect(suiteFileName("日本")).toBe("api-tests.curlcraft.json");
  });
});

describe("options real cURLs carry", () => {
  it("--next gives several requests, and only global options carry over", () => {
    const parts = splitNext("curl -sS https://a.io/1 -H 'X-A: 1' --next https://a.io/2 -d x=1");
    expect(parts).toHaveLength(2);
    expect(parseCurl(parts[0]!).headers).toMatchObject({ "X-A": "1" });
    const second = parseCurl(parts[1]!);
    expect(second.method).toBe("POST");
    expect(second.headers ?? {}).not.toHaveProperty("X-A");
    expect(splitNext("curl 'https://a.io?q=--next'")).toHaveLength(1);
  });

  it("--url-query, -T and -r become part of the request", () => {
    expect(parseCurl("curl 'https://a.io?a=1' --url-query b=2").query_params).toEqual({
      a: "1",
      b: "2",
    });
    const upload = parseCurl("curl -T report.pdf https://a.io/files/");
    expect(upload.method).toBe("PUT");
    expect(parseCurl("curl -T report.pdf -X POST https://a.io/files").method).toBe("POST");
    expect(parseCurl("curl -r 0-99 https://a.io").headers).toMatchObject({ Range: "bytes=0-99" });
  });

  it("finds the headers a browser added, and only in a request a browser made", () => {
    const chrome = parseCurl(
      "curl https://a.io -H 'sec-ch-ua: x' -H 'User-Agent: M' -H 'Origin: https://a.io' -H 'Accept: application/json' -H 'priority: u=1'"
    );
    expect(browserHeaders(chrome)).toEqual(
      expect.arrayContaining([
        { name: "sec-ch-ua", ticked: true },
        { name: "Origin", ticked: false },
      ])
    );
    const left = removeHeaders(chrome, new Set(["sec-ch-ua", "User-Agent", "priority"]));
    expect(Object.keys(left.headers ?? {})).toEqual(["Origin", "Accept"]);
    expect(browserHeaders(parseCurl("curl https://a.io -H 'User-Agent: mine'"))).toEqual([]);
  });
});
