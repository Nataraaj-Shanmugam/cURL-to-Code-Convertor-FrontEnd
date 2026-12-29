import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { emptySuite } from "@/lib/design/defaults";
import { personalKind, personalValues, replacePersonal } from "@/lib/design/personal";
import { nameSecrets, toRetype } from "@/lib/design/secretNames";
import { withSource } from "@/lib/design/sources";
import { isSuiteFile, readSuiteFile, writeSuiteFile } from "@/lib/design/suiteFile";
import { generateSuite } from "@/lib/codegen/suite";
import { DEFAULT_SUITE_SETTINGS, suiteJob } from "@/lib/design/generateSettings";
import { redactParsedCurl } from "@/lib/utils/redaction";
import type { BatchItem } from "@/types/batch";
import type { TestDesign } from "@/types/design";

const item = (id: string, curl: string, design?: TestDesign): BatchItem => {
  const parsed = parseCurl(curl);
  return {
    id,
    name: id,
    originalCurl: curl,
    parsed: design ? { ...parsed, test_design: design } : parsed,
  };
};
const open = (text: string) => {
  const file = readSuiteFile(text);
  if ("problem" in file) throw new Error(file.problem);
  return file.content;
};
const code = async (items: readonly BatchItem[], target = DEFAULT_SUITE_SETTINGS.target) =>
  (await generateSuite(suiteJob(items, emptySuite(), { ...DEFAULT_SUITE_SETTINGS, target }))).files
    .map((f) => `${f.path}\n${f.content}`)
    .join("\n");

/** One request per place a secret can stand in. */
const SECRETS: Array<[string, string, string[]]> = [
  [
    "a bearer token and body secrets",
    `curl https://a.io/login -H 'Authorization: Bearer live-token-1' -H 'Content-Type: application/json' -d '{"user":"asha","password":"live-pw-2","otp":778899,"deep":{"token":"live-3"}}'`,
    ["live-token-1", "live-pw-2", "778899", "live-3"],
  ],
  ["a form", "curl https://a.io/login -d 'user=asha&password=live-pw-4'", ["live-pw-4"]],
  [
    "XML",
    "curl https://a.io/x -H 'Content-Type: application/xml' -d '<a><password>live-pw-5</password></a>'",
    ["live-pw-5"],
  ],
  [
    "parts, a cookie and a basic sign-in",
    "curl https://a.io/x -F password=live-pw-6 -u bob:live-pw-7 -b 'sid=live-sid-8'",
    ["live-pw-6", "live-pw-7", "live-sid-8"],
  ],
  [
    "a key as the user name",
    "curl https://a.io/x -u sk_live_abcdef123456:",
    ["sk_live_abcdef123456"],
  ],
  [
    "query and header keys",
    "curl 'https://a.io/x?api_key=live-key-9' -H 'X-Api-Key: live-key-10'",
    ["live-key-9", "live-key-10"],
  ],
  [
    "digest, a proxy and a certificate",
    "curl https://a.io/x --digest -u bob:live-pw-11 -x http://pu:live-pw-12@proxy:8080 --cert client.pem:live-pw-13 --key k.pem",
    ["live-pw-11", "live-pw-12", "live-pw-13"],
  ],
];

