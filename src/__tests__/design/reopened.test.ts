/** What a saved suite and its cURLs say once a secret was changed, moved or written another way. */
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { requestCredentials } from "@/lib/design/credentials";
import { itemFromEntry } from "@/lib/hooks/useWorkspace";
import {
  redactBatchSnapshot,
  rememberBatchRequest,
  resolveBatchRestore,
} from "@/lib/utils/batchStorage";
import { applyComparison, compareSuites } from "@/lib/design/compare";
import { EMPTY_TABLE, expandCases } from "@/lib/design/cases";
import { generateSuite } from "@/lib/codegen/suite";
import { DEFAULT_SUITE_SETTINGS, suiteJob } from "@/lib/design/generateSettings";
import { toRetype } from "@/lib/design/secretNames";
import { emptySuite } from "@/lib/design/defaults";
import { readCommands } from "@/lib/design/incoming";
import { listPlaces } from "@/lib/design/places";
import { suiteSettings } from "@/lib/design/settings";
import { readyList } from "@/lib/design/ready";
import { safeSuite } from "@/lib/design/safeSuite";
import { hideInOriginal, maskValues, safeRequest, setValue } from "@/lib/design/setValue";
import { namePathPart, sameValues } from "@/lib/design/sources";
import { suggestValues } from "@/lib/design/suggest";
import { readSuiteFile, writeSuiteFile } from "@/lib/design/suiteFile";
import { deriveItemName, deriveMethodName } from "@/lib/hooks/useBatchEditor";
import { convertImport } from "@/lib/parsers/importRequests";
import { redactScript } from "@/lib/parsers/scriptSecrets";
import type { BatchItem } from "@/types/batch";
import type { TestDesign } from "@/types/design";
import type { ParsedCurl } from "@/types/curl";
import type { PostmanCollection } from "@/types/import";

