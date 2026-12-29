import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import {
  applyComparison,
  compareRequest,
  compareSuites,
  describeField,
  withOwnNames,
  type Incoming,
} from "@/lib/design/compare";
import { emptySuite } from "@/lib/design/defaults";
import { dropPlace, putPlace } from "@/lib/design/editRequest";
import { withImportedDesign } from "@/lib/design/importDesign";
import { namePathPart } from "@/lib/design/sources";
import { convertImport } from "@/lib/parsers/importRequests";
import type { BatchItem } from "@/types/batch";
import type { Flow } from "@/types/design";
import type { OpenApiSpec } from "@/types/import";
import type { ParsedCurl } from "@/types/curl";

const JSON_TYPE = `-H 'Content-Type: application/json'`;
const item = (id: string, parsed: ParsedCurl, name = id): BatchItem => ({
  id,
  name,
  originalCurl: "",
  parsed,
  baseline: parsed,
});
const coming = (curl: string, name = "x"): Incoming => ({
  name,
  parsed: parseCurl(curl),
  originalCurl: curl,
});
/** Everything that is offered, taken over, renames included. */
function takeAll(items: BatchItem[], incoming: Incoming[], flows: Flow[] = []) {
  const comparison = compareSuites(items, incoming);
  const update = new Map(
    comparison.changes.flatMap((c) =>
      c.kind === "changed" || c.kind === "values"
        ? [
            [
              c.item,
              new Set(c.fields.flatMap((f) => (f.kind === "gone" && f.renamedTo ? [f.place] : []))),
            ] as const,
          ]
        : []
    )
  );
  const remove = new Set(comparison.changes.flatMap((c) => (c.kind === "gone" ? [c.item] : [])));
  const suite = { ...emptySuite("s"), flows };
  return {
    comparison,
    ...applyComparison(items, suite, comparison, { update, add: new Set(), remove }),
  };
}

const spec = (schema: object, more: object = {}, path = "/v1/accounts/{id}"): Incoming[] =>
  convertImport(
    "openapi",
    {
      openapi: "3.0.0",
      info: { title: "a", version: "1" },
      servers: [{ url: "https://prod.a.io" }],
      paths: {
        [path]: {
          put: {
            summary: "Update",
            parameters: [
              { name: "id", in: "path", required: true, schema: { type: "string" } },
              { name: "X-Channel", in: "header", required: true, schema: { type: "string" } },
              { name: "X-Debug", in: "header", schema: { type: "string" } },
            ],
            requestBody: { content: { "application/json": { schema } } },
            ...more,
          },
        },
      },
    } as unknown as OpenApiSpec,
    null
  ).requests.map((r) => ({
    name: r.name,
    originalCurl: r.curlCommand,
    parsed: withImportedDesign(parseCurl(r.curlCommand), r.design),
  }));

describe("comparing with a spec", () => {
  const own = namePathPart(
    parseCurl(
      `curl -X PUT 'https://qa.a.io/v1/accounts/acc-77812?trace=1' -u bob:made-up -H 'X-Tenant: t1' ${JSON_TYPE} -d '{"name": "Asha", "amount": 10.00, "old": true}'`
    ),
    3,
    "accountId"
  );
  const schema = {
    type: "object",
    required: ["name", "currency"],
    properties: {
      name: { type: "string" },
      amount: { type: "number" },
      currency: { type: "string", enum: ["INR"] },
      note: { type: "string" },
    },
  };

  it("adds what is required, removes what is gone and leaves the rest of the request alone", () => {
    const { comparison, items } = takeAll([item("a", own)], spec(schema));
    expect(comparison.different).toBe(false);
    const change = comparison.changes[0]!;
    if (change.kind !== "changed") throw new Error(change.kind);
    expect(change.path).toBeUndefined();
    const lines = change.fields.map(describeField);
    expect(lines.join("\n")).not.toMatch(/sample value|X-Tenant|X-Debug/);
    expect(lines).toContain("old is gone");
    expect(lines).toContain("currency is new and required");
    const { parsed } = items[0]!;
    expect(parsed.base_url).toBe("https://qa.a.io");
    expect(parsed.path_template).toBe("/v1/accounts/{accountId}");
    expect(parsed.endpoint).toBe("/v1/accounts/acc-77812");
    expect(parsed.test_design?.pathValues).toEqual({ accountId: "acc-77812" });
    expect(parsed.auth_config).toEqual(own.auth_config);
    expect(parsed.headers).toMatchObject({ "X-Tenant": "t1", "X-Channel": expect.any(String) });
    expect(parsed.headers).not.toHaveProperty("X-Debug");
    expect(parsed.data).toBe('{"name": "Asha", "amount": 10.00, "currency": "INR"}');
    expect(parsed.test_design?.spec?.operation).toMatch(/PUT/);
    expect(parsed.test_design?.cases?.fields).toContainEqual(
      expect.objectContaining({ place: "/currency", required: "spec" })
    );
  });

  it("a request that fits already is the same", () => {
    const fits = parseCurl(
      `curl -X PUT 'https://qa.a.io/v1/accounts/1' -H 'X-Channel: web' -H 'X-Tenant: t' ${JSON_TYPE} -d '{"name":"A","amount":1,"currency":"INR","note":"n"}'`
    );
    expect(compareRequest(item("a", fits), spec(schema)[0]!.parsed).kind).toBe("same");
  });
});