describe("a suite as a file", () => {
  it.each(SECRETS)(
    "holds no value of %s, and gives the same tests again",
    async (_what, curl, secrets) => {
      const items = [item("a", curl)];
      const text = writeSuiteFile(items, emptySuite("S"), { target: "python-pytest" });
      for (const secret of secrets) expect(text).not.toContain(secret);
      const opened = open(text);
      expect(toRetype(opened.items[0]!.parsed)).toBe(0);
      for (const target of ["java-restassured", "playwright-ts", "python-pytest"] as const)
        expect(await code(opened.items, target)).toBe(await code(items, target));
    }
  );

  it("keeps two tokens apart by the names they got while their values were known", () => {
    const text = writeSuiteFile(
      [
        item("a", "curl https://a.io/1 -H 'Authorization: Bearer one-111'"),
        item("b", "curl https://a.io/2 -H 'Authorization: Bearer two-222'"),
      ],
      emptySuite(),
      null
    );
    expect(text).toContain("${API_TOKEN}");
    expect(text).toContain("${API_TOKEN_2}");
    const names = open(text).items.map((i) => i.parsed.test_design?.secretNames);
    expect(names).toEqual([
      { "header Authorization": "API_TOKEN" },
      { "header Authorization": "API_TOKEN_2" },
    ]);
  });

  it("hides a value the user made a secret, in the request and its rows", () => {
    const base = item(
      "a",
      `curl https://a.io -H 'Content-Type: application/json' -d '{"iban":"DE1234567"}'`
    );
    const parsed = withSource(base.parsed, "/iban", { kind: "secret", name: "IBAN" });
    const text = writeSuiteFile([{ ...base, parsed }], emptySuite(), null);
    expect(text).not.toContain("DE1234567");
    expect(text).toContain("${IBAN}");
  });

  it("brings back flows, environments and settings", () => {
    const suite = {
      ...emptySuite("Payments"),
      environments: [
        { name: "default", values: {} },
        { name: "qa", values: { BASE_URL: "https://qa.io" } },
      ],
      flows: [
        {
          id: "f",
          name: "main",
          steps: [{ id: "s", item: "a", kind: "step" as const }],
          links: [],
        },
      ],
    };
    const file = open(
      writeSuiteFile([item("a", "curl https://a.io")], suite, { target: "playwright-ts" })
    );
    expect(file.suite).toEqual(suite);
    expect(file.settings).toEqual({ target: "playwright-ts" });
    expect(file.newer).toBe(false);
  });

  it("writes the same text for the same suite, one row per line", () => {
    const items = [item("a", "curl https://a.io?b=1")];
    const text = writeSuiteFile(items, emptySuite(), null);
    expect(writeSuiteFile(open(text).items, emptySuite(), null)).toBe(text);
    expect(isSuiteFile(text)).toBe(true);
    expect(isSuiteFile('{"info":{}}')).toBe(false);
  });

  it("opens a request exported by today's version", () => {
    const text = JSON.stringify(parseCurl("curl -X DELETE https://a.io/x"));
    expect(open(text).items).toHaveLength(1);
  });

  it("names the line of a damaged file, and opens nothing", () => {
    expect(readSuiteFile('{\n  "curlcraft": 1,\n  "requests": [\n    oops\n  ]\n}')).toEqual({
      problem: expect.stringMatching(/^Line 4:/),
    });
    expect(readSuiteFile("[]")).toHaveProperty("problem");
    expect(readSuiteFile('{"a":1}')).toHaveProperty("problem");
    expect(readSuiteFile('{"curlcraft":1}')).toEqual({
      problem: expect.stringContaining('"requests"'),
    });
    expect(readSuiteFile('{"curlcraft":1,"requests":[{"name":"Pay","request":{}}]}')).toEqual({
      problem: expect.stringContaining('Request 1 ("Pay")'),
    });
  });

  it("opens a file of a newer version and says so", () => {
    const text = writeSuiteFile([item("a", "curl https://a.io")], emptySuite(), null);
    expect(open(text.replace('"curlcraft": 1', '"curlcraft": 9')).newer).toBe(true);
  });

  it("asks for a value only when nothing says which variable holds it", () => {
    const { parsed } = item(
      "a",
      "curl https://a.io -H 'Authorization: Bearer live-1' -H 'X-Api-Key: live-2'"
    );
    expect(toRetype(parsed)).toBe(0);
    expect(toRetype(redactParsedCurl(parsed))).toBe(2);
    const [named] = nameSecrets([{ parsed }]);
    expect(toRetype(redactParsedCurl(named!.parsed))).toBe(0);
  });
});

describe("personal data", () => {
  it.each([
    ["asha.rao@bank.in", "email"],
    ["+91 98450 12345", "phone"],
    ["4539 1488 0343 6467", "card"],
    ["998877665544", "long number"],
  ])("%s may be a real person's", (value, kind) => {
    expect(personalKind(value)).toMatchObject({ kind });
  });
  it.each([
    "asha@example.com",
    "2026-12-29T10:00:00Z",
    "4111111111111111",
    "12345",
    "hello",
    "0000000000",
  ])("%s is not", (value) => expect(personalKind(value)).toBeNull());

  it("is replaced in the request and in its rows", () => {
    const one = item(
      "a",
      `curl https://a.io -H 'Content-Type: application/json' -d '{"email":"asha@bank.in","copy":"asha@bank.in","account":998877665544}'`,
      {
        cases: {
          fields: [{ place: "/email", good: [{ value: { json: '"ravi@bank.in"' } }], bad: [] }],
          combine: "each",
          rules: [],
          pinned: [],
          deleted: [],
        },
      }
    );
    const found = personalValues([one]);
    expect(found.map((f) => f.value)).toEqual(["asha@bank.in", "998877665544", "ravi@bank.in"]);
    const parsed = found.reduce((p, f) => replacePersonal(p, f.value, f.madeUp), one.parsed);
    expect(JSON.stringify(parsed)).not.toMatch(/bank\.in|998877665544/);
    expect(personalValues([{ ...one, parsed }])).toEqual([]);
  });

  it("leaves secrets out of the list: they are not saved anyway", () => {
    expect(personalValues([item("a", "curl https://a.io -d 'password=998877665544'")])).toEqual([]);
  });
});
