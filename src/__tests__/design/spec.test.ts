import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { expandCases } from "@/lib/design/cases";
import { listPlaces } from "@/lib/design/places";
import { ruleValues, suggestValues, withRule } from "@/lib/design/suggest";
import {
  coverage,
  matchOperation,
  nameSpecPath,
  readSpec,
  ruleFor,
  specCases,
  unknownId,
} from "@/lib/design/spec";
import type { OpenApiSpec } from "@/types/import";
import type { ParsedCurl } from "@/types/curl";

const SPEC = {
  openapi: "3.1.0",
  info: { title: "Bank", version: "1" },
  servers: [{ url: "https://api.bank.io/v1" }],
  security: [{ bearer: [] }],
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
    schemas: {
      Account: {
        type: "object",
        required: ["id", "country"],
        properties: {
          id: { type: "integer" },
          country: { $ref: "#/components/schemas/Country" },
          parent: { $ref: "#/components/schemas/Account" },
        },
      },
      Country: { type: "string", enum: ["IN", "US", "GB"] },
    },
  },
  paths: {
    "/accounts": {
      post: {
        operationId: "createAccount",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["country", "name"],
                properties: {
                  country: { $ref: "#/components/schemas/Country" },
                  name: { type: "string", minLength: 2, maxLength: 30 },
                  amount: { type: "number", minimum: 1, exclusiveMaximum: 100, multipleOf: 0.01 },
                  nickname: { type: ["string", "null"], maxLength: 10 },
                  tags: { type: "array", minItems: 1, maxItems: 3, items: { type: "string" } },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description: "",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Account" } } },
          },
          "400": { description: "" },
          "401": { description: "" },
          "403": { description: "" },
          "429": { description: "" },
          "500": { description: "" },
        },
      },
    },
    "/accounts/{accountId}": {
      get: {
        parameters: [
          { name: "accountId", in: "path", required: true, schema: { type: "integer" } },
          {
            name: "limit",
            in: "query",
            required: true,
            schema: { type: "integer", minimum: 1, maximum: 50 },
          },
        ],
        responses: { "200": { description: "" }, "404": { description: "" } },
      },
    },
    "/accounts/me": { get: { responses: { "200": { description: "" } } } },
  },
} as unknown as OpenApiSpec;

const operations = readSpec(SPEC);
const withSpec = (curl: string): ParsedCurl => {
  const parsed = parseCurl(curl);
  const op = matchOperation(parsed, operations)!;
  return nameSpecPath(
    { ...parsed, test_design: { ...parsed.test_design, spec: op.rules } },
    op.rules.operation
  );
};
const CREATE = `curl -X POST https://api.bank.io/v1/accounts -H 'Authorization: Bearer t-123456' -H 'Content-Type: application/json' -d '{"country":"IN","name":"Asha","amount":10.10,"nickname":"a","tags":["x"]}'`;

describe("reading a spec", () => {
  it("keeps each operation's limits, required fields and statuses", () => {
    const create = operations.find((o) => o.rules.operation.startsWith("POST"))!.rules;
    expect(ruleFor(create, "/country")).toMatchObject({
      required: true,
      enum: ['"IN"', '"US"', '"GB"'],
    });
    expect(ruleFor(create, "/name")).toMatchObject({ required: true, minLength: 2, maxLength: 30 });
    expect(ruleFor(create, "/amount")).toMatchObject({ min: "1", max: "100", exclusiveMax: true });
    expect(ruleFor(create, "/nickname")).toMatchObject({ nullable: true });
    expect(create.statuses).toEqual(["201", "400", "401", "403", "429", "500"]);
  });

  it("writes response schemas a draft-07 validator reads, one that holds itself included", () => {
    const { responses } = operations.find((o) => o.rules.operation.startsWith("POST"))!.rules;
    const text = JSON.stringify(responses);
    expect(text).toContain("definitions");
    expect(text).not.toContain("#/components/");
  });

  it("reads Swagger 2 the same way", () => {
    const [op] = readSpec({
      swagger: "2.0",
      info: { title: "x", version: "1" },
      paths: {
        "/pets": {
          post: {
            parameters: [
              {
                name: "body",
                in: "body",
                required: true,
                schema: {
                  type: "object",
                  required: ["name"],
                  properties: { name: { type: "string", maxLength: 5 } },
                },
              },
              { name: "X-Trace", in: "header", required: true, type: "string", minLength: 3 },
            ],
            responses: { "200": { description: "", schema: { type: "object" } } },
          },
        },
      },
    } as unknown as OpenApiSpec);
    expect(ruleFor(op!.rules, "/name")).toMatchObject({ required: true, maxLength: 5 });
    expect(ruleFor(op!.rules, "header X-Trace")).toMatchObject({ required: true, minLength: 3 });
    expect(op!.rules.responses).toHaveProperty("200");
  });
});

describe("matching a request with its operation", () => {
  it("prefers a fixed part of the path over a variable one", () => {
    const op = (curl: string) => matchOperation(parseCurl(curl), operations)?.rules.operation;
    expect(op("curl https://api.bank.io/v1/accounts/me")).toBe("GET /accounts/me");
    expect(op("curl https://api.bank.io/v1/accounts/12")).toBe("GET /accounts/{accountId}");
    expect(op("curl https://api.bank.io/v1/cards")).toBeUndefined();
    expect(op("curl -X DELETE https://api.bank.io/v1/accounts/12")).toBeUndefined();
  });

  it("names the path values as the spec does, with the request's own values", () => {
    expect(
      withSpec("curl 'https://api.bank.io/v1/accounts/12?limit=5'").test_design?.pathValues
    ).toEqual({
      accountId: "12",
    });
  });
});

