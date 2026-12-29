/** What a spec, a data file, a recording or a collection says, taken as it is meant. */
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { EMPTY_TABLE, expandCases } from "@/lib/design/cases";
import { withRows, type ColumnUse } from "@/lib/design/csv";
import { emptySuite } from "@/lib/design/defaults";
import { suiteItems } from "@/lib/design/generateSettings";
import { withImportedDesign } from "@/lib/design/importDesign";
import { readCommands } from "@/lib/design/incoming";
import { replacePersonal } from "@/lib/design/personal";
import { listPlaces } from "@/lib/design/places";
import { readyList } from "@/lib/design/ready";
import { expectedStatus } from "@/lib/design/status";
import { convertImport } from "@/lib/parsers/importRequests";
import { sampleNumber, sampleText } from "@/lib/parsers/sample";
import type { BatchItem } from "@/types/batch";
import type { ParsedCurl } from "@/types/curl";
import type { OpenApiSpec, PostmanCollection } from "@/types/import";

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
