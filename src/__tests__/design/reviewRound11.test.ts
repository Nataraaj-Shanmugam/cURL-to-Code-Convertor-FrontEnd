/** Clean-ups in order, environments of "My framework", and a new version of an API that the suite knows more about. */
import { describe, expect, it } from "vitest";
import { generateSuite } from "@/lib/codegen/suite";
import type { TargetId } from "@/lib/codegen/targets/info";
import { readVersion } from "@/components/features/workspace/readFile";
import { generateResponse } from "@/lib/codegen";
import {
  buildGenerateConfig,
  DEFAULT_FORM,
  readGenerateResponse,
} from "@/lib/utils/codeGeneration";
import { detectDataFormat } from "@/lib/utils/dataFormatDetector";
import { parseCurl } from "@/lib/curl/parser";
import { EMPTY_TABLE } from "@/lib/design/cases";
import { applyComparison, compareSuites, describeField } from "@/lib/design/compare";
import { emptySuite } from "@/lib/design/defaults";
import { withTable } from "@/lib/design/editCases";
import { DEFAULT_SUITE_SETTINGS, suiteJob } from "@/lib/design/generateSettings";
import { readCommands, withEnvironment } from "@/lib/design/incoming";
import { readyList } from "@/lib/design/ready";
import { replacePersonalIn } from "@/lib/design/personal";
import { readSuiteFile, writeSuiteFile } from "@/lib/design/suiteFile";
import { withSource } from "@/lib/design/sources";
import { brokenRule } from "@/lib/design/suggest";
import { specCases } from "@/lib/design/spec";
import { convertImport, environmentColumn } from "@/lib/parsers/importRequests";
import type { BatchItem } from "@/types/batch";
import type { ParsedCurl } from "@/types/curl";
import type { Flow, StepKind, SuiteDesign } from "@/types/design";
import type { PostmanCollection, PostmanEnvironment } from "@/types/import";

const item = (id: string, parsed: ParsedCurl, name = id): BatchItem => ({
  id,
  name,
  originalCurl: "",
  parsed,
  baseline: parsed,
});
const HOST = "https://qa.example.com";

