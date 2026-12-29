/** What a spec, a data file, a recording or a collection says, taken as it is meant. */
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { EMPTY_TABLE, expandCases } from "@/lib/design/cases";
import { matchColumns, readTable, withRows, type ColumnUse } from "@/lib/design/csv";
import { emptySuite } from "@/lib/design/defaults";
import { DEFAULT_SUITE_SETTINGS, suiteItems, suiteJob } from "@/lib/design/generateSettings";
import { generateSuite } from "@/lib/codegen/suite";
import { withTable } from "@/lib/design/editCases";
import { readSuiteFile, writeSuiteFile } from "@/lib/design/suiteFile";
import { withImportedDesign } from "@/lib/design/importDesign";
import { readCommands, withEnvironment } from "@/lib/design/incoming";
import { replacePersonal } from "@/lib/design/personal";
import { listPlaces } from "@/lib/design/places";
import { readyList } from "@/lib/design/ready";
import { suiteSettings } from "@/lib/design/settings";
import { nameSpecPath, specCases } from "@/lib/design/spec";
import { expectedStatus } from "@/lib/design/status";
import { convertImport, environmentColumn } from "@/lib/parsers/importRequests";
import { sampleNumber, sampleText } from "@/lib/parsers/sample";
import type { BatchItem } from "@/types/batch";
import type { ParsedCurl } from "@/types/curl";
import type { OpenApiSpec, PostmanCollection, PostmanEnvironment } from "@/types/import";

const item = (id: string, parsed: ParsedCurl): BatchItem => ({
  id,
  name: id,
  originalCurl: "",
  parsed,
  baseline: parsed,
});
const imported = (kind: "openapi" | "postman", source: object) =>
  readCommands(
    convertImport(kind, source as OpenApiSpec & PostmanCollection, null).requests.map((r) => ({
      curl: r.curlCommand,
      from: r,
    }))
  ).items;

describe("an API's description", () => {
  const operation = (method: string, statuses: string[], more: object = {}) => ({
    openapi: "3.0.0",
    info: { title: "a", version: "1" },
    servers: [{ url: "https://a.example.com" }],
    paths: {
      "/x": {
        [method]: {
          ...more,
          responses: Object.fromEntries(statuses.map((s) => [s, { description: "" }])),
        },
      },
    },
  });

  it.each([
    ["post", ["200", "400"], 200],
    ["post", ["200", "201"], 201],
    ["delete", ["200"], 200],
    ["put", ["204"], 204],
    ["post", ["202"], 202],
    ["post", ["default"], 201],
    ["get", ["2XX"], 200],
  ])("%s with %j documented expects %i", (method, statuses, status) => {
    const [read] = imported("openapi", operation(method, statuses));
    expect(expectedStatus(read!.parsed)).toEqual([status]);
    expect(suiteItems([item("a", read!.parsed)])[0]!.statusCode).toBe(String(status));
  });

  it("gives sample values inside its own limits, and says when the request's are outside", () => {
    const page = { name: "page", in: "query", schema: { type: "integer", minimum: 1 } };
    const [read] = imported("openapi", operation("get", ["200"], { parameters: [page] }));
    const places = listPlaces(read!.parsed);
    expect(places.find((p) => p.place === "query page")!.json).toBe('"1"');
    const weak = (parsed: ParsedCurl) =>
      readyList([item("a", parsed)], emptySuite("s"), null).map((l) => l.text);
    expect(weak(read!.parsed).join()).not.toContain("refuses");
    const low = { ...read!.parsed, query_params: { page: "0" } };
    expect(weak(low)).toContain("a: page is below 1, which the API's description refuses");
  });

  it.each([
    [{ type: "integer" }, 0],
    [{ type: "integer", minimum: 0, exclusiveMinimum: true }, 1],
    [{ type: "number", exclusiveMinimum: 0, maximum: 1 }, 0.5],
    [{ type: "number", minimum: 0.01, multipleOf: 0.01 }, 0.01],
    [{ type: "integer", minimum: 10, multipleOf: 4 }, 12],
    [{ type: "integer", maximum: -5 }, -5],
    [{ type: "number", maximum: 0, exclusiveMaximum: true }, -1],
    [{ type: "integer", exclusiveMaximum: -4, multipleOf: 2 }, -6],
    [{ type: "number", minimum: 2.5 }, 2.5],
    [{ type: "number", exclusiveMinimum: 2 }, 3],
  ])("a number for %j is %d", (schema, value) => expect(sampleNumber(schema)).toBe(value));

  it.each([
    [{ pattern: "^[A-Z]{3}-\\d{4}$" }, "AAA-1111"],
    [{ pattern: "^\\d+$", minLength: 6 }, "111111"],
    [{ pattern: "^[a-z0-9_-]{3,16}$" }, "aaa"],
    [{ pattern: "^[6-9]\\d{9}$" }, "6111111111"],
    [{ pattern: "^(a|b)$" }, "string"],
    [{ pattern: "^\\p{L}+$" }, "string"],
    [{ pattern: "[" }, "string"],
    [{ pattern: "^[é]$" }, "string"],
    [{ pattern: "^a{2000}$" }, "string"],
    [{ minLength: 8 }, "stringst"],
    [{ maxLength: 3 }, "str"],
  ])("a text for %j is %s", (schema, text) => expect(sampleText(schema, "string")).toBe(text));
});