describe("cases from the spec", () => {
  it("fills limits, listed values and required fields, and leaves the credentials to access rows", () => {
    const table = specCases(withSpec(CREATE));
    const field = (place: string) => table.fields.find((f) => f.place === place)!;
    const texts = (list: Array<{ value: unknown }>) => JSON.stringify(list.map((v) => v.value));
    expect(texts(field("/country").good)).toBe('[{"json":"\\"US\\""},{"json":"\\"GB\\""}]');
    expect(field("/country").required).toBe("spec");
    expect(texts(field("/amount").good)).toContain('"1"');
    expect(texts(field("/amount").good)).toContain("99.99");
    expect(texts(field("/amount").bad)).toContain('"100"');
    expect(field("/tags").bad.map((b) => b.value)).toContainEqual({ json: "[]" });
    expect(table.fields.some((f) => f.place === "header Authorization")).toBe(false);
    expect(table.access).toEqual({
      none: { expected: [401] },
      wrong: { expected: [401] },
      other: { expected: [403], env: "OTHER_USER_TOKEN" },
    });
  });

  it("asks for an ID that nothing has when the spec has a 404", () => {
    expect(
      specCases(withSpec("curl 'https://api.bank.io/v1/accounts/12?limit=5'")).unknownIds
    ).toEqual([{ place: "path accountId", value: "999999999", expected: [404] }]);
    expect(unknownId("6f1c2a34-0b5e-4d1f-9f5e-2f1f0a7c9d11")).toMatch(/^f{8}-/);
    expect(unknownId("acc_12ab")).toBe("acc_no-such-id");
  });

  it("keeps what the user added or turned down", () => {
    const parsed = withSpec(CREATE);
    const first = specCases(parsed);
    const edited = {
      ...first,
      fields: first.fields.map((f) =>
        f.place === "/country"
          ? { ...f, good: [{ value: { json: '"FR"' } }], dismissed: ['{"json":"\\"US\\""}'] }
          : f
      ),
    };
    const again = specCases({ ...parsed, test_design: { ...parsed.test_design, cases: edited } });
    const values = again.fields.find((f) => f.place === "/country")!.good.map((g) => g.value);
    expect(values).toContainEqual({ json: '"FR"' });
    expect(values).not.toContainEqual({ json: '"US"' });
  });

  it("makes rows that carry the spec's expectations", () => {
    const parsed = withSpec(CREATE);
    const rows = expandCases(specCases(parsed), {
      places: listPlaces(parsed),
      status: [201],
      badValueStatus: [400],
    } as never);
    expect(rows.rejected.map((r) => r.name)).toEqual(
      expect.arrayContaining([expect.stringMatching(/country.*not sent/i)])
    );
  });
});

describe("coverage", () => {
  it("says which documented answers have a case, without the ones nobody can cause", () => {
    const parsed = withSpec(CREATE);
    const rows = coverage(operations, [{ name: "Create", parsed, expected: [201, 400] }]);
    expect(rows.find((r) => r.operation === "POST /accounts")).toEqual({
      operation: "POST /accounts",
      request: "Create",
      statuses: [
        { status: "201", covered: true },
        { status: "400", covered: true },
        { status: "401", covered: false },
        { status: "403", covered: false },
      ],
    });
    expect(rows.find((r) => r.operation === "GET /accounts/me")!.request).toBeNull();
  });
});

describe("values worth trying", () => {
  const info = (curl: string, place: string) =>
    listPlaces(parseCurl(curl)).find((p) => p.place === place)!;
  const json = (body: string) =>
    `curl https://a.io -H 'Content-Type: application/json' -d '${body}'`;
  const labels = (body: string, place: string) =>
    suggestValues(info(json(body), place)).map((s) => s.label);

  it("depend on what the value looks like", () => {
    expect(labels('{"a":"asha@example.com"}', "/a")).toContain("no email");
    expect(labels('{"a":"2026-12-29"}', "/a")).toContain("impossible date");
    expect(labels('{"a":"6f1c2a34-0b5e-4d1f-9f5e-2f1f0a7c9d11"}', "/a")).toContain("no UUID");
    expect(labels('{"a":"12345"}', "/a")).toContain("with a letter");
    expect(labels('{"a":5}', "/a")).toEqual(
      expect.arrayContaining(["zero", "below zero", "as text"])
    );
    expect(labels('{"a":true}', "/a")).toEqual(["the other value", "as text"]);
    expect(labels('{"a":[1,2]}', "/a")).toEqual(["empty list", "same item twice"]);
    expect(labels('{"a":{"b":1}}', "/a")).toEqual(["empty object"]);
    expect(
      suggestValues(info("curl https://a.io -F f=@x.pdf", "part f")).map((s) => s.label)
    ).toEqual(["empty file"]);
  });

  it("follow the spec's own limits to the last step", () => {
    const { good, bad } = ruleValues({
      place: "/n",
      type: "integer",
      min: "1",
      max: "10",
      exclusiveMin: true,
    });
    expect(good.map((g) => g.value)).toEqual(
      expect.arrayContaining([{ json: "2" }, { json: "10" }])
    );
    expect(bad.map((b) => b.value)).toEqual(
      expect.arrayContaining([{ json: "1" }, { json: "11" }])
    );
    const text = ruleValues({
      place: "/t",
      type: "string",
      minLength: 2,
      maxLength: 4,
      format: "email",
    });
    expect(text.bad.length).toBeGreaterThan(1);
    expect(
      withRule({ place: "/n", good: [], bad: [] }, { place: "/n", required: true }).required
    ).toBe("spec");
  });
});