const same = (text: string) => text;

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
    const shown = hideInOriginal(same, curl, parsed, "*");
    expect(left(shown)).toEqual([]);
    expect(shown).toContain("X-Tenant: *");
  });

  it("is hidden after it was edited or deleted", () => {
    const edited = setValue(parsed, "header X-Tenant", '"other-one"');
    expect(left(hideInOriginal(same, curl, edited, "*"))).toEqual([]);
    const { headers: _gone, ...rest } = parsed;
    expect(left(hideInOriginal(same, curl, rest as ParsedCurl, "*"))).toEqual([]);
  });

  it("is left alone when nothing was chosen, and dropped when the command can't be read", () => {
    expect(hideInOriginal(same, curl, parseCurl(curl))).toBe(curl);
    expect(hideInOriginal(same, "nonsense", parsed)).toBeNull();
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

describe("what Postman marks as secret", () => {
  const read = (
    request: object,
    vars: Record<string, string>,
    edit: (curl: string) => string = (curl) => curl
  ) => {
    const { requests } = convertImport(
      "postman",
      {
        info: { name: "c" },
        variable: Object.entries(vars).map(([key, value]) => ({
          key,
          value,
          ...(!key.startsWith("plain") && { type: "secret" }),
        })),
        item: [{ name: "r", request: { method: "POST", ...request } }],
      } as unknown as PostmanCollection,
      null
    );
    const { items } = readCommands(requests.map((r) => ({ curl: edit(r.curlCommand), from: r })));
    const parsed = items[0]!.parsed;
    return { parsed, sources: parsed.test_design?.sources, curl: items[0]!.originalCurl! };
  };
  const text = (raw: string) => ({ mode: "raw", raw, options: { raw: { language: "text" } } });
  const VALUE = "zz-made-up-9";

  it("takes the whole part of an address", () => {
    const { parsed, sources, curl } = read(
      { url: "https://a.example.com/r/key-{{ref}}" },
      { ref: VALUE }
    );
    expect(parsed.path_template).toBe("/r/{refPart}");
    expect(parsed.test_design?.pathValues).toEqual({ refPart: `key-${VALUE}` });
    expect(sources).toEqual({ "path refPart": secret("REF_PART") });
    expect(curl).toContain("/r/key-{{ref}}");
  });

  it("goes back to its name where it has no place of its own", () => {
    const { parsed, curl } = read(
      { url: "https://{{key}}.example.com/r", body: text("say {{key}}") },
      { key: VALUE }
    );
    expect(parsed.base_url).toBe("https://{{key}}.example.com");
    expect(parsed.data).toBe("say {{key}}");
    expect(JSON.stringify(parsed) + curl).not.toContain(VALUE);
    expect(readyList([item("a", parsed)], emptySuite("s"), null)[0]!.text).toContain("{{key}}");
    expect(suiteSettings([item("a", parsed)], emptySuite("s"))[0]!.value).toBeNull();
  });

  it("is a variable as the user of a sign-in, hidden in every copy", () => {
    const { parsed, sources, curl } = read(
      {
        url: "https://a.example.com/r",
        auth: {
          type: "basic",
          basic: [
            { key: "username", value: "{{who}}" },
            { key: "password", value: "{{pw}}" },
          ],
        },
      },
      { who: VALUE, pw: "made-up-2" }
    );
    expect(parsed.auth_config).toMatchObject({ user: VALUE, password: "made-up-2" });
    expect(sources).toEqual({ "auth user": secret("WHO") });
    expect(curl).not.toMatch(/made-up/);
    expect(JSON.stringify(safeRequest(parsed))).not.toMatch(/made-up/);
    expect(writeSuiteFile([item("a", parsed)], emptySuite("s"), null)).not.toMatch(/made-up/);
  });

  it("changes nothing else that has the same text", () => {
    const { parsed, sources } = read(
      {
        url: "https://api.test.example.com/v1/test/login",
        body: {
          mode: "raw",
          raw: '{"username":"test","password":"{{pw}}","n":{{num}}}',
          options: { raw: { language: "json" } },
        },
      },
      { pw: "test", num: "4321" }
    );
    expect(parsed.base_url).toBe("https://api.test.example.com");
    expect(parsed.endpoint).toBe("/v1/test/login");
    expect(JSON.parse(String(parsed.data))).toEqual({
      username: "test",
      password: "test",
      n: 4321,
    });
    expect(sources).toEqual({ "/n": secret("NUM") });
  });

  it("stays one when another value is typed over it", () => {
    const { parsed, sources, curl } = read(
      {
        url: "https://a.example.com/r?x={{ref}}",
        header: [
          { key: "X-Partner", value: "{{ref}}" },
          { key: "X-Two", value: "{{key}}" },
        ],
        body: { mode: "raw", raw: '{"k":"{{key}}"}', options: { raw: { language: "json" } } },
      },
      { ref: "old-made-up-1", key: "one" },
      (c) =>
        c
          .replace("X-Partner: old-made-up-1", "X-Partner: new-made-up-2")
          .replace("X-Two: one", "X-Two: one-and-more")
    );
    expect(sources).toEqual({
      "query x": secret("REF"),
      "header X-Partner": secret("REF"),
      "header X-Two": secret("KEY"),
      "/k": secret("KEY"),
    });
    expect(curl).not.toMatch(/made-up|one/);
    expect(parsed.headers).toMatchObject({ "X-Partner": "new-made-up-2" });
  });

  it("is still missing when the collection has no value for it", () => {
    const { parsed, sources } = read(
      {
        url: "https://a.example.com/users/{{plainId}}",
        header: [{ key: "X-Partner", value: "{{ref}}" }],
        auth: { type: "bearer", bearer: [{ key: "token", value: "{{jwt}}" }] },
      },
      { plainId: "", ref: "", jwt: "" }
    );
    expect(parsed.headers).toMatchObject({
      "X-Partner": "{{ref}}",
      Authorization: "Bearer {{jwt}}",
    });
    expect(sources).toMatchObject({
      "path plainId": { kind: "setting", name: "PLAIN_ID", required: true },
      "header X-Partner": secret("REF"),
    });
  });

  it("is found by its name too, wherever it stands", () => {
    const { parsed, sources, curl } = read(
      {
        url: "https://a.example.com/r",
        header: [{ key: "X-Client", value: "{{plainClientSecret}}" }],
        auth: {
          type: "basic",
          basic: [
            { key: "username", value: "{{plainApiKey}}" },
            { key: "password", value: "x" },
          ],
        },
      },
      { plainClientSecret: VALUE, plainApiKey: "made-up-key-3" }
    );
    expect(sources).toMatchObject({
      "header X-Client": secret("PLAIN_CLIENT_SECRET"),
      "auth user": secret("PLAIN_API_KEY"),
    });
    expect(curl + writeSuiteFile([item("a", parsed)], emptySuite("s"), null)).not.toMatch(
      /made-up/
    );
  });

  it("keeps a host beside an empty variable", () => {
    const { parsed } = read(
      { url: "{{plainBase}}{{plainPrefix}}/users" },
      { plainBase: "https://a.example.com", plainPrefix: "" }
    );
    expect(`${parsed.base_url}${parsed.endpoint}`).toBe("https://a.example.com/users");
  });

  it("links a value that one request stores to an address that says nothing else", () => {
    const { requests } = convertImport(
      "postman",
      {
        info: { name: "c" },
        item: [
          {
            name: "Create",
            request: { method: "POST", url: "https://a.example.com/users" },
            event: [
              {
                listen: "test",
                script: { exec: ["pm.environment.set('userId', pm.response.json().id);"] },
              },
            ],
          },
          {
            name: "Read",
            request: { method: "GET", url: "https://a.example.com/users/{{userId}}" },
          },
        ],
      } as unknown as PostmanCollection,
      null
    );
    const { flows, items } = readCommands(requests.map((r) => ({ curl: r.curlCommand, from: r })));
    expect(items[1]!.parsed.path_template).toBe("/users/{userId}");
    expect(flows[0]!.links).toHaveLength(1);
    expect(flows[0]!.links[0]!.uses[0]!.place).toBe("path userId");
  });

  it("asks for the host once when the whole collection has none", () => {
    const { parsed } = read({ url: "{{baseUrl}}/orders" }, {});
    expect(parsed.base_url).toBe("https://{{baseUrl}}");
    const items = [item("a", parsed), item("b", parsed)];
    const needs = { needs: ["BASE_URL"], warnings: [], left: [] };
    expect(suiteSettings(items, emptySuite("s"))).toMatchObject([
      { name: "BASE_URL", value: null, used: ["a", "b"] },
    ]);
    expect(readyList(items, emptySuite("s"), needs).filter((l) => l.kind !== "weak")).toMatchObject(
      [{ kind: "supply", text: "BASE_URL, which has no default" }]
    );
    // An address that brings its own scheme gets no second one.
    const { requests } = convertImport(
      "postman",
      {
        info: { name: "c" },
        item: [{ name: "r", request: { method: "GET", url: "{{scheme}}://{{host}}/x" } }],
      } as unknown as PostmanCollection,
      null
    );
    expect(requests[0]!.curlCommand).toContain("'{{scheme}}://{{host}}/x'");
  });

  it("stays one when the command is changed before it is read", () => {
    const edits: Array<(curl: string) => string> = [
      (c) => c.replace("{{baseUrl}}", "https://b.example.com"),
      (c) => `${c} -L`,
      (c) => c.replace("X-One: 1", "X-One: 2"),
      (c) => `curl -v ${c.slice(5)} -H 'X-New: ${VALUE}'`,
    ];
    for (const edit of edits) {
      const { parsed, sources, curl } = read(
        {
          url: "{{baseUrl}}/partners?x={{ref}}",
          header: [
            { key: "X-One", value: "1" },
            { key: "X-Partner", value: "{{ref}}" },
          ],
        },
        { ref: VALUE },
        edit
      );
      expect(sources).toMatchObject({
        "query x": secret("REF"),
        "header X-Partner": secret("REF"),
      });
      expect(parsed.headers).toMatchObject({ "X-Partner": VALUE });
      expect(curl).not.toContain(VALUE);
      expect(parsed.base_url).toMatch(/^https:\/\/(b\.example\.com|\{\{baseUrl\}\})$/);
    }
  });

  it("is brought along when a new version is compared and taken over", () => {
    const { parsed: next } = read(
      {
        url: "https://a.example.com/t/{{tenant}}/x?z={{ref}}",
        header: [
          { key: "Content-Type", value: "application/json" },
          { key: "X-Partner", value: "{{ref}}" },
        ],
        body: { mode: "raw", raw: '{"a":2,"o":{"in":"{{ref}}"}}' },
      },
      { ref: VALUE, tenant: "made-up-3" }
    );
    const own = item("a", parseCurl(`curl https://a.example.com/t/12/x ${JSON_TYPE} -d '{"a":1}'`));
    const incoming = [{ name: "r", parsed: next, originalCurl: "" }];
    const comparison = compareSuites([own], incoming);
    expect(
      JSON.stringify(comparison.changes.map((c) => ("path" in c ? c.path : "")))
    ).not.toContain("made-up");
    const { items } = applyComparison([own], emptySuite("s"), comparison, {
      update: new Map([["a", new Set()]]),
      add: new Set(),
      remove: new Set(),
    });
    expect(items[0]!.parsed.endpoint).toBe("/t/12/x");
    expect(items[0]!.parsed.test_design?.sources).toEqual({
      "query z": secret("REF"),
      "header X-Partner": secret("REF"),
      "/o/in": secret("REF"),
    });
    expect(writeSuiteFile(items, emptySuite("s"), null)).not.toContain("made-up");
  });

  it("is a variable in each part of an address, and as the name of a header", () => {
    const { parsed, sources } = read(
      {
        url: "https://a.example.com/t/{{ref}}/users/{{ref}}-admin",
        header: [{ key: "{{plainName}}", value: "{{ref}}" }],
      },
      { ref: VALUE, plainName: "X-Name" }
    );
    expect(parsed.path_template).toBe("/t/{ref}/users/{refPart}");
    const names = Object.values(sources!).map((source) => ("name" in source ? source.name : ""));
    expect(names.sort()).toEqual(["REF", "REF", "REF_PART"]);
    expect(JSON.stringify(parsed)).not.toContain("curlcraft");
  });

  it("knows a part of the address by its name, too", () => {
    const plain = read(
      { url: "https://a.example.com/reset/{{plainToken}}/go" },
      { plainToken: VALUE }
    );
    expect(plain.parsed.path_template).toBe("/reset/{plainToken}/go");
    const variable = read(
      {
        url: {
          raw: "https://a.example.com/reset/:token",
          host: ["https://a.example.com"],
          path: ["reset", ":token"],
          variable: [{ key: "token", value: VALUE }],
        },
      },
      {}
    );
    expect(variable.parsed.path_template).toBe("/reset/{token}");
    expect(variable.curl).not.toContain(VALUE);
  });
});

describe("a secret of the address in the code", () => {
  it.each([
    "java-restassured",
    "java-httpclient",
    "playwright-java",
    "playwright-ts",
    "python-pytest",
  ] as const)("is read from a variable: %s", async (target) => {
    const parsed = namePathPart(
      parseCurl("curl https://a.example.com/reset/made-up-91/go"),
      2,
      "resetToken"
    );
    const result = await generateSuite(
      suiteJob([item("a", parsed)], emptySuite("s"), { ...DEFAULT_SUITE_SETTINGS, target })
    );
    const code = result.files.map((f) => f.content).join("\n");
    expect(code).toContain("RESET_TOKEN");
    expect(code).not.toContain("made-up-91");
    const read = readSuiteFile(writeSuiteFile([item("a", parsed)], emptySuite("s"), null));
    const again = "content" in read ? read.content.items[0]!.parsed : parsed;
    expect(again.test_design?.secretNames).toEqual({ "path resetToken": "RESET_TOKEN" });
    expect(toRetype(again)).toBe(0);
  });
});

describe("a very long secret", () => {
  it("is hidden like any other", () => {
    const long = `${"QUJD+/x".repeat(30_000)}==`;
    const parsed = keep(
      parseCurl(
        `curl https://a.example.com/x ${JSON_TYPE} -d '${JSON.stringify({ blob: long, a: 1 })}'`
      ),
      { "/blob": secret("BLOB") }
    );
    expect(JSON.stringify(safeRequest(parsed)).length).toBeLessThan(1000);
    const command = `curl https://a.example.com/x ${JSON_TYPE} -d '{"blob":"${long}"}'`;
    expect(hideInOriginal(same, command, parsed, "*")).toContain('"blob":"*"');
    expect(maskValues(`${"\\".repeat(60)}x`, [`a${"\\".repeat(9)}b`], "*")).toContain("x");
  });
});

describe("the samples of an API's spec", () => {
  it("are left out where the field is a secret", () => {
    const parsed = keep(
      parseCurl(
        `curl https://a.example.com/x ${JSON_TYPE} -d '{"password":"made-up-1","ref":"made-up-2","b":"x"}'`
      ),
      { "/ref": secret("REF") },
      {
        spec: {
          operation: "POST /x",
          statuses: [],
          fields: [
            { place: "/password", type: "string", example: '"made-up-1"' },
            { place: "/ref", type: "string", enum: ['"made-up-2"', '"made-up-3"'] },
            { place: "/b", type: "string", example: '"x"', enum: ['"x"'] },
          ],
        },
      }
    );
    const saved = writeSuiteFile([item("a", parsed)], emptySuite("s"), null);
    expect(saved).not.toContain("made-up");
    expect(safeRequest(parsed).test_design?.spec?.fields[2]).toMatchObject({ enum: ['"x"'] });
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

  it("are found between notes, titles and code fences, and one after another on a line", () => {
    const urls = (text: string) =>
      readCommands([{ curl: text }]).items.map((i) => `${i.parsed.base_url}${i.parsed.endpoint}`);
    const [one, two] = ["https://a.example.com/1", "https://a.example.com/2"];
    for (const text of [
      `# login\ncurl ${one}\n# it's the second\ncurl ${two} -d 'x'`,
      `Login:\ncurl ${one}\nThe user's page:\ncurl ${two}`,
      `\`\`\`bash\ncurl ${one}\n\`\`\`\n\n\`\`\`\ncurl ${two};\n\`\`\``,
      `curl ${one} && curl ${two}`,
    ])
      expect(urls(text)).toEqual([one, two]);
    for (const text of [
      `TOKEN=$(curl -s ${one} | jq -r .token)\ncurl ${two} # it's the second`,
      `(curl ${one})\n1. curl ${two}`,
      `sudo curl ${one}\nme@host:~$ curl ${two}`,
      `curl ${one} -d 'a << b'\ncurl ${two}`,
    ])
      expect(urls(text)).toEqual([one, two]);
    const heredoc = `curl ${one} -d @- <<EOF\n{"a":"it's"}\nEOF\ncurl ${two}`;
    expect(urls(heredoc)).toEqual([one, two]);
    const wrapped = readCommands([{ curl: `curl ${one}\n-H 'X-A: 1'\n-d 'curl it'` }]).items;
    expect(wrapped[0]!.parsed.headers).toMatchObject({ "X-A": "1" });
    expect(readCommands([{ curl: "wget x" }]).failures).toHaveLength(1);
  });
});

describe("a command that a shell wraps", () => {
  const read = (text: string) =>
    readCommands([{ curl: text }]).items.map(({ parsed: p }) =>
      [p.endpoint, typeof p.data === "string" ? p.data : ""].join(" ").trim()
    );
  const NEXT = "\ncurl https://a.io/me";

  it.each([
    ["cmd", `curl ^"https://a.io/x^" ^\n  --data-raw ^"^{^\\^"a^\\^":^\\^"x ^| y^\\^"^}^"`],
    ["PowerShell", 'curl.exe -X POST https://a.io/x -d "{`"a`":`"x | y`"}"'],
    ["bash", `curl https://a.io/x -d '{"a":"x | y"}' | jq .`],
  ])("keeps a | that is quoted: %s", (_shell, text) => {
    expect(read(text)).toEqual(['/x {"a":"x | y"}']);
  });

  it.each([
    [
      "after a value",
      `T=$(curl https://a.io/login \\\n  -d '{"u":"(a)"}')${NEXT}`,
      `/login {"u":"(a)"}`,
    ],
    ["after an address", `T=$(curl -s \\\n  "https://a.io/login")${NEXT}`, "/login"],
    ["as a backtick", `T=\`curl https://a.io/login \\\n  -d a\`${NEXT}`, "/login a"],
    [
      "after a long body",
      `T=$(curl https://a.io/login -d '{\n"a":1\n}' | jq -r '.t')${NEXT}`,
      `/login {\n"a":1\n}`,
    ],
    ["in quotes", `T="$(curl https://a.io/login)"${NEXT}`, "/login"],
  ])("ends before the closing sign %s", (_where, text, first) => {
    expect(read(text)).toEqual([first, "/me"]);
  });

  it("goes on with the next one after && and ; on any line", () => {
    expect(read("curl https://a.io/1 \\\n -d a && curl https://a.io/2")).toEqual(["/1 a", "/2"]);
    expect(read("curl https://a.io/1 -d a && \\\ncurl https://a.io/2")).toEqual(["/1 a", "/2"]);
    expect(read("curl https://a.io/1 & curl 'https://a.io/2';curl https://a.io/3 &")).toEqual([
      "/1",
      "/2",
      "/3",
    ]);
    expect(
      read("if curl -f https://a.io/1; then\n echo ok\nfi\ncurl https://a.io/2; done")
    ).toEqual(["/1", "/2"]);
    expect(read(`curl https://a.io/1 | python3 -c "\nprint('x')\n"\ncurl https://a.io/2`)).toEqual([
      "/1",
      "/2",
    ]);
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

it("a reopened request keeps the word before its token for the access rows", () => {
  for (const scheme of ["Bearer", "Token"]) {
    const curl = `curl https://a.io/v1/x -H 'Authorization: ${scheme} live-77x1-key9'`;
    const item = itemFromEntry({ id: "a", originalCurl: curl, parsed: parseCurl(curl) }, 0);
    const file = readSuiteFile(writeSuiteFile([item], emptySuite("s"), null));
    if (!("content" in file)) throw new Error("not a suite");
    const [before] = requestCredentials(item.parsed).places;
    expect(before).toMatchObject({ before: `${scheme} ` });
    expect(requestCredentials(file.content.items[0]!.parsed).places).toEqual([before]);
  }
});

it("a page finds its live values again when an environment holds one of its secrets", () => {
  const curl = `curl -X POST https://a.io/v1/x -d '{"password":"ab12x"}'`;
  const live = {
    items: [{ id: "a", originalCurl: curl, parsed: parseCurl(curl) }],
    failures: [],
    suite: {
      ...emptySuite("s"),
      environments: [{ name: "qa", values: { DEFAULT_CODE: "ab12x" } }],
    },
  };
  rememberBatchRequest(live);
  const restored = resolveBatchRestore({ ...redactBatchSnapshot(live), redacted: true });
  expect(restored.source).toBe("live");
});