describe("a data file with passwords", () => {
  it("keeps each one apart, and the request's own as it is", () => {
    const parsed = parseCurl(
      `curl https://a.example.com/login -H 'Content-Type: application/json' -d '{"username":"bob","password":"made-up-1"}'`
    );
    const places = listPlaces(parsed);
    const uses: ColumnUse[] = [
      { kind: "name" },
      { kind: "field", place: "/username" },
      { kind: "field", place: "/password" },
      { kind: "status" },
    ];
    const table = withRows(
      EMPTY_TABLE,
      {
        columns: ["case", "username", "password", "status"],
        rows: [
          ["valid", "bob", "made-up-1", "200"],
          ["wrong password", "bob", "made-up-2", "401"],
          ["old password", "bob", "made-up-3", "401"],
          ["wrong for eve", "eve", "made-up-2", "401"],
          ["valid again", "bob", "made-up-1", "200"],
        ],
      },
      uses,
      places,
      [200]
    );
    const password = table.pinned.map((row) => row.set.find((s) => s.place === "/password")?.value);
    expect(password).toEqual([
      undefined,
      { secret: "OTHER_PASSWORD" },
      { secret: "OTHER_PASSWORD_2" },
      { secret: "OTHER_PASSWORD" },
      undefined,
    ]);
    expect(JSON.stringify(table)).not.toContain("made-up");
    expect(new Set(table.pinned.map((row) => row.id)).size).toBe(5);
    const rows = expandCases(table, { places, status: [200], rejected: [400] });
    expect(rows.rejected.map((row) => row.name)).toEqual([
      "wrong password",
      "old password",
      "wrong for eve",
    ]);
  });
});

describe("a recorded answer without its text", () => {
  const recorded = (status: number) =>
    withImportedDesign(parseCurl("curl https://a.example.com/x"), {
      sample: { status, headers: [["Content-Type", "application/json"]], body: "" },
    }).test_design;

  it("is not taken for an empty one", () => {
    expect(recorded(200)).toMatchObject({ status: [200] });
    expect(recorded(200)?.checks).toBeUndefined();
    expect(recorded(204)?.checks).toMatchObject([{ kind: "empty" }]);
  });
});

describe("a person's address that is replaced", () => {
  it("is gone from the rows' ids and from the deleted ones", () => {
    const parsed = parseCurl(
      `curl https://a.example.com/x -H 'Content-Type: application/json' -d '{"mail":"a"}'`
    );
    const row = (id: string) => ({
      id,
      group: "good" as const,
      name: "bob@corp.example",
      set: [{ place: "/mail", value: { json: '"bob@corp.example"' } }],
    });
    const id = `good:[["/mail",{"json":"\\"bob@corp.example\\""}]]`;
    const out = replacePersonal(
      {
        ...parsed,
        test_design: { cases: { ...EMPTY_TABLE, pinned: [row(id)], deleted: [`${id}x`] } },
      },
      "bob@corp.example",
      "test.user@example.com"
    );
    expect(JSON.stringify(out)).not.toContain("bob@");
    expect(out.test_design!.cases!.deleted).toEqual([
      `good:[["/mail",{"json":"\\"test.user@example.com\\""}]]x`,
    ]);
  });
});