describe("variable parts of an address", () => {
  const own = namePathPart(parseCurl("curl https://a.io/v1/users/123/orders/9"), 3, "userId");
  const flow = (use: string): Flow => ({
    id: "f",
    name: "f",
    steps: [
      { id: "s1", item: "login", kind: "step" },
      { id: "s2", item: "a", kind: "step" },
    ],
    links: [
      {
        id: "l",
        name: "userId",
        from: "s1",
        source: { kind: "body", path: "/id" },
        uses: [{ step: "s2", place: use }],
      },
    ],
  });
  const login = item("login", parseCurl("curl -X POST https://a.io/v1/login"));

  it("keep their names, cases and links under another name, value or version", () => {
    for (const next of [
      "curl https://a.io/v1/users/456/orders/9",
      "curl 'https://a.io/v1/users/{id}/orders/{orderId}'",
      "curl https://a.io/v2/users/456/orders/9",
    ]) {
      const { items, suite, comparison } = takeAll(
        [login, item("a", own)],
        [coming(next, "a"), coming("curl -X POST https://a.io/v1/login", "login")],
        [flow("path userId")]
      );
      expect(comparison.changes.map((c) => c.kind)).not.toContain("gone");
      const { parsed } = items[1]!;
      expect(parsed.path_parameters, next).toEqual(["userId"]);
      expect(parsed.path_template).toMatch(/^\/v[12]\/users\/\{userId\}\/orders\/9$/);
      expect(parsed.test_design?.pathValues?.userId).toMatch(/^\d+$/);
      expect(suite.flows[0]!.links[0]!.uses[0]!.place).toBe("path userId");
    }
  });

  it("a longer address keeps the part that has the same word before it", () => {
    const next = withOwnNames(parseCurl("curl https://a.io/v1/teams/5/users/77/orders/9"), own);
    expect(next.path_template).toBe("/v1/teams/5/users/{userId}/orders/9");
    expect(next.test_design?.pathValues).toEqual({ userId: "77" });
    const { comparison, items } = takeAll(
      [item("a", own, "a")],
      [coming("curl https://a.io/v1/teams/5/users/77/orders/9", "a")]
    );
    expect(comparison.changes[0]).toMatchObject({
      kind: "changed",
      path: "GET /v1/teams/5/users/{userId}/orders/9",
    });
    expect(items[0]!.parsed.endpoint).toBe("/v1/teams/5/users/123/orders/9");
  });
});

