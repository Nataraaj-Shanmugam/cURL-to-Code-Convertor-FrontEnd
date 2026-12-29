/** What a saved suite and its cURLs say once a secret was changed, moved or written another way. */
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { EMPTY_TABLE, expandCases } from "@/lib/design/cases";
import { emptySuite } from "@/lib/design/defaults";
import { readCommands } from "@/lib/design/incoming";
import { withImportedDesign } from "@/lib/design/importDesign";
import { listPlaces } from "@/lib/design/places";
import { readyList } from "@/lib/design/ready";
import { safeSuite } from "@/lib/design/safeSuite";
import { hideInOriginal, maskValues, safeRequest, setValue } from "@/lib/design/setValue";
import { namePathPart, sameValues } from "@/lib/design/sources";
import { suggestValues } from "@/lib/design/suggest";
import { readSuiteFile, writeSuiteFile } from "@/lib/design/suiteFile";
import { deriveItemName, deriveMethodName } from "@/lib/hooks/useBatchEditor";
import { redactScript } from "@/lib/parsers/scriptSecrets";
import type { BatchItem } from "@/types/batch";
import type { TestDesign } from "@/types/design";
import type { ParsedCurl } from "@/types/curl";

const JSON_TYPE = `-H 'Content-Type: application/json'`;
const secret = (name: string) => ({ kind: "secret" as const, name });
const keep = (parsed: ParsedCurl, sources: TestDesign["sources"], more: TestDesign = {}) => ({
  ...parsed,
  test_design: { ...parsed.test_design, sources, ...more },
});
const item = (id: string, parsed: ParsedCurl): BatchItem => ({
  id,
  name: id,
  originalCurl: "",
  parsed,
  baseline: parsed,
});

describe("a chosen secret in the command as it was pasted", () => {
  const curl = `curl 'https://a.example.com/x?q=rot%2Fate+me' -H 'X-Tenant: acme-ninety' ${JSON_TYPE} -d '{"note":"it'\\''s \\"mine\\"","n":77123}'`;
  const sources = {
    "query q": secret("Q"),
    "header X-Tenant": secret("TENANT"),
    "/note": secret("NOTE"),
    "/n": secret("N"),
  };
  const parsed = keep(parseCurl(curl), sources);
  const left = (text: string | null) =>
    ["ate+me", "acme-ninety", "mine", "77123"].filter((v) => (text ?? "").includes(v));

  it("is hidden in every spelling", () => {
    const shown = hideInOriginal(curl, curl, parsed, "*");
    expect(left(shown)).toEqual([]);
    expect(shown).toContain("X-Tenant: *");
  });

  it("is hidden after it was edited or deleted", () => {
    const edited = setValue(parsed, "header X-Tenant", '"other-one"');
    expect(left(hideInOriginal(curl, curl, edited, "*"))).toEqual([]);
    const { headers: _gone, ...rest } = parsed;
    expect(left(hideInOriginal(curl, curl, rest as ParsedCurl, "*"))).toEqual([]);
  });

  it("is left alone when nothing was chosen, and dropped when the command can't be read", () => {
    expect(hideInOriginal(curl, curl, parseCurl(curl))).toBe(curl);
    expect(hideInOriginal("nonsense", "nonsense", parsed)).toBeNull();
  });

  it("is hidden however JSON, XML, a shell or an address writes it", () => {
    for (const text of ["a/b c", "a\\/b c", "a%2fb%20c", "a%2Fb+c", "a\\u002fb c"])
      expect(maskValues(`<${text}>`, ["a/b c"], "*")).toBe("<*>");
    expect(maskValues("x &lt;b&gt;&amp; y", ["<b>&"], "*")).toBe("x * y");
    expect(maskValues("say \\\\u00e9t\\\\u00E9", ["été"], "*")).toBe("say *");
  });
});

describe("a chosen secret that the design repeats", () => {
  const parsed = keep(
    parseCurl(
      `curl 'https://a.example.com/x?key=qq%20zz' ${JSON_TYPE} -d '{"list":[{"word":"blue-moon"}],"b":1}'`
    ),
    { "query key": secret("KEY"), "/list/0/word": secret("PIN") },
    {
      checks: [
        { id: "c", kind: "contains", text: "answer blue-moon" },
        { id: "d", kind: "field", path: "$.a", op: "equals", value: '{"z":"blue-moon"}' },
      ] as TestDesign["checks"],
      cases: {
        ...EMPTY_TABLE,
        fields: [
          {
            place: "/list",
            good: [{ id: "1", value: { json: '[{"word":"blue-moon"},{"word":"new"}]' } }],
            bad: [],
          },
        ],
      } as unknown as TestDesign["cases"],
    }
  );

  it("is out of the address, the checks and the cases", () => {
    const text = JSON.stringify(safeRequest(parsed));
    expect(text).not.toMatch(/blue-moon|qq.{1,3}zz/);
    expect(text).toContain("new");
  });

  it("is not copied into a suggested value, and not into a row's name", () => {
    const list = listPlaces(parsed).find((p) => p.place === "/list")!;
    expect(list.holds).toBe(true);
    expect(JSON.stringify(suggestValues(list))).not.toContain("blue-moon");
    const rows = expandCases(parsed.test_design.cases!, {
      places: listPlaces(parsed),
      status: [200],
      badValueStatus: [400],
    });
    expect(rows.accepted.map((r) => r.name).join()).not.toContain("blue-moon");
  });

  it("says after reopening that a case lost its value", () => {
    const reopened = item("a", safeRequest(parsed));
    expect(readyList([reopened], emptySuite("s"), null).map((l) => l.text)).toContain(
      "a: 1 case value was left out when the suite was saved, because it was secret"
    );
  });
});