describe("a token with a slash in an address", () => {
  it("is a secret, and a piece of the address is none", () => {
    const [read] = imported("postman", {
      info: { name: "c" },
      variable: [
        { key: "slackToken", value: "T024XYZ/B024/made-up9" },
        { key: "authPath", value: "auth/v1" },
      ],
      item: [
        {
          name: "r",
          request: { method: "POST", url: "https://a.example.com/{{authPath}}/{{slackToken}}" },
        },
      ],
    });
    expect(read!.parsed.path_template).toBe("/auth/v1/{slackToken}/{slackToken2}/{slackToken3}");
    expect(read!.parsed.test_design?.pathValues).toEqual({
      slackToken: "T024XYZ",
      slackToken2: "B024",
      slackToken3: "made-up9",
    });
    expect(read!.originalCurl).not.toContain("made-up9");
    expect(writeSuiteFile([item("a", read!.parsed)], emptySuite("s"), null)).not.toContain(
      "made-up9"
    );
  });
});

describe("variables of a collection", () => {
  const read = (request: object, vars: Record<string, string>) =>
    imported("postman", {
      info: { name: "c" },
      variable: Object.entries(vars).map(([key, value]) => ({ key, value })),
      item: [{ name: "r", request: { method: "POST", ...request } }],
    })[0]!.parsed;

  it("that name a sign-in's address or header are no secrets", () => {
    const parsed = read(
      {
        url: "{{authUrl}}/{{authPath}}/token",
        header: [{ key: "{{apiKeyHeader}}", value: "{{apiKey}}" }],
      },
      {
        authUrl: "https://auth.example.com/oauth",
        authPath: "auth/v1",
        apiKeyHeader: "X-Api-Key",
        apiKey: "made-up-1",
      }
    );
    expect(parsed.base_url).toBe("https://auth.example.com");
    expect(parsed.endpoint).toBe("/oauth/auth/v1/token");
    expect(parsed.headers).toMatchObject({ "X-Api-Key": "made-up-1" });
  });

  it("stay as names wherever they are empty", () => {
    const xml = { mode: "raw", raw: "<password>{{password}}</password>" };
    expect(read({ url: "https://a.example.com/x", body: xml }, { password: "" }).data).toBe(
      "<password>{{password}}</password>"
    );
    const parsed = read(
      {
        url: "{{plainBase}}{{plainPrefix}}/users",
        header: [{ key: "Cookie", value: "JSESSIONID={{sessionId}}; lang=en" }],
      },
      { plainBase: "", plainPrefix: "/v1", sessionId: "" }
    );
    expect(`${parsed.base_url}${parsed.endpoint}`).toBe("https://{{plainBase}}/v1/users");
    expect(JSON.stringify(parsed)).toContain("{{sessionId}}");
  });
});

describe("an empty cell of a data file", () => {
  const parsed = parseCurl(
    `curl https://a.example.com/login -H 'Content-Type: application/json' -d '{"username":"bob","password":"made-up-1"}'`
  );
  const places = listPlaces(parsed);
  const read = (blankIsEmpty: boolean) => {
    const data = readTable(
      'case,username,password,status\nblank,bob,,400\nquoted,"",made-up-2,400\nsays,"a ""b""",(not sent),400\n'
    );
    if ("problem" in data) throw new Error(data.problem);
    const uses = matchColumns(data.columns, places);
    return withRows(EMPTY_TABLE, data, uses, places, [200], blankIsEmpty).pinned.map((row) =>
      Object.fromEntries(row.set.map((s) => [s.place, s.value]))
    );
  };

  it("is one too when a program puts every cell in quotes", () => {
    const data = readTable('"username","password"\n"bob",""\n');
    expect(data).toMatchObject({ rows: [["bob", null]] });
  });

  it("sends what the request has, or an empty text when that is asked for", () => {
    expect(read(false)).toEqual([
      { "/username": { json: '"bob"' } },
      { "/username": { json: '""' }, "/password": { secret: "OTHER_PASSWORD" } },
      { "/username": { json: '"a \\"b\\""' }, "/password": { absent: true } },
    ]);
    expect(read(true)[0]).toEqual({
      "/username": { json: '"bob"' },
      "/password": { json: '""' },
    });
  });
});

