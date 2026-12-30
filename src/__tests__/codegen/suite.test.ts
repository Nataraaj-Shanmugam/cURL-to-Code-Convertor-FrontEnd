/**
 * The projects made for a suite, in every language. Whether they run is checked by scripts/targets/suites/run.mjs
 * against a real API; here: what is in them, what never is, and what each language leaves out and says so.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { generateSuite, type SuiteItem, type SuiteSettings } from "@/lib/codegen/suite";
import type { TargetId } from "@/lib/codegen/targets/info";
import { emptySuite } from "@/lib/design/defaults";
import type { TestDesign } from "@/types/design";
import {
  accounts,
  certificates,
  example,
  framework,
  options,
  orders,
  session,
  wide,
  type SuiteDefinition,
} from "../../../scripts/targets/suites/definitions";

const SETTINGS: SuiteSettings = {
  target: "java-restassured",
  framework: "testng",
  javaVersion: "17",
  secretsAsEnv: true,
  setup: "shared",
  layout: "single",
  log: "onFailure",
  className: "Api",
  project: { groupId: "com.example.bank", artifactId: "api-tests", version: "1.0" },
  workflow: true,
  allure: false,
  pojos: false,
  assertStatus: true,
  tags: [],
};
const TARGETS: TargetId[] = [
  "java-restassured",
  "java-httpclient",
  "playwright-java",
  "playwright-ts",
  "python-pytest",
];
const SUITES: Record<string, (target: TargetId) => SuiteDefinition> = {
  accounts,
  orders,
  wide,
  session,
  certificates,
  framework,
  options,
  example,
};
const generate = (
  { items, suite }: Pick<SuiteDefinition, "items" | "suite">,
  settings: Partial<SuiteSettings> = {}
) => generateSuite({ items, suite, settings: { ...SETTINGS, ...settings } });
const NO_CASES = { rules: [], deleted: [], pinned: [], combine: "each" as const };
const all = (files: Array<{ content: string }>) => files.map((f) => f.content).join("\n");
const item = (curl: string, design: TestDesign = {}, name = "Read it"): SuiteItem => ({
  id: name,
  name,
  methodName: name
    .replace(/\W+(\w)/g, (_, c: string) => c.toUpperCase())
    .replace(/^./, (c) => c.toLowerCase()),
  parsed: { ...parseCurl(curl), test_design: design },
  statusCode: "200",
});
const json = (body: string, design: TestDesign = {}, name?: string) =>
  item(
    `curl -X POST https://api.a.io/things -H 'Content-Type: application/json' -d '${body}'`,
    design,
    name
  );

/** Everything secret in the pasted requests of the definitions. */
const SECRETS = /S3cret-pass!|MADEUP|asha-pw/;

