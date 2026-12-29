import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import {
  draft07,
  matchOperation,
  nameSpecPath,
  readSpec,
  ruleFor,
  specCases,
} from "@/lib/design/spec";
import type { OpenApiSpec } from "@/types/import";

const spec = (paths: object, more: object = {}) =>
  readSpec({
    openapi: "3.0.3",
    info: { title: "x", version: "1" },
    paths,
    ...more,
  } as unknown as OpenApiSpec);
const body = (schema: object, components: object = {}) =>
  spec(
    {
      "/x": {
        post: { requestBody: { content: { "application/json": { schema } } }, responses: {} },
      },
    },
    { components: { schemas: components } }
  )[0]!.rules;

describe("the rules of a body", () => {
  it("joins allOf, follows references, and stops where a schema holds itself", () => {
    const rules = body(
      {
        allOf: [
          { $ref: "#/components/schemas/Base" },
          {
            type: "object",
            required: ["name"],
            properties: { name: { type: "string", pattern: "^[A-Z]+$" } },
          },
        ],
      },
      {
        Base: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "integer", readOnly: false },
            server: { type: "string", readOnly: true },
            child: { $ref: "#/components/schemas/Base" },
            list: {
              type: "array",
              items: { type: "object", properties: { qty: { type: "integer", minimum: 1 } } },
            },
          },
        },
      }
    );
    const places = rules.fields.map((f) => f.place);
    expect(places).toEqual(
      expect.arrayContaining(["/id", "/name", "/child", "/list", "/list/0/qty"])
    );
    expect(places).not.toContain("/server");
    expect(ruleFor(rules, "/name")).toMatchObject({ required: true, pattern: "^[A-Z]+$" });
    expect(ruleFor(rules, "/list/3/qty")).toMatchObject({ min: "1" });
  });

  it("keeps each kind of a body that can be several, and uses the chosen one", () => {
    const rules = body(
      {
        oneOf: [
          { $ref: "#/components/schemas/Card" },
          { title: "Bank", type: "object", properties: { iban: { type: "string" } } },
          { type: "object", properties: { other: { type: "string" } } },
        ],
      },
      {
        Card: {
          type: "object",
          required: ["pan"],
          properties: { pan: { type: "string", minLength: 12 } },
        },
      }
    );
    expect(rules.variants?.map((v) => v.name)).toEqual(["Card", "Bank", "Variant 3"]);
    expect(ruleFor(rules, "/pan")).toMatchObject({ required: true });
    expect(ruleFor({ ...rules, variant: 1 }, "/pan")).toBeUndefined();
    expect(ruleFor({ ...rules, variant: 1 }, "/iban")).toBeDefined();
  });

  it("one kind or null is that kind, nullable", () => {
    const rules = body({
      type: "object",
      properties: {
        a: { oneOf: [{ type: "string", maxLength: 3 }, { type: "null" }] },
        b: { type: "string", nullable: true },
        c: { const: 5 },
      },
    });
    expect(ruleFor(rules, "/a")).toMatchObject({ nullable: true, maxLength: 3 });
    expect(ruleFor(rules, "/b")).toMatchObject({ nullable: true });
  });

  it("reads forms, files and parameters", () => {
    const [up, form] = spec({
      "/up": {
        parameters: [
          { name: "id", in: "query", required: true, schema: { type: "integer" }, example: 5 },
          { name: "sid", in: "cookie", schema: { type: "string" } },
        ],
        post: {
          requestBody: {
            content: {
              "multipart/form-data": {
                schema: {
                  type: "object",
                  required: ["file"],
                  properties: {
                    file: { type: "string", format: "binary" },
                    note: { type: "string", maxLength: 9 },
                    made: { type: "string", readOnly: true },
                  },
                },
              },
            },
          },
          responses: {},
        },
      },
      "/form": {
        post: {
          requestBody: {
            content: {
              "application/x-www-form-urlencoded": {
                schema: { type: "object", properties: { a: { type: "string" } } },
              },
            },
          },
          responses: {},
        },
      },
    });
    expect(ruleFor(up!.rules, "part file")).toEqual({ place: "part file", required: true });
    expect(ruleFor(up!.rules, "part note")).toMatchObject({ maxLength: 9 });
    expect(ruleFor(up!.rules, "part made")).toBeUndefined();
    expect(ruleFor(up!.rules, "query id")).toMatchObject({ required: true, example: "5" });
    expect(ruleFor(up!.rules, "cookie sid")).toBeDefined();
    expect(ruleFor(form!.rules, "form a")).toBeDefined();
    const swagger = readSpec({
      swagger: "2.0",
      info: { title: "x", version: "1" },
      paths: {
        "/f": {
          post: {
            consumes: ["application/x-www-form-urlencoded"],
            parameters: [{ name: "a", in: "formData", type: "string", required: true }],
            responses: {},
          },
        },
        "/g": {
          post: { parameters: [{ name: "f", in: "formData", type: "file" }], responses: {} },
        },
      },
    } as unknown as OpenApiSpec);
    expect(ruleFor(swagger[0]!.rules, "form a")).toMatchObject({ required: true });
    expect(ruleFor(swagger[1]!.rules, "part f")).toBeDefined();
  });
});