describe("a suite that was opened again", () => {
  it("still knows the place of a password that was left out, in JSON and in XML", () => {
    const json = parseCurl(
      `curl https://a.example.com/x -H 'Content-Type: application/json' -d '{"a":[{"password":"[REDACTED]"}],"b":1}'`
    );
    expect(listPlaces(json).filter((p) => p.secret)).toMatchObject([{ place: "/a/0/password" }]);
    const xml = parseCurl(
      `curl https://a.example.com/x -H 'Content-Type: text/xml' -d '<u><password>[REDACTED]</password><b>1</b></u>'`
    );
    expect(listPlaces(xml).filter((p) => p.secret)).toMatchObject([{ label: "password" }]);
  });
});

describe("a login suite that was saved, opened and given a table of passwords", () => {
  it("writes none of them, in any target", async () => {
    const parsed = parseCurl(
      `curl https://a.example.com/login -H 'Content-Type: application/json' -d '{"username":"bob","password":"made-up-1"}'`
    );
    const opened = readSuiteFile(writeSuiteFile([item("a", parsed)], emptySuite("s"), null));
    if ("problem" in opened) throw new Error(opened.problem);
    const { items, suite } = opened.content;
    const request = items[0]!;
    const data = readTable(
      "case,username,password,status\nwrong,bob,made-up-2,401\nold,bob,made-up-3,401"
    );
    if ("problem" in data) throw new Error(data.problem);
    const places = listPlaces(request.parsed);
    const table = withRows(EMPTY_TABLE, data, matchColumns(data.columns, places), places, [200]);
    const filled = withTable(request.parsed, table);
    for (const target of [
      "playwright-ts",
      "playwright-java",
      "python-pytest",
      "java-restassured",
    ] as const) {
      const { files, needs } = await generateSuite(
        suiteJob([{ ...request, parsed: filled }], suite, {
          ...DEFAULT_SUITE_SETTINGS,
          target,
        })
      );
      expect(files.map((f) => f.content).join()).not.toMatch(/made-up|REDACTED/);
      expect(needs).toEqual(["PASSWORD", "OTHER_PASSWORD", "OTHER_PASSWORD_2"]);
    }
  });
});

describe("the IDs of an address in an API's description", () => {
  const read = (statuses: string[]) => {
    const id = { name: "id", in: "path", required: true };
    const [found] = imported("openapi", {
      openapi: "3.0.0",
      info: { title: "a", version: "1" },
      servers: [{ url: "https://a.example.com" }],
      paths: {
        "/accounts/{id}": {
          delete: {
            parameters: [{ ...id, schema: { type: "integer", minimum: 1, example: 7 } }],
            responses: Object.fromEntries(statuses.map((s) => [s, { description: "" }])),
          },
        },
      },
    });
    return specCases(
      nameSpecPath(found!.parsed, found!.parsed.test_design!.spec!.operation)
    ).fields.find((f) => f.place === "path id")!;
  };

  it("are no values to try on records that exist", () => {
    expect(read(["204", "404"]).good).toEqual([]);
    expect(read(["204", "404"]).bad.length).toBeGreaterThan(0);
    expect(read(["204", "404"]).bad.every((v) => v.expected?.join() === "404")).toBe(true);
    expect(read(["204", "400", "404"]).bad.some((v) => v.expected)).toBe(false);
  });
});

describe("a variable that holds several parts of an address", () => {
  it("keeps its slashes when the address comes in parts", () => {
    const [read] = imported("postman", {
      info: { name: "c" },
      variable: [{ key: "apiPath", value: "/auth/v1" }],
      item: [
        {
          name: "r",
          request: {
            method: "GET",
            url: { host: ["https://a", "example", "com"], path: ["{{apiPath}}", "users", ""] },
          },
        },
      ],
    });
    expect(read!.parsed.endpoint).toBe("/auth/v1/users/");
  });
});