describe("other sources", () => {
  const body = (json: string, more = "") =>
    `curl -X POST https://a.io/orders ${JSON_TYPE} ${more} -d '${json}'`;

  it("a request that is in the suite twice is compared twice, and neither is set aside", () => {
    const one = item("a", parseCurl(body('{"sku":"x"}')), "Order");
    const two = item("b", parseCurl(body('{"sku":"y"}')), "Order, other data");
    const { comparison } = takeAll([one, two], [coming(body('{"sku":"x","qty":1}'), "Order")]);
    expect(comparison.changes.map((c) => c.kind)).toEqual(["changed", "changed"]);
  });

  it("fields of a list's items change in every item", () => {
    const { items, comparison } = takeAll(
      [item("a", parseCurl(body('{"lines":[{"sku":"a","qty":1},{"sku":"b","qty":2}]}')))],
      [coming(body('{"lines":[{"code":"a","qty":1,"unit":"kg"}]}'))]
    );
    const change = comparison.changes[0]!;
    if (change.kind !== "changed") throw new Error(change.kind);
    expect(items[0]!.parsed.data).not.toContain("sku");
    expect(JSON.parse(String(items[0]!.parsed.data))).toEqual({
      lines: [
        { qty: 1, code: "a", unit: "kg" },
        { qty: 2, code: "b", unit: "kg" },
      ],
    });
  });

  it("another kind of body is taken over whole, and the sign-in stays", () => {
    const { items, comparison } = takeAll(
      [item("a", parseCurl(body('{"a":1}', "-H 'Authorization: Bearer made-up-1'")))],
      [
        coming(
          "curl -X POST https://b.io/orders -H 'Authorization: Bearer made-up-2' -F a=1 -F f=@x.pdf"
        ),
      ]
    );
    expect(comparison.changes[0]!.kind).toBe("changed");
    const { parsed } = items[0]!;
    expect(parsed.data).toBeFalsy();
    expect(parsed.form_files).toEqual({ f: "x.pdf" });
    expect(parsed.base_url).toBe("https://a.io");
    expect(parsed.headers?.Authorization).toBe("Bearer made-up-1");
    const list = compareRequest(item("a", parseCurl(body("{}"))), parseCurl(body("[]")));
    expect(list).toMatchObject({ kind: "changed", fields: [{ kind: "body" }] });
    expect(describeField({ kind: "body" })).toBe("The body is of another kind");
  });
});

describe("one value put in or taken out", () => {
  const json = parseCurl(
    `curl https://a.io ${JSON_TYPE} -d '{\n  "a": 10.00,\n  "b\\"c": {},\n  "z": [1, 2]\n}'`
  );
  it("in a JSON body, with the rest as it was typed", () => {
    expect(dropPlace(json, "/z").data).toBe('{\n  "a": 10.00,\n  "b\\"c": {}\n}');
    expect(dropPlace(json, '/b"c').data).toBe('{\n  "a": 10.00,\n  "z": [1, 2]\n}');
    expect(putPlace(json, '/b"c/x', "1").data).toContain('"b\\"c": {"x": 1}');
    expect(putPlace(json, "/n/w", "1").data).toBe(json.data);
    expect(putPlace(json, "/n", '"q"').data).toBe(
      '{\n  "a": 10.00,\n  "b\\"c": {},\n  "z": [1, 2],\n  "n": "q"\n}'
    );
    expect(putPlace(json, "/a", "2").data).toContain('"a": 2,');
    expect(dropPlace(json, "/no").data).toBe(json.data);
  });
  it("anywhere else", () => {
    const form = parseCurl("curl 'https://a.io?q=1&r=2' -H 'X-A: 1' -b 'c=1; d=2' -d 'a=1&b=2'");
    expect(dropPlace(form, "form a").data).toBe("b=2");
    expect(putPlace(form, "form c", '"x y"').data).toBe("a=1&b=2&c=x+y");
    expect(putPlace(form, "form a", '"3"').data).toBe("a=3&b=2");
    expect(dropPlace(form, "query q").query_params).toEqual({ r: "2" });
    expect(dropPlace(form, "header X-A").headers).not.toHaveProperty("X-A");
    expect(dropPlace(form, "cookie c").cookies).toEqual({ d: "2" });
    expect(putPlace(form, "header X-B", '"1"').headers).toMatchObject({ "X-B": "1" });
    expect(dropPlace(form, "path x")).toBe(form);
    const parts = parseCurl("curl https://a.io -F a=1 -F f=@x.pdf");
    expect(dropPlace(parts, "part f").form_files).toEqual({});
    expect(putPlace(parts, "part b", '"2"').form_data).toEqual({ a: "1", b: "2" });
    expect(
      putPlace(parts, "part g", '"y.pdf"', parseCurl("curl https://a.io -F g=@y.pdf")).form_files
    ).toEqual({ f: "x.pdf", g: "y.pdf" });
    expect(putPlace(parts, "form z", '"1"')).toBe(parts);
  });
});