describe("the clean-ups of a flow", () => {
  /** name: kind, and whether it takes the order's id. */
  const flowOf = (steps: Array<[string, StepKind, boolean?]>) => {
    const items = steps.map(([name]) => item(name, parseCurl(`curl -X POST ${HOST}/${name}?id=7`)));
    const flow: Flow = {
      id: "f",
      name: "order",
      steps: steps.map(([name, kind]) => ({ id: `s ${name}`, item: name, kind })),
      links: [
        {
          id: "l",
          name: "orderId",
          from: "s create",
          source: { kind: "body", path: "/id" },
          uses: steps.flatMap(([name, , uses]) =>
            uses ? [{ step: `s ${name}`, place: "query id" }] : []
          ),
        },
      ],
    };
    return { items, suite: { ...emptySuite("s"), flows: [flow] } };
  };
  /** The order the test hands them over in; they run the last one first. */
  const handedOver = async (steps: Array<[string, StepKind, boolean?]>) => {
    const { items, suite } = flowOf(steps);
    const { files } = await generateSuite(
      suiteJob(items, suite, { ...DEFAULT_SUITE_SETTINGS, target: "python-pytest" })
    );
    const text = files.map((f) => f.content).join("\n");
    return [...text.matchAll(/^ +clean_up\(undo_test_post_(\w+)\)|^ +# (create)$/gm)].map(
      (m) => m[1] ?? m[2]
    );
  };

  it("run in the order of the list when one step gives both what they need", async () => {
    expect(
      await handedOver([
        ["create", "step"],
        ["get", "step", true],
        ["cancel", "cleanUp", true],
        ["delete", "cleanUp", true],
      ])
    ).toEqual(["create", "delete", "cancel"]);
  });

  it("sign out last, also when the test fails early", async () => {
    expect(
      await handedOver([
        ["login", "signIn"],
        ["create", "step"],
        ["get", "step", true],
        ["delete", "cleanUp", true],
        ["logout", "cleanUp"],
      ])
    ).toEqual(["logout", "create", "delete"]);
  });

  it("keep one first that the list has first", async () => {
    expect(
      await handedOver([
        ["create", "step"],
        ["get", "step", true],
        ["reset", "cleanUp"],
        ["delete", "cleanUp", true],
      ])
    ).toEqual(["create", "delete", "reset"]);
  });

  it("say when a sign-out would run between rows that share one sign-in", () => {
    const { items, suite } = flowOf([
      ["login", "signIn"],
      ["create", "step"],
      ["get", "step", true],
      ["logout", "cleanUp"],
    ]);
    const lines = () => readyList(items, suite, null).map((l) => l.text);
    expect(lines().join()).not.toContain("after every row");
    items[1]!.parsed = withTable(items[1]!.parsed, {
      ...EMPTY_TABLE,
      fields: [{ place: "query id", good: [{ value: { json: '"8"' } }], bad: [] }],
    });
    expect(lines()).toContainEqual(expect.stringContaining("logout runs after every row"));
  });
});

describe('the environments of "My framework"', () => {
  const parsed = withSource(
    parseCurl(`curl ${HOST}/users -H 'X-Tenant: acme'`),
    "header X-Tenant",
    { kind: "setting", name: "TENANT" }
  );
  const make = (target: TargetId, more: Partial<SuiteDesign> = {}) =>
    generateSuite(
      suiteJob(
        [item("users", parsed)],
        {
          ...emptySuite("s"),
          environments: [
            { name: "qa", values: {} },
            { name: "staging", values: { TENANT: "st-co" } },
          ],
          ...more,
        },
        { ...DEFAULT_SUITE_SETTINGS, target, setup: "framework" }
      )
    );

  it.each([
    ["python-pytest", 'environment in ["staging"] and'],
    ["playwright-ts", '["staging"].includes(environment)'],
    ["java-restassured", 'asList("staging").contains(environment)'],
  ] as const)("come beside the tests, and are asked for: %s", async (target, check) => {
    const { files } = await make(target);
    const example = files.find((f) => f.name === ".env.staging.example")!;
    expect(example.content).toContain("TENANT=st-co");
    const readme = files.find((f) => f.name === "README.md")!;
    expect(example.path).toBe(readme.path!.replace("README.md", ".env.staging.example"));
    expect(readme.content).toContain(`copy \`${example.path}\` to \`.env.staging\``);
    expect(files.map((f) => f.content).join("\n")).toContain(check);
  });

  it("add no files when they hold nothing", async () => {
    const { files } = await make("python-pytest", { environments: [{ name: "qa", values: {} }] });
    expect(files.map((f) => f.name).join()).not.toContain(".env");
  });

  it("leaves the conftest.py of the user's tests alone", async () => {
    const { files } = await make("python-pytest");
    expect(files.find((f) => f.name === "conftest.py")!.path).toBe("tests/api/conftest.py");
    expect(files.find((f) => f.name === "README.md")!.content).toContain("`conftest.py`");
    const plain = await generateSuite(
      suiteJob([item("users", parsed)], emptySuite("s"), {
        ...DEFAULT_SUITE_SETTINGS,
        target: "python-pytest",
      })
    );
    expect(plain.files.map((f) => f.path)).toEqual(
      expect.arrayContaining(["conftest.py", "tests/test_api.py"])
    );
  });
});

/** The suite that a collection gives with its environments. */
function suiteFrom(collections: Array<[PostmanCollection, PostmanEnvironment]>): {
  items: BatchItem[];
  suite: SuiteDesign;
} {
  let suite = emptySuite("s");
  const items: BatchItem[] = [];
  for (const [collection, environment] of collections) {
    const read = readCommands(
      convertImport("postman", collection, environment).requests.map((r) => ({
        curl: r.curlCommand,
        from: r,
      }))
    );
    items.push(
      ...read.items.map((i, n) => item(`${items.length + n}`, i.parsed, i.parsed.test_design?.name))
    );
    const bases = items.map((i) => i.parsed.base_url!);
    suite = withEnvironment(suite, environmentColumn(environment, collection)!, bases, read.hosts);
  }
  return { items, suite };
}
const readCommandsOf = (source: object) =>
  readCommands(
    convertImport("postman", source as PostmanCollection, null).requests.map((r) => ({
      curl: r.curlCommand,
      from: r,
    }))
  );
const collection = (id: string, requests: Array<[string, string, string?]>) =>
  ({
    info: { _postman_id: id, name: id },
    item: requests.map(([name, url, body]) => ({
      name,
      request: {
        method: body ? "POST" : "GET",
        url,
        ...(body && { body: { mode: "raw", raw: body } }),
      },
    })),
  }) as unknown as PostmanCollection;
const environment = (values: Record<string, string>): PostmanEnvironment => ({
  name: "QA",
  values: Object.entries(values).map(([key, value]) => ({ key, value })),
});

describe("two collections that call their host {{baseUrl}}", () => {
  it("each keep their own, also with environments of one name", () => {
    const { suite } = suiteFrom([
      [collection("a", [["u", "{{baseUrl}}/users"]]), environment({ baseUrl: HOST })],
      [
        collection("b", [["o", "{{baseUrl}}/orders"]]),
        environment({ baseUrl: "https://orders.example.com" }),
      ],
    ]);
    expect(suite.environments).toEqual([
      {
        name: "qa",
        values: { BASE_URL: HOST, ORDERS_BASE_URL: "https://orders.example.com" },
      },
    ]);
  });
});

describe("a new version of a collection", () => {
  const values = { host: "qa.example.com", port: "8443", email: "pat@example.com" };
  const urls = "https://{{host}}:{{port}}/shop";
  const first = collection("a", [["u", `${urls}/users`, '{"email":"{{email}}"}']]);
  const { items, suite } = suiteFrom([[first, environment(values)]]);
  const compare = async (next: PostmanCollection) => {
    const read = await readVersion(JSON.stringify(next), { items, suite });
    if ("problem" in read) throw new Error(read.problem);
    return compareSuites(
      items,
      read.entries.map((e) => ({
        name: e.parsed.test_design?.name ?? "",
        parsed: e.parsed,
        originalCurl: e.originalCurl,
      }))
    );
  };

  it("is read with what the suite knows of its variables", async () => {
    expect((await compare(first)).changes.map((c) => c.kind)).toEqual(["same"]);
    const { changes } = await compare(
      collection("a", [
        ["u", `${urls}/users`, '{"email":"{{email}}","age":3}'],
        ["o", `${urls}/orders`],
      ])
    );
    expect(changes).toMatchObject([
      { kind: "changed", fields: [{ kind: "new", place: "/age" }] },
      { kind: "added", next: { base_url: "https://qa.example.com:8443" } },
    ]);
  });

  it("gives a variable back the path it held", async () => {
    const own = collection("a", [["u", "{{baseUrl}}/users"]]);
    const made = suiteFrom([[own, environment({ baseUrl: `${HOST}/shop` })]]);
    const read = await readVersion(JSON.stringify(own), made);
    expect(read).toMatchObject({ entries: [{ parsed: { endpoint: "/shop/users" } }] });
  });
});

describe("a collection with variables of its own", () => {
  const own = (id: string, variable: Record<string, string>, url: string) => ({
    ...collection(id, [["u", url]]),
    variable: environment(variable).values,
  });
  const kinds = async (next: object, made: { items: BatchItem[]; suite: SuiteDesign }) => {
    const read = await readVersion(JSON.stringify(next), made);
    if ("problem" in read) throw new Error(read.problem);
    return compareSuites(
      made.items.filter((i) => i.parsed.endpoint?.includes("bills")),
      read.entries.map((e) => ({ name: "u", parsed: e.parsed, originalCurl: e.originalCurl }))
    ).changes.map((c) => c.kind);
  };

  it("is read with these, whatever the environments table or another collection says", async () => {
    const users = collection("a", [["u", "{{baseUrl}}/users/{{id}}"]]);
    const bills = own("b", { baseUrl: `${HOST}/api/v1`, id: "7" }, "{{baseUrl}}/bills/{{id}}");
    const env = environment({ baseUrl: "https://users.example.com/v2", id: "42" });
    const made = suiteFrom([[users, env]]);
    const { items } = readCommandsOf(bills);
    const both = { items: [...made.items, item("b", items[0]!.parsed, "u")], suite: made.suite };
    expect(await kinds(bills, both)).toEqual(["same"]);
    const typed = {
      ...both,
      suite: { ...emptySuite("s"), environments: [{ name: "qa", values: { BASE_URL: HOST } }] },
    };
    expect(await kinds(bills, typed)).toEqual(["same"]);
  });
});

describe("a collection whose variables an environment gave other values", () => {
  const variable = environment({ baseUrl: "http://localhost:3000", tenant: "demo" }).values;
  const first = { ...collection("a", [["u", "{{baseUrl}}/{{tenant}}/users"]]), variable };
  const made = suiteFrom([[first, environment({ baseUrl: `${HOST}/v1`, tenant: "acme" })]]);
  const compare = async (next: object) => {
    const read = await readVersion(JSON.stringify(next), made);
    if ("problem" in read) throw new Error(read.problem);
    return compareSuites(
      made.items,
      read.entries.map((e, i) => ({
        name: i ? "new" : "u",
        parsed: e.parsed,
        originalCurl: e.originalCurl,
      }))
    ).changes;
  };

  it("is read with those, also as a copy with another id", async () => {
    expect((await compare(first)).map((c) => c.kind)).toEqual(["same"]);
    const copy = { ...first, info: { _postman_id: "b", name: "a copy" } };
    expect((await compare(copy)).map((c) => c.kind)).toEqual(["same"]);
    const added = collection("b", [
      ["u", "{{baseUrl}}/{{tenant}}/users"],
      ["new", "{{baseUrl}}/{{tenant}}/orders"],
    ]);
    expect(await compare({ ...added, variable })).toMatchObject([
      { kind: "added", next: { base_url: HOST, endpoint: "/v1/acme/orders" } },
      { kind: "same" },
    ]);
  });
});

describe("a collection that moves its own {{baseUrl}}", () => {
  it("shows it, when the environment held other variables only", async () => {
    const version = (v: string, more: Array<[string, string]> = []) => ({
      ...collection("a", [["u", "{{baseUrl}}/users"], ...more]),
      variable: environment({ baseUrl: `${HOST}/${v}` }).values,
    });
    const made = suiteFrom([[version("v1"), environment({ region: "south" })]]);
    const read = await readVersion(JSON.stringify(version("v2", [["n", "{{baseUrl}}/n"]])), made);
    if ("problem" in read) throw new Error(read.problem);
    expect(read.entries.map((e) => e.parsed.endpoint)).toEqual(["/v2/users", "/v2/n"]);
  });
});

describe("a second collection with an environment that doesn't give its host", () => {
  it("is read with its own environment", async () => {
    const own = (id: string, host: string, url: string) => ({
      ...collection(id, [["u", url]]),
      variable: environment({ baseUrl: host }).values,
    });
    const orders = own("a", `${HOST}/v1`, "{{baseUrl}}/{{tenant}}/orders");
    const bills = own(
      "b",
      "https://bills.example.com/v1",
      "{{baseUrl}}/{{tenant}}/bills/{{billId}}"
    );
    const made = suiteFrom([
      [orders, environment({ tenant: "shop" })],
      [bills, { ...environment({ tenant: "acme", billId: "55" }), name: "Bills QA" }],
    ]);
    const read = await readVersion(JSON.stringify(bills), made);
    expect(read).toMatchObject({ entries: [{ parsed: { endpoint: "/v1/acme/bills/55" } }] });
  });
});

describe("two collections behind one host", () => {
  const orders = collection("a", [["u", "{{baseUrl}}/list?limit={{limit}}"]]);
  const bills = collection("b", [["u", "{{baseUrl}}/bills/{{billId}}?t={{tenant}}"]]);
  const at = (path: string, more: Record<string, string>, name: string) => ({
    ...environment({ baseUrl: `https://api.example.com${path}`, ...more }),
    name,
  });

  it.each(["/orders/v1", ""])("are each read with their own path: %s", async (path) => {
    const made = suiteFrom([
      [orders, at(path, { limit: "5" }, "Orders QA")],
      [bills, at("/billing/v1", { billId: "55", tenant: "acme" }, "Billing QA")],
    ]);
    expect(made.items.map((i) => i.parsed.endpoint)).toEqual([
      `${path}/list`,
      "/billing/v1/bills/55",
    ]);
    // The path is part of the requests, and so of no setting.
    expect(made.suite.environments.map((e) => e.values.BASE_URL)).toEqual([
      "https://api.example.com",
      "https://api.example.com",
    ]);
    for (const [next, i] of [
      [orders, 0],
      [bills, 1],
    ] as const) {
      const saved = readSuiteFile(writeSuiteFile(made.items, made.suite, null));
      if ("problem" in saved) throw new Error(saved.problem);
      const known = { items: made.items, suite: saved.content.suite };
      const read = await readVersion(JSON.stringify(next), known);
      if ("problem" in read) throw new Error(read.problem);
      expect(read.entries[0]!.parsed.endpoint).toBe(made.items[i]!.parsed.endpoint);
    }
  });

  it("leave no secret in what is remembered", () => {
    const [collectionOf, env] = [
      collection("a", [["u", "{{baseUrl}}/x?ref={{plainName}}&e={{email}}"]]),
      environment({
        baseUrl: "https://bob:made-up-pw1@api.example.com/v1",
        plainName: "made-up-key-22",
        email: "pat@example.com",
        apiToken: "made-up-token-3",
        authUrl: "https://auth.example.com/v1",
        hookSecretUrl: "https://hooks.example.com/T02/made-up9",
      }),
    ];
    const made = suiteFrom([[collectionOf, env]]);
    expect(made.suite.collections).toEqual({
      a: {
        qa: {
          baseUrl: "https://api.example.com/v1",
          plainName: "made-up-key-22",
          email: "pat@example.com",
          authUrl: "https://auth.example.com/v1",
        },
      },
    });
    const parsed = withSource(made.items[0]!.parsed, "query ref", {
      kind: "secret",
      name: "MY_KEY",
    });
    const file = writeSuiteFile([item("a", parsed)], made.suite, null);
    expect(file).not.toContain("made-up");
    expect(file).toContain("pat@example.com");
    const swapped = replacePersonalIn(made.suite, new Map([["pat@example.com", "a@b.test"]]));
    expect(JSON.stringify(swapped)).not.toContain("pat@example.com");
  });
});

describe("secrets of an environment", () => {
  const H = "https://api.example.com";
  /** The suite file and the tab's copy, of a collection with this request. */
  const stored = (request: object, values: Record<string, string>, without = false) => {
    const source = {
      info: { _postman_id: "a", name: "a" },
      item: [{ name: "u", request: { method: "GET", url: "{{baseUrl}}/x", ...request } }],
    } as unknown as PostmanCollection;
    const made = suiteFrom([[source, environment({ baseUrl: H, region: "south", ...values })]]);
    const file = writeSuiteFile(without ? [] : made.items, made.suite, null);
    expect(file).toContain("south");
    return file;
  };
  const secret = "mk29.MadeUpValue";
  const header = (key: string, value: string) => ({ header: [{ key, value }] });

  it.each([
    ["by name, in no request", {}, { adminPassword: secret }],
    ["by name, with a slash", {}, { dbPassword: "madeup/word" }],
    ["by name, with a colon", {}, { apiPin: "fake:1234" }],
    ["after Bearer", header("Authorization", "Bearer {{access}}"), { access: secret }],
    ["after another word", header("Authorization", "ApiKey {{k}}"), { k: secret }],
    ["a whole cookie", header("Cookie", "{{jar}}"), { jar: "JSESSIONID=MADEUP29ABCDEF" }],
    ["a cookie by name, in no request", {}, { cookies: "sid=madeup29; theme=dark" }],
    ["after a name", header("Authorization", "Token token={{k}}"), { k: "bWFkZXVwMjk=" }],
    ["with a space after it", header("Authorization", "Bearer {{k}}"), { k: "MadeUpValue29 " }],
    [
      "as a user name alone",
      { auth: { type: "basic", basic: [{ key: "username", value: "{{k}}" }] } },
      { k: "MadeUpValue29" },
    ],
    ["after an id", header("Authorization", "HMAC {{id}}:{{sg}}"), { sg: "Made/Up+Value29==" }],
    [
      "in a sign-in under a name of its own",
      {
        auth: {
          type: "apikey",
          apikey: [
            { key: "key", value: "X-Subscription" },
            { key: "value", value: "{{k}}" },
          ],
        },
      },
      { k: "MadeUpValue29" },
    ],
    [
      "that signs a request",
      { auth: { type: "oauth1", oauth1: [{ key: "consumerSecret", value: "{{cs}}" }] } },
      { cs: "MadeUpValue29" },
    ],
    [
      "inside another one",
      header("Authorization", "{{hdr}}"),
      { hdr: "ApiKey {{cid}}:{{cs}}", cid: "client-1", cs: "MadeUpValue29" },
    ],
    [
      "in a header that is switched off",
      { header: [{ key: "Authorization", value: "Bearer {{k}}", disabled: true }] },
      { k: "MadeUpValue29" },
    ],
    [
      "with a field that repeats it",
      { body: { mode: "raw", raw: '{"password":"{{first}}","confirm":"{{first}}"}' } },
      { first: "Welcome123" },
    ],
    ...["user[password]", "user.password"].map((key): [string, object, Record<string, string>] => [
      `with a form field that repeats ${key}`,
      {
        body: {
          mode: "urlencoded",
          urlencoded: [
            { key, value: "{{first}}" },
            { key: "again", value: "{{first}}" },
          ],
        },
      },
      { first: "Welcome123" },
    ]),
    ["by name, in one word", {}, { dbPw: "Welcome123" }],
    [
      "in an address in a header",
      header("X-Callback", "https://cb.example.com/?token={{k}}"),
      { k: "madeup-key-29" },
    ],
    ["in a longer text", {}, { conn: "Server=db;User=bob;Password=MadeUp29;" }],
    ["encoded", header("Authorization", "Basic {{c}}"), { c: "cWE6bWFkZXVw" }],
    [
      "a password",
      {
        auth: {
          type: "basic",
          basic: [
            { key: "username", value: "{{user}}" },
            { key: "password", value: "{{pw}}" },
          ],
        },
      },
      { user: "qa.user", pw: "zq9x7" },
    ],
    ["short", { method: "POST", body: { mode: "raw", raw: '{"pin":"{{pn}}"}' } }, { pn: "739" }],
  ] as Array<[string, object, Record<string, string>]>)(
    "are never stored, also without the request: %s",
    (_, request, values) => {
      const value = Object.values(values).pop()!;
      expect(stored(request, values)).not.toContain(value);
      expect(stored(request, values, true)).not.toContain(value);
    }
  );

  it("go in every environment once the user makes one of them a secret", () => {
    const source = collection("a", [["u", "{{baseUrl}}/x?ref={{ref}}"]]);
    const made = suiteFrom([
      [source, environment({ baseUrl: H, ref: "made-up-1" })],
      [
        source,
        { ...environment({ baseUrl: "https://st.example.com", ref: "made-up-2" }), name: "S" },
      ],
    ]);
    const parsed = withSource(made.items[0]!.parsed, "query ref", { kind: "secret", name: "KEY" });
    expect(writeSuiteFile([item("a", parsed)], made.suite, null)).not.toContain("made-up");
  });
});

describe("ordinary values of an environment", () => {
  const basic = {
    auth: {
      type: "basic",
      basic: [
        { key: "username", value: "{{username}}" },
        { key: "password", value: "{{password}}" },
      ],
    },
  };
  const source = {
    info: { _postman_id: "a", name: "a" },
    item: [
      {
        name: "u",
        request: {
          method: "POST",
          header: [{ key: "X-Api-Key-Version", value: "1" }],
          url: "{{baseUrl}}/users/{{username}}?page={{page}}&country={{country}}",
          body: { mode: "raw", raw: '{"code":"IN","tokenLifetime":20}' },
          ...basic,
        },
      },
    ],
  } as unknown as PostmanCollection;
  const env = environment({
    baseUrl: HOST,
    username: "qa.user",
    password: "made-up-1",
    page: "1",
    country: "IN",
    limit: "20",
  });

  it("stay, also when a secret place holds the same text", async () => {
    const made = suiteFrom([[source, env]]);
    const saved = readSuiteFile(writeSuiteFile(made.items, made.suite, null));
    if ("problem" in saved) throw new Error(saved.problem);
    expect(saved.content.suite.environments[0]!.values).toEqual({
      API_USERNAME: "qa.user",
      PAGE: "1",
      COUNTRY: "IN",
      LIMIT: "20",
      BASE_URL: HOST,
    });
    const read = await readVersion(JSON.stringify(source), {
      items: made.items,
      suite: saved.content.suite,
    });
    expect(read).toMatchObject({ entries: [{ parsed: { endpoint: "/users/qa.user" } }] });
  });
});

describe("a password in an address", () => {
  it.each(["guest", "482913", "changeme"])("is not kept with the host: %s", (password) => {
    const source = {
      info: { _postman_id: "a", name: "a" },
      item: [
        { name: "q", request: { method: "GET", url: "http://{{user}}:{{password}}@{{host}}/q" } },
      ],
    } as unknown as PostmanCollection;
    const env = environment({ user: "admin", password, host: "api.example.com" });
    const kept = suiteFrom([[source, env]]).suite;
    expect(kept.collections!.a!.qa).toEqual({ host: "api.example.com" });
    expect(JSON.stringify(kept)).not.toContain(password);
  });
});

describe("a password inside the variable of the address", () => {
  it("is not kept", () => {
    const source = {
      info: { _postman_id: "a", name: "a" },
      item: [{ name: "q", request: { method: "GET", url: "{{baseUrl}}/q" } }],
    } as unknown as PostmanCollection;
    const env = environment({
      baseUrl: "http://{{ user }}:{{ password }}@{{host}}",
      user: "admin",
      password: "guest",
      host: "api.example.com",
    });
    expect(JSON.stringify(suiteFrom([[source, env]]).suite)).not.toContain("guest");
  });
});

describe("fields that only sound like a password", () => {
  it("leave the variable an ordinary one, and the address its host", () => {
    const source = {
      info: { _postman_id: "a", name: "a" },
      item: [
        {
          name: "seat",
          request: {
            method: "PUT",
            url: "{{baseUrl}}/passengers/{{customer}}",
            body: { mode: "raw", raw: '{"passengerId":"{{customer}}","seat":"12A"}' },
          },
        },
        {
          name: "forgot",
          request: {
            method: "POST",
            url: "{{baseUrl}}/forgot",
            body: { mode: "raw", raw: '{"passwordResetUrl":"{{baseUrl}}/reset"}' },
          },
        },
      ],
    } as unknown as PostmanCollection;
    const made = suiteFrom([[source, environment({ baseUrl: HOST, customer: "100234" })]]);
    expect(made.suite.environments[0]!.values).toEqual({ BASE_URL: HOST, CUSTOMER: "100234" });
    expect(made.items.map((i) => i.parsed.base_url)).toEqual([HOST, HOST]);
    expect(made.items[0]!.parsed.endpoint).toBe("/passengers/100234");
  });
});

describe("a variable that a script fills in", () => {
  it("keeps no value when a request sends it as a secret", () => {
    const source = {
      info: { _postman_id: "a", name: "a" },
      item: [
        {
          name: "Login",
          event: [
            {
              listen: "test",
              script: { exec: ['pm.environment.set("access", pm.response.json().access);'] },
            },
          ],
          request: { method: "POST", url: "{{baseUrl}}/login" },
        },
        {
          name: "Me",
          request: {
            method: "GET",
            header: [{ key: "Authorization", value: "Bearer {{access}}" }],
            url: "{{baseUrl}}/me",
          },
        },
      ],
    } as unknown as PostmanCollection;
    const made = suiteFrom([[source, environment({ baseUrl: HOST, access: "MadeUpValue29" })]]);
    expect(JSON.stringify(made.suite)).not.toContain("MadeUpValue29");
  });
});

describe("the address of a sign-in", () => {
  it("stays, so comparing shows no change", async () => {
    const source = {
      info: { _postman_id: "a", name: "a" },
      auth: {
        type: "oauth2",
        oauth2: [
          { key: "accessTokenUrl", value: "{{baseUrl}}/{{tenant}}/oauth/token" },
          { key: "clientSecret", value: "{{cs}}" },
        ],
      },
      item: [{ name: "o", request: { method: "GET", url: "{{baseUrl}}/orders/{{tenant}}" } }],
    } as unknown as PostmanCollection;
    const env = environment({ baseUrl: `${HOST}/api/v1`, tenant: "acme-corp", cs: "MadeUp29" });
    const made = suiteFrom([[source, env]]);
    expect(JSON.stringify(made.suite)).not.toContain("MadeUp29");
    const read = await readVersion(JSON.stringify(source), made);
    expect(read).toMatchObject({ entries: [{ parsed: { endpoint: "/api/v1/orders/acme-corp" } }] });
  });
});

describe("a value that is one request's code", () => {
  const source = {
    info: { _postman_id: "a", name: "a" },
    item: [
      {
        name: "add",
        request: {
          method: "POST",
          url: "{{baseUrl}}/products",
          body: { mode: "raw", raw: '{"code":"{{product}}","otp":"{{mfa}}"}' },
        },
      },
      { name: "get", request: { method: "GET", url: "{{baseUrl}}/products/{{product}}" } },
    ],
  } as unknown as PostmanCollection;

  it("is no secret when it also stands in an address", async () => {
    const env = environment({ baseUrl: HOST, product: "PROD-1001", mfa: "MadeUp29" });
    const made = suiteFrom([[source, env]]);
    expect(made.suite.environments[0]!.values).toMatchObject({ PRODUCT: "PROD-1001" });
    expect(JSON.stringify(made.suite)).not.toContain("MadeUp29");
  });

  it("is the same request when compared after saving", async () => {
    const made = suiteFrom([[source, environment({ baseUrl: HOST, product: "PROD-1001" })]]);
    const saved = readSuiteFile(writeSuiteFile(made.items, made.suite, null));
    if ("problem" in saved) throw new Error(saved.problem);
    const read = await readVersion(JSON.stringify(source), {
      items: made.items,
      suite: saved.content.suite,
    });
    expect(read).toMatchObject({
      entries: [{ parsed: {} }, { parsed: { endpoint: "/products/PROD-1001" } }],
    });
  });

  it.each(["TSH-RED-42-M", "newCheckoutFlow", "50100234567890", "ord-2026-0001"])(
    "stays whatever it looks like: %s",
    (product) => {
      const made = suiteFrom([[source, environment({ baseUrl: HOST, product })]]);
      expect(made.suite.environments[0]!.values).toMatchObject({ PRODUCT: product });
      expect(made.suite.collections!.a!.qa).toMatchObject({ product });
    }
  );

  it("leaves a user name that is also the password", () => {
    const login = {
      info: { _postman_id: "a", name: "a" },
      item: [
        {
          name: "in",
          request: {
            method: "POST",
            url: "{{baseUrl}}/login",
            body: { mode: "raw", raw: '{"user":"{{user}}","password":"{{pass}}"}' },
          },
        },
        { name: "get", request: { method: "GET", url: "{{baseUrl}}/users/{{user}}" } },
      ],
    } as unknown as PostmanCollection;
    const env = environment({ baseUrl: HOST, user: "testuser1", pass: "testuser1" });
    const kept = suiteFrom([[login, env]]).suite.collections!.a!.qa;
    expect(kept).toEqual({ baseUrl: HOST, user: "testuser1" });
  });

  it("keeps the values a setting has in each environment", () => {
    const made = suiteFrom([[source, environment({ baseUrl: HOST, product: "PROD-1001" })]]);
    const parsed = made.items[0]!.parsed;
    const items = made.items.map((item, i) =>
      i
        ? item
        : {
            ...item,
            parsed: {
              ...parsed,
              test_design: {
                ...parsed.test_design,
                sources: { "/code": { kind: "setting" as const, name: "PRODUCT" } },
              },
            },
          }
    );
    const suite = {
      ...made.suite,
      environments: [
        ...made.suite.environments,
        { name: "staging", values: { PRODUCT: "PROD-2002" } },
      ],
    };
    const saved = readSuiteFile(writeSuiteFile(items, suite, null));
    if ("problem" in saved) throw new Error(saved.problem);
    expect(saved.content.suite.environments.map((e) => e.values.PRODUCT)).toEqual([
      "PROD-1001",
      "PROD-2002",
    ]);
  });
});

describe("a host whose variable sounds like a secret", () => {
  it("is remembered when the environment gave it, and only then", () => {
    const source = collection("a", [["u", "https://{{authHost}}/x"]]);
    const given = suiteFrom([[source, environment({ authHost: "auth.example.com" })]]);
    expect(given.suite.collections).toEqual({ a: { qa: { authHost: "auth.example.com" } } });
    const own = { ...source, variable: environment({ authHost: "auth.example.com" }).values };
    const other = suiteFrom([[own, environment({ region: "south" })]]);
    expect(other.suite.collections).toEqual({ a: { qa: { region: "south" } } });
  });
});

describe("allowed values outside a JSON body", () => {
  it("are the same as text", () => {
    const rule = { place: "query size", type: "integer", enum: ["10", "20"] } as const;
    const sizes = { ...rule, enum: [...rule.enum] };
    expect(brokenRule(sizes, '"20"')).toBeNull();
    expect(brokenRule(sizes, "20")).toBeNull();
    expect(brokenRule(sizes, '"30"')).not.toBeNull();
  });
});

describe("a REST Assured method on its own", () => {
  it.each([
    [`-H 'Content-Type: application/json' -d '{"user":"a","password":"made-up-1"}'`, "jsonText"],
    [`-d 'user=a&password=made-up-1'`, "formText"],
    [`-H 'Content-Type: application/xml' -d '<l><password>made-up-1</password></l>'`, "xmlText"],
  ])("brings the helpers it calls: %s", (body, helper) => {
    const parsed = parseCurl(`curl -X POST ${HOST}/login ${body}`);
    const config = buildGenerateConfig(
      { ...DEFAULT_FORM, option: "method" },
      { dataFormat: detectDataFormat(parsed), pojoDisabled: false }
    );
    const { testCode } = readGenerateResponse(generateResponse(parsed, config), config);
    expect(testCode.split(`${helper}(`).length).toBeGreaterThan(2);
    expect(testCode).toContain(`static String ${helper}(`);
  });
});

describe("a description with other rules", () => {
  const spec = (qty: object, currency: object, required: string[]) =>
    JSON.stringify({
      openapi: "3.0.0",
      info: { title: "a", version: "1" },
      servers: [{ url: HOST }],
      paths: {
        "/orders": {
          post: {
            operationId: "createOrder",
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required,
                    properties: {
                      sku: { type: "string" },
                      qty: { type: "integer", ...qty },
                      currency: { type: "string", ...currency },
                    },
                  },
                },
              },
            },
            responses: { 201: { description: "" }, 400: { description: "" } },
          },
        },
      },
    });
  const read = async (text: string) => {
    const got = await readVersion(text);
    if ("problem" in got) throw new Error(got.problem);
    return got.entries.map((e) => ({ name: "createOrder", ...e }));
  };

  it("is a change, with the cases it touches", async () => {
    const old = spec({ minimum: 1, maximum: 100 }, { enum: ["INR", "USD", "EUR"] }, ["sku"]);
    const [entry] = await read(old);
    const parsed = withTable(entry!.parsed, specCases(entry!.parsed));
    const items = [item("a", parsed, "createOrder")];
    expect(compareSuites(items, await read(old)).changes.map((c) => c.kind)).toEqual(["same"]);

    const comparison = compareSuites(
      items,
      await read(spec({ minimum: 1, maximum: 50 }, { enum: ["INR", "USD"] }, ["sku", "currency"]))
    );
    const [change] = comparison.changes;
    if (change?.kind !== "changed") throw new Error(change?.kind);
    const lines = change.fields.map(describeField).join("\n");
    expect(lines).toContain("qty: the most is 50 (was 100)");
    expect(lines).toContain('currency: is now required, no longer takes "EUR"');

    const { items: made } = applyComparison(items, emptySuite("s"), comparison, {
      update: new Map([["a", new Set()]]),
      add: new Set(),
      remove: new Set(),
    });
    const table = made[0]!.parsed.test_design!.cases!;
    expect(table.fields.find((f) => f.place === "/currency")).toMatchObject({ required: "spec" });
    const ready = readyList(made, emptySuite("s"), null).map((l) => l.text);
    expect(ready).toContainEqual(expect.stringContaining("qty has 100 among its accepted values"));
    expect(ready).toContainEqual(expect.stringContaining('currency has "EUR" among'));
    // And back: what the description asked for goes with it.
    const back = compareSuites(made, await read(old));
    const { items: again } = applyComparison(made, emptySuite("s"), back, {
      update: new Map([["a", new Set()]]),
      add: new Set(),
      remove: new Set(),
    });
    expect(
      again[0]!.parsed.test_design!.cases!.fields.find((f) => f.place === "/currency")
    ).not.toHaveProperty("required");
  });
});