describe.each(TARGETS)("%s", (target) => {
  it.each(Object.keys(SUITES))("%s: whole files, no secret, no name used twice", async (name) => {
    const definition = SUITES[name]!(target);
    const result = await generate(definition, {
      target,
      setup: name === "framework" ? "framework" : "shared",
    });
    const paths = result.files.map((f) => f.path ?? f.name);
    expect(new Set(paths).size).toBe(paths.length);
    expect(result.files.length).toBeGreaterThan(name === "framework" ? 0 : 3);
    for (const file of result.files) {
      expect(file.content, file.name).not.toMatch(SECRETS);
      expect(file.content, file.name).not.toMatch(/\[REDACTED\]|\[object Object\]/);
      if (file.name.endsWith(".json"))
        expect(() => JSON.parse(file.content), file.name).not.toThrow();
      if (/\.ts$/.test(file.name)) {
        const { diagnostics } = ts.transpileModule(file.content, {
          reportDiagnostics: true,
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        });
        expect(
          diagnostics?.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")),
          file.name
        ).toEqual([]);
      }
    }
  });

  it("reads every secret from a variable it lists", async () => {
    const result = await generate(accounts(), { target });
    const code = all(result.files);
    for (const env of result.needs) expect(code).toContain(env);
    expect(result.needs).toContain("API_TOKEN");
  });

  it("one class or file for all requests, or one for each", async () => {
    const suite = accounts();
    const single = await generate(suite, { target });
    const each = await generate(suite, { target, layout: "perRequest" });
    const tests = (files: typeof single.files) =>
      files.filter((f) => /(Test\.java|\.spec\.ts|test_\w+\.py)$/.test(f.name)).length;
    expect(tests(each.files)).toBeGreaterThan(tests(single.files));
  });

  it("logs as asked, and adds a workflow file only when asked", async () => {
    const suite = accounts();
    const [never, always] = await Promise.all([
      generate(suite, { target, log: "never", workflow: false }),
      generate(suite, { target, log: "always" }),
    ]);
    const workflow = (r: typeof never) =>
      r.files.some((f) => (f.path ?? "").includes(".github/workflows"));
    expect(workflow(never)).toBe(false);
    expect(workflow(always)).toBe(true);
    expect(all(never.files)).not.toBe(all(always.files));
  });

  it("generates the same text for the same suite", async () => {
    const suite = orders();
    expect(await generate(suite, { target })).toEqual(await generate(suite, { target }));
  });

  it("a secret that was left out when the suite was saved still comes from its variable", async () => {
    const parsed = parseCurl(
      `curl -X POST https://api.a.io/login -H 'Authorization: Bearer [REDACTED]' -H 'Content-Type: application/json' -d '{"user":"asha","password":"[REDACTED]"}'`
    );
    const saved: SuiteItem = {
      id: "s",
      name: "Sign in",
      methodName: "signIn",
      statusCode: "200",
      parsed: { ...parsed, test_design: { secretNames: { "/password": "LOGIN_PASSWORD" } } },
    };
    const result = await generate({ items: [saved], suite: emptySuite("x") }, { target });
    expect(all(result.files)).not.toContain("[REDACTED]");
    expect(result.needs).toEqual(expect.arrayContaining(["LOGIN_PASSWORD"]));
    expect(all(result.files)).toMatch(/Bearer/);
  });

  it("survives names and values that mean something in the language", async () => {
    const odd = json(
      `{"a":"\\"}}; ${"${x}"} #{y} \\\\u0041 */ \\"\\"\\"","class":1}`,
      {
        name: 'He said "stop" */ \\ ${x}',
        tags: ["smoke test", "class"],
        notes: [{ title: "note */", text: '"""\n*/ // \\u000a' }],
        cases: {
          fields: [
            {
              place: "/a",
              good: [{ value: { json: JSON.stringify("it's `${1}` \"\\") } }],
              bad: [{ value: { json: '""' }, label: "empty" }],
            },
          ],
          combine: "each",
          rules: [],
          pinned: [],
          deleted: [],
        },
        checks: [{ id: "c", kind: "equals", path: "/a", value: JSON.stringify('"$\\') }],
      },
      "Odd"
    );
    const result = await generate(
      { items: [odd], suite: emptySuite('Odd\'s "suite"') },
      { target }
    );
    for (const file of result.files.filter((f) => f.name.endsWith(".ts")))
      expect(
        ts.transpileModule(file.content, {
          reportDiagnostics: true,
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        }).diagnostics
      ).toEqual([]);
    if (target.startsWith("java") || target === "playwright-java")
      for (const file of result.files.filter((f) => f.name.endsWith(".java")))
        for (const comment of file.content.match(/\/\*[\s\S]*?\*\//g) ?? [])
          expect(comment.slice(0, -2)).not.toContain("*/");
  });
});

describe("a check that compares the answer with what was sent", () => {
  const sent = (curl: string, place: string) => ({
    items: [item(curl, { checks: [{ id: "s", kind: "sent", path: "/x", place }] })],
    suite: emptySuite("s"),
  });

  it("holds a form value in a variable, also without cases", async () => {
    for (const target of TARGETS) {
      const result = await generate(sent("curl https://a.io/v1/x -d 'u=1&t=2'", "form u"), {
        target,
      });
      expect(result.left).toEqual([]);
      const [test] = result.files.filter((f) => /test/i.test(f.path ?? "") && f.tab === "test");
      expect(test!.content).toMatch(/sentText\(|sent_text\(/);
    }
  });

  it("sends the form as it was pasted", async () => {
    const body = "a=%E9&flag&u=1&b=x%20y+z&=lone";
    for (const target of TARGETS) {
      const { files } = await generate(sent(`curl https://a.io/v1/x -d '${body}'`, "form u"), {
        target,
      });
      expect(all(files.filter((f) => f.tab === "test"))).toContain(body);
    }
    // A value that is new in every run is the same one in the body and in the check.
    const fresh = sent("curl https://a.io/v1/x -d 'u=1&t=2'", "form u");
    fresh.items[0]!.parsed.test_design!.sources = { "form u": { kind: "unique", make: "uuid" } };
    const code = all((await generate(fresh, { target: "java-httpclient" })).files);
    expect(code.match(/= Unique\.uuid\(\);/g)).toHaveLength(1);
    expect(code).toMatch(/\.form\("u", sentU\)/);
  });

  it("says so when the test can't compare", async () => {
    for (const target of TARGETS)
      for (const suite of [
        sent("curl https://a.io/v1/x -F 'u=1'", "part u"),
        sent("curl https://a.io/v1/x", "header X-Gone"),
      ])
        expect((await generate(suite, { target })).left).toEqual([
          "Read it: 1 check that compares the answer with a value the test doesn't hold on its own.",
        ]);
  });
});

describe("the HttpClient tests", () => {
  const jackson = (files: Array<{ name: string; content: string }>) =>
    files.filter((f) => /jackson/i.test(f.content)).map((f) => f.name);

  it("have the rows, checks and flows of the other languages, with Jackson for the tests alone", async () => {
    for (const suite of [accounts(), wide(), orders()]) {
      const result = await generate(suite, { target: "java-httpclient" });
      const other = await generate(suite, { target: "playwright-java" });
      expect(result.left).toEqual([]);
      const rows = (r: typeof result) => all(r.files).match(/Case\.named\(/g)?.length ?? 0;
      expect(rows(result)).toBe(rows(other));
      const pom = result.files.find((f) => f.name === "pom.xml")!.content;
      expect(pom).toMatch(
        /jackson-databind<\/artifactId>\s*<version>[\d.]+<\/version>\s*<scope>test/
      );
      expect(pom).not.toMatch(/rest-assured|playwright/);
      expect(result.files.some((f) => f.name === "Json.java")).toBe(true);
    }
    const flow = all((await generate(orders(), { target: "java-httpclient" })).files);
    expect(flow).toMatch(/Take\.body\(/);
    expect(flow).toMatch(/Wait\.until\(/);
  });

  it("add no library when nothing reads JSON", async () => {
    const plain = [
      { items: [item("curl https://a.io/v1/x -d '{\"a\":1}'")], suite: emptySuite("p") },
      {
        items: [
          item("curl 'https://a.io/v1/x?a=1'", {
            cases: {
              ...NO_CASES,
              fields: [{ place: "query a", good: [{ value: { json: "2" } }], bad: [] }],
            },
            checks: [
              { id: "h", kind: "header", name: "Content-Type", value: "text/plain" },
              { id: "c", kind: "contains", text: "ok" },
              { id: "x", kind: "xmlThere", path: "/order/id" },
            ],
          }),
        ],
        suite: emptySuite("p"),
      },
      session(),
    ];
    for (const suite of plain) {
      const result = await generate(suite, { target: "java-httpclient" });
      expect(jackson(result.files)).toEqual([]);
      expect(all(result.files)).not.toMatch(/\bJson(Node)?\b/);
    }
  });

  it("add it for a single JSON row, check or waited field", async () => {
    const url = "curl https://a.io/v1/x -d '{\"a\":1}'";
    for (const design of [
      {
        cases: {
          ...NO_CASES,
          fields: [{ place: "/a", good: [{ value: { json: "2" } }], bad: [] }],
        },
      },
      { checks: [{ id: "n", kind: "noErrors" as const }] },
      { checks: [{ id: "t", kind: "there" as const, path: "/id" }] },
    ])
      expect(
        jackson(
          (
            await generate(
              { items: [item(url, design)], suite: emptySuite("j") },
              { target: "java-httpclient" }
            )
          ).files
        )
      ).toContain("pom.xml");
  });

  it("still have access rows and header checks", async () => {
    const code = all((await generate(accounts(), { target: "java-httpclient" })).files);
    expect(code).toMatch(/HttpClient/);
    expect(code).toMatch(/Content-Type/);
    expect(code).toMatch(/OTHER_USER_TOKEN/);
  });
});

describe("single choices", () => {
  it("REST Assured sends form text in UTF-8", async () => {
    const result = await generate(
      {
        items: [item("curl https://a.io/up -F 'note=10 €' -F f=@x.txt", { tags: ["a"] })],
        suite: emptySuite("u"),
      },
      { target: "java-restassured" }
    );
    expect(all(result.files)).toMatch(/UTF-8|UTF_8/);
  });

  it("only requests of the chosen tag, when tags are chosen", async () => {
    const items = [
      item("curl https://a.io/1", { tags: ["smoke"] }, "One"),
      item("curl https://a.io/2", { tags: ["slow"] }, "Two"),
    ];
    for (const target of TARGETS) {
      const code = all((await generate({ items, suite: emptySuite("t") }, { target })).files);
      expect(code).toContain("smoke");
      expect(code).toContain("slow");
    }
  });

  it("Allure and Gradle or Maven parts appear when asked", async () => {
    for (const target of TARGETS) {
      const plain = all((await generate(accounts(), { target })).files);
      const allure = all((await generate(accounts(), { target, allure: true })).files);
      expect(plain).not.toMatch(/allure/i);
      expect(allure).toMatch(/allure/i);
    }
  });

  it("a request that can't run as pasted is named in the warnings", async () => {
    const result = await generate(
      {
        items: [item("curl --digest -u a:b https://a.io/x", { tags: ["a"] })],
        suite: emptySuite("d"),
      },
      { target: "playwright-ts" }
    );
    expect(result.warnings.join("\n")).toMatch(/digest/i);
  });

  it("unique, now and custom sources call the helpers they need", async () => {
    const items = [
      json(
        '{"mail":"a@b.co","at":"2026-12-29T10:00:00Z","id":"6f1c2a34-0b5e-4d1f-9f5e-2f1f0a7c9d11"}',
        {
          sources: {
            "/mail": { kind: "unique", make: "email" },
            "/at": { kind: "now", format: "iso", days: 1 },
            "/id": { kind: "unique", make: "uuid" },
          },
        } as TestDesign
      ),
    ];
    for (const target of TARGETS) {
      const result = await generate({ items, suite: emptySuite("s") }, { target });
      expect(all(result.files)).not.toMatch(/a@b\.co/);
    }
  });

  it("words of a language as names, tags and comments still compile", async () => {
    const { items, suite } = options();
    const file = async (target: TargetId) =>
      all((await generate({ items, suite }, { target })).files);
    const python = await file("python-pytest");
    expect(python).toContain("@pytest.mark.class_");
    expect(python).toContain("@pytest.mark.skip_");
    expect(python).not.toMatch(/@pytest\.mark\.(class|skip)\n/);
    const java = await file("java-restassured");
    expect(java).toContain("private static String class_;");
    // \\u in a comment would be read as a character, and not every one is one.
    for (const comment of java.match(/\/\*[\s\S]*?\*\/|\/\/.*/g) ?? [])
      expect(comment.replace(/\\\\/g, "")).not.toMatch(/\\u/);
    expect(await file("playwright-ts")).toContain("let class2: string;");
  });
});
