import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { EMPTY_TABLE } from "@/lib/design/cases";
import { withRows } from "@/lib/design/csv";
import { emptySuite } from "@/lib/design/defaults";
import { personalValues, replacePersonal } from "@/lib/design/personal";
import { listPlaces } from "@/lib/design/places";
import { readyList } from "@/lib/design/ready";
import { readSpec, ruleFor, specCases, withVariantRows } from "@/lib/design/spec";
import { notPlaced } from "@/lib/design/waiting";
import type { ParsedCurl } from "@/types/curl";
import type { SpecRules, TestDesign } from "@/types/design";
import type { OpenApiSpec } from "@/types/import";

const JSON_TYPE = `-H 'Content-Type: application/json'`;
const item = (id: string, parsed: ParsedCurl, design: TestDesign = {}) => ({
  id,
  name: id,
  originalCurl: "",
  parsed: { ...parsed, test_design: design },
});

describe("a spec with several kinds of body", () => {
  const card = {
    type: "object",
    required: ["type", "amount", "card"],
    properties: {
      type: { type: "string", enum: ["CARD"] },
      amount: { type: "number", minimum: 5 },
      card: {
        type: "object",
        required: ["token", "tries"],
        properties: {
          token: { type: "string" },
          tries: { type: "integer" },
          x: { type: "string" },
        },
      },
    },
  };
  const upi = {
    type: "object",
    title: "Upi",
    required: ["type", "amount", "vpa", "ok", "tags"],
    properties: {
      type: { type: "string", enum: ["UPI"] },
      amount: { type: "number" },
      vpa: { type: "string", example: "a@upi" },
      ok: { type: "boolean" },
      tags: { type: "array", items: { type: "string" } },
      note: { type: "string" },
    },
  };
  const spec = readSpec({
    openapi: "3.0.0",
    info: { title: "a", version: "1" },
    paths: {
      "/pay": {
        post: {
          requestBody: { content: { "application/json": { schema: { oneOf: [card, upi] } } } },
        },
      },
    },
  } as unknown as OpenApiSpec)[0]!.rules;
  const pay = (design: TestDesign): ParsedCurl => ({
    ...parseCurl(
      `curl https://a.io/pay ${JSON_TYPE} -d '{"type":"CARD","amount":7.50,"card":{"token":"t"}}'`
    ),
    test_design: design,
  });

  it("the other kinds become rows, with this request's own values where they fit", () => {
    const next = withVariantRows(pay({ spec }));
    const [row, ...rest] = next.test_design!.cases!.pinned;
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ name: "Upi", group: "good" });
    expect(row!.set).toEqual([
      {
        place: "",
        value: {
          json: '{"type": "UPI", "amount": 7.50, "vpa": "a@upi", "ok": true, "tags": []}',
        },
      },
    ]);
    expect(withVariantRows(next)).toBe(next);
  });

  it("the other way round too, and nothing without a spec", () => {
    const other: SpecRules = { ...spec, variant: 1 };
    const [row] = withVariantRows(pay({ spec: other })).test_design!.cases!.pinned;
    expect(row!.name).toBe("Variant 1");
    expect(row!.set[0]!.value).toEqual({
      json: '{"type": "CARD", "amount": 7.50, "card": {"token": "text", "tries": 1}}',
    });
    const plain = pay({});
    expect(withVariantRows(plain)).toBe(plain);
  });
});

describe("the ready list", () => {
  const field = (place: string) => ({ place, good: [], bad: [] });
  it("counts the suggested values that are in neither group", () => {
    const parsed = parseCurl(`curl https://a.io ${JSON_TYPE} -d '{"name":"x","n":1}'`);
    const design: TestDesign = {
      cases: {
        fields: [field("/name")],
        combine: "each",
        rules: [],
        pinned: [],
        deleted: [],
      },
    };
    const waiting = notPlaced({ ...parsed, test_design: design });
    expect(waiting).toBeGreaterThan(1);
    expect(notPlaced(parsed)).toBe(0);
    const lines = readyList([item("Create", parsed, design)], emptySuite("s"), null);
    expect(lines.map((l) => l.text)).toContain(
      `Create: ${waiting} suggested values are in neither group`
    );
  });

  it("says how many requests read a secret", () => {
    const curl = (path: string) =>
      parseCurl(`curl https://a.io/${path} -H 'Authorization: Bearer made-up-1'`);
    const items = [
      item("a", curl("a")),
      item("b", curl("b")),
      item("c", parseCurl("curl https://a.io")),
    ];
    const lines = readyList(items, emptySuite("s"), {
      needs: ["API_TOKEN", "OTHER"],
      warnings: [],
      left: [],
    }).map((l) => l.text);
    expect(lines).toContain("API_TOKEN, a secret in 2 requests");
    expect(lines).toContain("OTHER, a secret");
    const alone = readyList([items[0]!], emptySuite("s"), {
      needs: ["API_TOKEN"],
      warnings: [],
      left: [],
    });
    expect(alone.map((l) => l.text)).toContain("API_TOKEN, a secret");
  });
});

describe("rows of a file", () => {
  it("with the same name stay two rows, and a row deleted before comes back", () => {
    const places = listPlaces(parseCurl(`curl https://a.io ${JSON_TYPE} -d '{"n":1}'`));
    const data = {
      header: ["name", "n"],
      rows: [
        ["same", "2"],
        ["same", "3"],
      ],
      json: false,
    };
    const uses = [{ kind: "name" as const }, { kind: "field" as const, place: "/n" }];
    const once = withRows(EMPTY_TABLE, data, uses, places, [200]);
    expect(once.pinned.map((r) => r.set[0]!.value)).toEqual([{ json: "2" }, { json: "3" }]);
    const without = { ...once, pinned: [], deleted: once.pinned.map((r) => r.id) };
    expect(withRows(without, data, uses, places, [200])).toEqual(once);
  });
});

describe("personal values", () => {
  it("are found and swapped in the address and in the checks too", () => {
    const mail = "asha.raman@gmail.com";
    const parsed: ParsedCurl = {
      ...parseCurl(`curl https://a.io/users/${mail}/notes`),
      test_design: {
        checks: [
          { id: "1", kind: "equals", path: "/owner", value: JSON.stringify(mail) },
          { id: "2", kind: "oneOf", path: "/by", values: ['"x"', JSON.stringify(mail)] },
        ],
      },
    };
    const [found, ...rest] = personalValues([item("a", parsed)]);
    expect(rest).toEqual([]);
    const text = JSON.stringify(replacePersonal(parsed, found!.value, found!.madeUp));
    expect(text).not.toContain("asha");
    expect(text).toContain(`/users/${found!.madeUp}/notes`);
  });
});

it("a spec's header is the request's own in any case", () => {
  const rules = readSpec({
    openapi: "3.0.0",
    info: { title: "a", version: "1" },
    paths: {
      "/x": {
        get: {
          parameters: [
            { in: "header", name: "x-stage", required: true, schema: { enum: ["qa", "live"] } },
          ],
        },
      },
    },
  } as unknown as OpenApiSpec)[0]!.rules;
  const parsed = {
    ...parseCurl("curl https://a.io/x -H 'X-Stage: qa'"),
    test_design: { spec: rules },
  };
  expect(ruleFor(rules, "header X-Stage")?.required).toBe(true);
  expect(specCases(parsed).fields.map((f) => f.place)).toEqual(["header X-Stage"]);
});