describe("a secret in the address", () => {
  const parsed = namePathPart(
    parseCurl("curl https://a.example.com/reset/tok-8891/go"),
    2,
    "resetToken"
  );

  it("is out of the names made from the address", () => {
    expect(deriveItemName(parsed, 1)).toBe("GET /reset/{resetToken}/go");
    expect(deriveMethodName(parsed, 1)).toBe("testGet_reset_resetToken_go");
    const id = namePathPart(parseCurl("curl https://a.example.com/users/8891"), 2, "userId");
    expect(deriveItemName(id, 1)).toBe("GET /users/8891");
    expect(deriveItemName(keep(id, { "path userId": secret("U") }), 1)).toBe("GET /users/{userId}");
  });
});

describe("the environments table", () => {
  const items = [
    {
      parsed: keep(parseCurl("curl https://a.example.com/x?a=1"), { "query a": secret("PARTNER") }),
    },
  ];
  const suite = {
    ...emptySuite("s"),
    hosts: { "https://a.example.com": { name: "AUTH_BASE_URL" } },
    environments: [
      {
        name: "stage",
        values: {
          AUTH_BASE_URL: "b.example.com",
          PARTNER: "p-9",
          API_TOKEN: "made-up-1",
          LANG: "en",
        },
      },
    ],
  };

  it("keeps hosts and settings, and no value of a secret", () => {
    expect(safeSuite(suite, items).environments[0]!.values).toEqual({
      AUTH_BASE_URL: "b.example.com",
      LANG: "en",
    });
  });
});

describe("a suite file", () => {
  it("with one id twice opens with both requests apart", () => {
    const a = item("a", parseCurl("curl https://a.example.com/one"));
    const read = readSuiteFile(writeSuiteFile([a, { ...a, name: "b" }], emptySuite("s"), null));
    const ids = ("content" in read ? read.content.items : []).map((i) => i.id);
    expect(new Set(ids).size).toBe(2);
  });
});

describe("an imported secret that is part of a longer text", () => {
  const imported = { secrets: [{ name: "resetKey", value: "zz-made-up-9" }] };
  const read = (curl: string) => withImportedDesign(parseCurl(curl), imported, new Set());

  it("takes the whole part of an address", () => {
    const parsed = read("curl https://a.example.com/r/key-zz-made-up-9");
    expect(parsed.path_template).toBe("/r/{resetKey}");
  });

  it("goes back to its name where it has no place of its own", () => {
    const parsed = read(
      `curl https://zz-made-up-9.example.com/r -u 'me-zz-made-up-9:pw' -H 'Content-Type: text/plain' -d 'say zz-made-up-9'`
    );
    expect(parsed.base_url).toBe("https://{{resetKey}}.example.com");
    expect(parsed.data).toBe("say {{resetKey}}");
    expect(parsed.auth_config?.user).toBe("me-{{resetKey}}");
    expect(JSON.stringify(parsed)).not.toContain("zz-made-up-9");
  });
});

describe("a script", () => {
  it.each([
    [
      "far from the call",
      `const a = 'made up words';\n\n\nconst b = 1;\n\nlet h = CryptoJS.HmacSHA256(body, a);`,
    ],
    ["the line above its name", `const v = 'made up words';\npm.environment.set("token", v);`],
    ["in one statement", `send({\n  a: 'made up words',\n  b: 2,\n  c: 3,\n  token: t,\n});`],
  ])("hides a key %s", (_, code) => {
    expect(redactScript(code)).not.toContain("made up words");
  });

  it("keeps what has nothing to do with a secret", () => {
    const code = `pm.test("ok", () => {\n  pm.expect(x.name).to.eql("Ann Lee");\n});`;
    expect(redactScript(code)).toBe(code);
  });
});

describe("several commands", () => {
  it("are told apart when one has bash's own quotes", () => {
    const text = `curl https://a.example.com/1 -d $'it\\'s'\ncurl https://a.example.com/2`;
    expect(readCommands([{ curl: text }]).items).toHaveLength(2);
  });
});

describe("the same value elsewhere", () => {
  it("counts a short one under the same name when the user picked the requests", () => {
    const items = ["1", "2"].map((id) => item(id, parseCurl("curl 'https://a.example.com/x?v=2'")));
    const from = { item: "1", place: "query v" };
    expect(sameValues(items, from, '"2"')).toEqual([]);
    expect(sameValues(items, from, '"2"', true)).toHaveLength(1);
  });
});