describe("the environments of a collection", () => {
  const load = (
    urls: Array<string | object>,
    values: Record<string, string>,
    variable: Array<{ key: string; value: string }> = []
  ) => {
    const environment = (name: string, vars: Record<string, string>): PostmanEnvironment => ({
      name,
      values: Object.entries(vars).map(([key, value]) => ({ key, value })),
    });
    const qa = environment("QA", values);
    const collection = {
      info: { name: "c" },
      variable,
      item: urls.map((url, i) => ({ name: `r${i}`, request: { method: "GET", url } })),
    } as unknown as PostmanCollection;
    const read = readCommands(
      convertImport("postman", collection, qa).requests.map((r) => ({
        curl: r.curlCommand,
        from: r,
      }))
    );
    const bases = read.items.map((i) => i.parsed.base_url!);
    let suite = withEnvironment(
      emptySuite("s"),
      environmentColumn(qa, collection)!,
      bases,
      read.hosts
    );
    return {
      items: read.items.map((i) => item(i.id!, i.parsed)),
      add: (vars: Record<string, string>) => {
        const column = environmentColumn(environment("Staging", vars), collection)!;
        suite = withEnvironment(suite, column, bases);
        return suite.environments.map((e) => e.values);
      },
      suite: () => suite,
    };
  };

  it("set the host by the variable that holds it, without the path the requests have", () => {
    const more = { docs: "https://docs.example.com/x", region: "south" };
    const { items, add, suite } = load(["{{api}}/users"], {
      api: "https://qa.example.com/api/v1",
      ...more,
    });
    expect(items[0]!.parsed.endpoint).toBe("/api/v1/users");
    const rest = { DOCS: "https://docs.example.com/x", REGION: "south" };
    expect(add({ api: "staging.example.com:8443/api/v1", ...more })).toEqual([
      { BASE_URL: "https://qa.example.com", ...rest },
      { BASE_URL: "https://staging.example.com:8443", ...rest },
    ]);
    expect(suiteSettings(items, suite())[0]!.name).toBe("BASE_URL");
  });

  it("keep a sign-in's host and the API's apart, whichever comes first", () => {
    const { add } = load(["{{authUrl}}/token", "{{baseUrl}}/users"], {
      authUrl: "https://auth.qa.example.com",
      baseUrl: "https://qa.example.com/api",
    });
    const staging = {
      authUrl: "https://auth.st.example.com",
      baseUrl: "https://st.example.com/api",
    };
    expect(add(staging)).toEqual([
      { BASE_URL: "https://auth.qa.example.com", QA_BASE_URL: "https://qa.example.com" },
      { BASE_URL: "https://auth.st.example.com", QA_BASE_URL: "https://st.example.com" },
    ]);
  });

  it("follow the variable that requests use, not another one with the same host", () => {
    const qa = { baseUrl: "https://qa.example.com/api", webUrl: "https://qa.example.com" };
    const st = { baseUrl: "https://st.example.com/api", webUrl: "https://web.example.com" };
    expect(load(["{{baseUrl}}/users"], qa).add(st)[1]).toMatchObject({
      BASE_URL: "https://st.example.com",
    });
    expect(load(["{{baseUrl}}/users"], qa).add({ baseUrl: st.baseUrl })[1]).toEqual({
      BASE_URL: "https://st.example.com",
    });
  });

  it("work out a host of several variables, and leave one out that has no value", () => {
    const { add } = load(["http://{{host}}:{{port}}/users"], { host: "localhost", port: "8080" });
    expect(add({ host: "10.0.0.5", port: "9090" })).toEqual([
      { BASE_URL: "http://localhost:8080" },
      { BASE_URL: "http://10.0.0.5:9090" },
    ]);
    const alone = load(["http://{{host}}:{{port}}/users"], { host: "localhost", port: "8080" });
    expect(alone.add({ host: "10.0.0.5" })[1]).toEqual({ API_HOST: "10.0.0.5" });
  });

  it("take the address as Postman exports it, in parts", () => {
    const parts = (host: string, port?: string) => ({
      raw: `http://${host}/users`,
      protocol: "http",
      host: [host],
      ...(port && { port }),
      path: ["users"],
    });
    const bare = load([parts("{{baseUrl}}")], { baseUrl: "localhost:8080/api" });
    expect(bare.items[0]!.parsed).toMatchObject({
      base_url: "http://localhost:8080",
      endpoint: "/api/users",
    });
    expect(bare.add({ baseUrl: "10.0.0.5:8080/api" })).toEqual([
      { BASE_URL: "http://localhost:8080" },
      { BASE_URL: "http://10.0.0.5:8080" },
    ]);
    const two = load([parts("{{host}}", "{{port}}")], { host: "localhost", port: "8080" });
    expect(two.items[0]!.parsed.base_url).toBe("http://localhost:8080");
    expect(two.add({ host: "10.0.0.5", port: "90" })[1]).toEqual({
      BASE_URL: "http://10.0.0.5:90",
    });
  });

  it("work out a variable of the collection with those of the environment", () => {
    const variable = [{ key: "baseUrl", value: "http://{{host}}/api" }];
    const { add } = load(["{{baseUrl}}/users"], { host: "qa.example.com" }, variable);
    expect(add({ host: "st.example.com" })).toEqual([
      { BASE_URL: "http://qa.example.com" },
      { BASE_URL: "http://st.example.com" },
    ]);
  });

  it("leave a request alone that has its own host written out", () => {
    const { suite } = load(["https://partner.example.com/users"], {
      baseUrl: "https://qa.example.com/api",
    });
    expect(suite().environments[0]!.values).toEqual({});
  });

  it("never keep a password that stands in an address", async () => {
    const { items, suite } = load(["{{baseUrl}}/users"], {
      baseUrl: "http://bob:made-up-pw1@qa.example.com/api",
      other: "http://bob:made-up-pw1@db.example.com",
    });
    expect(items[0]!.parsed.endpoint).toBe("/api/users");
    expect(suite().environments[0]!.values).toEqual({ BASE_URL: "http://qa.example.com" });
    const typed = {
      ...suite(),
      environments: [{ name: "qa", values: { BASE_URL: "http://bob:made-up-pw1@qa.example.com" } }],
    };
    const { files } = await generateSuite(
      suiteJob(items, typed, { ...DEFAULT_SUITE_SETTINGS, target: "python-pytest" })
    );
    const env = files.find((f) => f.path === ".env.example")!.content;
    expect(env).toContain("BASE_URL=http://qa.example.com");
    expect(env).not.toContain("made-up-pw1");
  });

  it("take a path that only the second one has, and say when both have one", () => {
    const qa = { baseUrl: "https://qa.example.com" };
    expect(
      load(["{{baseUrl}}/users"], qa).add({ baseUrl: "https://st.example.com/shop/" })[1]
    ).toEqual({ BASE_URL: "https://st.example.com/shop" });
    const both = load(["{{baseUrl}}/users"], { baseUrl: "https://qa.example.com/v1" });
    both.add({ baseUrl: "https://st.example.com/v2" });
    expect(
      readyList(both.items, both.suite(), null)
        .map((l) => l.text)
        .join()
    ).toMatch(/ends in \/v2 in staging, but the requests keep \/v1/);
  });

  it("say when a value differs that no request reads", () => {
    const { items, add, suite } = load(["{{baseUrl}}/{{tenant}}"], {
      baseUrl: "https://qa.example.com",
      tenant: "acme",
    });
    const lines = () =>
      readyList(items, suite(), null).filter((l) => l.at && "suite" in l.at && l.text);
    expect(lines()).toEqual([]);
    add({ baseUrl: "https://st.example.com", tenant: "other" });
    expect(lines()).toMatchObject([{ text: expect.stringContaining("TENANT") as string }]);
  });
});

describe("a secret beside an address in a body", () => {
  it("stays one, and an empty one is still asked for", () => {
    const read = (vars: Record<string, string>) =>
      imported("postman", {
        info: { name: "c" },
        variable: Object.entries(vars).map(([key, value]) => ({ key, value })),
        item: [
          {
            name: "r",
            request: {
              method: "POST",
              url: "https://a.example.com/x",
              header: [{ key: "Content-Type", value: "application/json" }],
              body: {
                mode: "raw",
                raw: '{"callbackUrl":"https://shop.example.com","value":"{{authToken}}"}',
              },
            },
          },
        ],
      })[0]!.parsed;
    for (const value of ["made-up-1", "made/up/2"])
      expect(read({ authToken: value }).test_design?.sources).toEqual({
        "/value": { kind: "secret", name: "AUTH_TOKEN" },
      });
    expect(JSON.stringify(read({ authToken: "" }).data)).toContain("{{authToken}}");
  });
});