describe("places that are easy to miss", () => {
  const after = (own: string, next: string, sources = {}) => {
    const parsed = parseCurl(own);
    const mine = Object.keys(sources).length
      ? { ...parsed, test_design: { ...parsed.test_design, sources } }
      : parsed;
    return takeAll([item("a", mine)], [coming(next)]).items[0]!.parsed;
  };
  const at = "https://a.example.com/x";
  const json = (body: string) => `curl ${at} ${JSON_TYPE} -d '${body}'`;

  it("handles query and form names that come more than once", () => {
    expect(after(`curl '${at}?t=1&t=2&t=3'`, `curl '${at}?t=1'`).query_params).toEqual({ t: "1" });
    expect(after(`curl '${at}?t=1'`, `curl '${at}?t=1&t=2'`).query_params).toEqual({
      t: ["1", "2"],
    });
    expect(after(`curl ${at} -d 'a=1&a=2&b=3'`, `curl ${at} -d 'a=1&b=3'`).data).toBe("a=1&b=3");
    expect(after(`curl ${at} -d 'a=1'`, `curl ${at} -d 'a=1&a=2'`).data).toBe("a=1&a=2");
  });

  it("renames a field of a list with each item's own value", () => {
    const parsed = after(json('{"l":[{"sku":"A"},{"sku":"B"}]}'), json('{"l":[{"code":"Z"}]}'));
    expect(parsed.data).toBe('{"l":[{"code":"A"},{"code":"B"}]}');
  });

  it("puts a new field into an empty list or in place of null", () => {
    expect(after(json('{"l":[],"o":null}'), json('{"l":[{"a":1}],"o":{"b":2}}')).data).toBe(
      '{"l":[{"a":1}],"o":{"b":2}}'
    );
  });

  it("takes the new form of an XML body with the values it had", () => {
    const xml = (body: string) => `curl ${at} -H 'Content-Type: application/xml' -d '${body}'`;
    const parsed = after(xml("<a><b>mine</b></a>"), xml("<a><b>theirs</b><c>new</c></a>"));
    expect(parsed.data).toContain("<c>new</c>");
    expect(comparedKind(xml("<a><b>mine</b></a>"), xml("<a><b>mine</b></a>"))).toBe("same");
  });

  it("does not take a hidden number for a change of type", () => {
    const own = parseCurl(json('{"pin":"[REDACTED]"}'));
    const sources = { "/pin": { kind: "secret" as const, name: "PIN" } };
    const kept = { ...own, test_design: { ...own.test_design, sources } };
    expect(compareRequest(item("a", kept), parseCurl(json('{"pin":4321}')), false).kind).toBe(
      "same"
    );
  });

  const comparedKind = (own: string, next: string) =>
    compareRequest(item("a", parseCurl(own)), parseCurl(next), false).kind;
});

describe("a part of the address that is a secret in the new version", () => {
  it("is one here too, under the name it has here", () => {
    const own = namePathPart(parseCurl("curl https://a.example.com/t/t1/orders"), 2, "tid");
    const theirs = namePathPart(parseCurl("curl https://a.example.com/t/t2/orders"), 2, "tenant");
    const next = withOwnNames(
      {
        ...theirs,
        test_design: {
          ...theirs.test_design,
          sources: { "path tenant": { kind: "secret", name: "TENANT" } },
        },
      },
      own
    );
    expect(next.path_template).toBe("/t/{tid}/orders");
    expect(next.test_design?.sources).toEqual({ "path tid": { kind: "secret", name: "TENANT" } });
  });
});

describe("a new version with the same requests", () => {
  it("moves each address, and leaves the values of the suite alone", () => {
    const host = "https://a.example.com";
    const items = [
      item("a", parseCurl(`curl ${host}/v1/users`)),
      item("b", parseCurl(`curl '${host}/v1/orders/12?page=3'`)),
    ];
    const next = [coming(`curl ${host}/v2/users`), coming(`curl '${host}/v2/orders/12?page=1'`)];
    const { comparison, items: moved } = takeAll(items, next);
    expect(comparison.changes).toMatchObject([
      { kind: "changed", path: "GET /v2/users", fields: [] },
      { kind: "changed", path: "GET /v2/orders/12", fields: [] },
    ]);
    expect(moved.map((i) => i.parsed.endpoint)).toEqual(["/v2/users", "/v2/orders/12"]);
    expect(JSON.stringify(moved[1]!.parsed)).toContain('"page":"3"');
  });
});