describe("response schemas for a draft-07 validator", () => {
  const convert = (schema: object, components: object = {}) => {
    const left = new Set<string>();
    const { $schema, ...out } = draft07({ components: { schemas: components } }, schema, left);
    expect($schema).toMatch(/draft-07/);
    return { out, left: [...left] };
  };

  it("turns each word that means something else there", () => {
    expect(convert({ type: "string", nullable: true, enum: ["A"], example: "A" }).out).toEqual({
      type: ["string", "null"],
      enum: ["A", null],
    });
    expect(
      convert({
        type: "number",
        minimum: 1,
        exclusiveMinimum: true,
        maximum: 9,
        exclusiveMaximum: false,
      }).out
    ).toEqual({ type: "number", exclusiveMinimum: 1, maximum: 9 });
    expect(convert({ type: "number", exclusiveMaximum: 5 }).out).toEqual({
      type: "number",
      exclusiveMaximum: 5,
    });
    expect(convert({ type: "array", prefixItems: [{ type: "string" }], items: false }).out).toEqual(
      { type: "array", items: [{ type: "string" }], additionalItems: false }
    );
    expect(convert({ type: "array", items: [{ type: "string" }] }).out).toEqual({
      type: "array",
      items: [{ type: "string" }],
    });
    expect(convert({ dependentRequired: { a: ["b"] } }).out).toEqual({
      dependencies: { a: ["b"] },
    });
    expect(convert({ anyOf: [{ type: "string" }, true] }).out).toEqual({
      anyOf: [{ type: "string" }, true],
    });
    expect(convert({ additionalProperties: { nullable: true } }).out).toEqual({
      additionalProperties: {},
    });
    expect(convert({ type: "file" }).out).toEqual({});
  });

  it("leaves out fields that are only for sending, and names the words it can't write", () => {
    expect(
      convert({
        type: "object",
        required: ["pw", "id"],
        properties: { pw: { type: "string", writeOnly: true }, id: {} },
        unevaluatedProperties: false,
      })
    ).toEqual({
      out: { type: "object", required: ["id"], properties: { id: {} } },
      left: ["unevaluatedProperties"],
    });
  });

  it("shared parts, words beside a reference, and a reference that leads nowhere", () => {
    const { out } = convert(
      {
        type: "object",
        properties: {
          a: { $ref: "#/components/schemas/Node" },
          b: { $ref: "#/components/schemas/Node", nullable: true },
          c: { $ref: "#/components/schemas/Node", description: "x" },
          d: { $ref: "#/nope" },
        },
      },
      { Node: { type: "object", properties: { next: { $ref: "#/components/schemas/Node" } } } }
    );
    expect(out).toMatchObject({
      properties: {
        a: { $ref: "#/definitions/Node" },
        b: { anyOf: [{ $ref: "#/definitions/Node" }, { type: "null" }] },
        d: {},
      },
      definitions: {
        Node: { type: "object", properties: { next: { $ref: "#/definitions/Node" } } },
      },
    });
  });
});

describe("requests and operations", () => {
  const ops = spec(
    {
      "/users/{userId}/orders": { get: { responses: { 200: {}, "4XX": {} } } },
      "/{a}": { get: { responses: {} } },
    },
    { servers: [{ url: "https://gw.io/api/v2" }] }
  );

  it("a gateway's own path in front doesn't matter, an address with nothing fixed in common does", () => {
    expect(
      matchOperation(parseCurl("curl https://gw.io/api/v2/users/5/orders?x=1"), ops)?.path
    ).toBe("/api/v2/users/{userId}/orders");
    expect(matchOperation(parseCurl("curl https://other.io/users/5/orders"), ops)?.path).toBe(
      "/api/v2/users/{userId}/orders"
    );
    expect(matchOperation(parseCurl("curl https://other.io/zzz"), ops)).toBeNull();
  });

  it("a variable is named once, and a path too short stays as it is", () => {
    const named = nameSpecPath(
      parseCurl("curl https://gw.io/users/a%20b/orders"),
      "GET /users/{user-id}/orders"
    );
    expect(named.test_design?.pathValues).toEqual({ user_id: "a b" });
    expect(nameSpecPath(named, "GET /users/{user-id}/orders")).toBe(named);
    const short = parseCurl("curl https://gw.io/orders");
    expect(nameSpecPath(short, "GET /users/{id}/orders")).toBe(short);
    expect(
      nameSpecPath(parseCurl("curl https://gw.io/users/%zz/orders"), "GET /users/{id}/orders")
        .test_design?.pathValues
    ).toEqual({ id: "%zz" });
  });

  it("no spec, no change to the cases", () => {
    expect(specCases(parseCurl("curl https://gw.io/x")).fields).toEqual([]);
  });
});
