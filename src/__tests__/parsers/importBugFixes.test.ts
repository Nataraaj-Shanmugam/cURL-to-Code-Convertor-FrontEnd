import { describe, it, expect } from "vitest";
import { parsePostmanCollection } from "@/lib/parsers/postmanParser";
import { parseOpenApiSpec } from "@/lib/parsers/openApiParser";
import type { OpenApiSpec, PostmanCollection, PostmanEnvironment } from "@/types/import";

const graphqlBody = (variables: unknown, values: Record<string, string>) => {
  const collection = {
    info: { name: "c" },
    item: [
      {
        name: "q",
        request: {
          method: "POST",
          url: "https://h.test/graphql",
          body: { mode: "graphql", graphql: { query: "{ a }", variables } },
        },
      },
    ],
  } as unknown as PostmanCollection;
  const env = {
    values: Object.entries(values).map(([key, value]) => ({ key, value })),
  } as PostmanEnvironment;
  const [request] = parsePostmanCollection(collection, env);
  // The body is the -d argument; recover the JSON it carries.
  const match = /-d '([\s\S]*)'/.exec(request!.curlCommand);
  return JSON.parse(match![1]!.replace(/'\\''/g, "'")) as { query: string; variables: unknown };
};

describe("Postman GraphQL variables (B12)", () => {
  const tricky = 'say "hi"\nthen go';

  it("keeps a variable value with quotes and newlines inside object variables", () => {
    expect(
      graphqlBody(
        { text: "{{msg}}", list: ["{{msg}}", 3], nested: { ok: true, n: null } },
        { msg: tricky }
      ).variables
    ).toEqual({
      text: tricky,
      list: [tricky, 3],
      nested: { ok: true, n: null },
    });
  });

  it("keeps such a value inside variables written as JSON text", () => {
    expect(graphqlBody('{"text": "{{msg}}", "count": 2}', { msg: tricky }).variables).toEqual({
      text: tricky,
      count: 2,
    });
  });

  it("resolves variable names used as keys", () => {
    expect(graphqlBody({ "{{field}}": 1 }, { field: "id" }).variables).toEqual({ id: 1 });
  });

  it("still substitutes an unquoted variable, then parses the result", () => {
    expect(graphqlBody('{"id": {{id}}}', { id: "42" }).variables).toEqual({ id: 42 });
  });

  it("keeps the text when it is not JSON even after substitution", () => {
    expect(graphqlBody('{"id": {{id}}', { id: "42" }).variables).toBe('{"id": 42');
  });

  it('treats a "__proto__" key as an ordinary key', () => {
    const variables = graphqlBody('{"__proto__": {"polluted": "{{v}}"}}', { v: "yes" })
      .variables as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(variables, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

const openApi = (extra: Record<string, unknown>) =>
  parseOpenApiSpec({
    openapi: "3.0.0",
    info: { title: "t", version: "1" },
    paths: { "/x": { get: {} } },
    ...extra,
  } as unknown as OpenApiSpec)[0]!;

describe("OpenAPI servers without a host (B16)", () => {
  it.each([
    ["relative server", { servers: [{ url: "/api/v3" }] }, '"/api/v3" has no host'],
    ["dot-relative server", { servers: [{ url: "./api" }] }, '"./api" has no host'],
    ["Swagger basePath only", { basePath: "/only" }, '"/only" has no host'],
    ["no server at all", {}, "names no server"],
  ])("%s: says the host is a stand-in", (_name, extra, phrase) => {
    const request = openApi(extra);
    expect(request.url.startsWith("https://api.example.com")).toBe(true);
    expect(request.hostNote).toContain(phrase);
    expect(request.hostNote).toContain("Replace it with your API's host");
  });

  it.each([
    ["absolute server", { servers: [{ url: "https://real.test/v1" }] }],
    ["protocol-relative server", { servers: [{ url: "//cdn.test" }] }],
    ["Swagger host", { host: "h.test" }],
  ])("%s: no note", (_name, extra) => {
    expect(openApi(extra).hostNote).toBeUndefined();
  });
});
