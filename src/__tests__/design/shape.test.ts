import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { emptySuite } from "@/lib/design/defaults";
import { readDesign, readRequest, readSuite } from "@/lib/design/shape";
import { digitsIn, suggestUnique } from "@/lib/design/sources";
import { listPlaces } from "@/lib/design/places";
import { isSuiteFile, readSuiteFile, writeSuiteFile } from "@/lib/design/suiteFile";
import example from "@/constants/example-suite.curlcraft.json?raw";
import type { TestDesign } from "@/types/design";

const full: TestDesign = {
  name: "Create",
  status: [201],
  tags: ["smoke"],
  off: true,
  sources: {
    "/a": { kind: "fixed" },
    "/b": { kind: "setting", name: "B", required: true },
    "/c": { kind: "secret", name: "C" },
    "/d": { kind: "unique", make: "text", prefix: "x-", length: 9 },
    "/e": { kind: "custom" },
  },
  pathValues: { id: "1" },
  secretNames: { "/c": "C" },
  secretRaw: ["/c"],
  cases: {
    fields: [
      {
        place: "/a",
        required: "spec",
        good: [{ value: { json: "10.00" } }, { value: { repeat: "a", count: 300 } }],
        bad: [
          { value: { absent: true } },
          { value: { secret: "X", before: "Bearer " }, label: "another", expected: [401] },
          { value: { file: "a.pdf" } },
        ],
        dismissed: ['{"json":"1"}'],
      },
    ],
    combine: "pairs",
    rules: [
      {
        id: "r",
        kind: "then",
        breakIt: true,
        when: { place: "/a", test: { op: "is", value: { json: "1" } } },
        then: { place: "/b", test: { op: "oneOf", values: [{ json: "2" }] } },
      },
    ],
    pinned: [
      {
        id: "p",
        name: "p",
        group: "bad",
        set: [{ place: "/a", value: { json: "null" } }],
        contains: "x",
      },
    ],
    deleted: ["good:[]"],
    access: { none: { expected: [401] }, other: { expected: [403], env: "OTHER" } },
    unknownIds: [{ place: "path id", value: "0", expected: [404] }],
  },
  checks: [
    { id: "1", kind: "there", path: "/a" },
    { id: "2", kind: "type", path: "/a", type: "text", optional: true },
    { id: "3", kind: "sent", path: "/a", place: "/a" },
    { id: "4", kind: "equals", path: "/a", value: "1" },
    { id: "5", kind: "oneOf", path: "/a", values: ["1"] },
    { id: "6", kind: "format", path: "/a", format: "uuid" },
    { id: "7", kind: "above", path: "/a", value: "1" },
    { id: "8", kind: "length", path: "/a", value: 1 },
    { id: "9", kind: "every", path: "", item: "/a", type: "number" },
    { id: "10", kind: "contains", text: "x" },
    { id: "11", kind: "header", name: "A", value: "b" },
    { id: "12", kind: "noErrors" },
    { id: "13", kind: "time", ms: 5 },
    { id: "14", kind: "schema", status: "200" },
    { id: "15", kind: "xmlEquals", path: "/a", value: "x" },
  ],
  answer: { fields: [{ path: "/a", type: "null" }], samples: 1 },
  spec: {
    operation: "POST /a",
    fields: [{ place: "/a", type: "string", enum: ['"x"'], maxLength: 3 }],
    statuses: ["201"],
    responses: { "201": { type: "object" } },
    variants: [{ name: "v", fields: [] }],
    variant: 0,
  },
  notes: [{ title: "t", text: "x" }],
  parked: { fields: [], checks: [], rules: [], pinned: [] },
};

describe("a design read from a file", () => {
  it("is itself when nothing is wrong with it", () => {
    expect(readDesign(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });

  it("the example suite loses nothing", () => {
    const read = readSuiteFile(example);
    if ("problem" in read) throw new Error(read.problem);
    const raw = JSON.parse(example) as {
      suite: { flows: unknown[] };
      requests: Array<{ request: { test_design?: unknown } }>;
    };
    expect(read.content.suite.flows).toEqual(raw.suite.flows);
    read.content.items.forEach((item, i) =>
      expect(item.parsed.test_design).toEqual(raw.requests[i]!.request.test_design)
    );
  });

  it("parts of the wrong shape are left out, and the rest stays", () => {
    const broken = {
      name: 5,
      status: ["200", 201],
      sources: {
        "/a": 1,
        "/b": { kind: "setting" },
        "/c": { kind: "what" },
        "/d": { kind: "fixed" },
      },
      cases: {
        fields: [
          null,
          { place: 1 },
          { place: "/a", good: [{ value: { json: "{" } }, {}, { value: { json: "1" } }] },
        ],
        combine: "some",
        rules: [
          {},
          { id: "r", kind: "then", when: 1, then: 2 },
          {
            id: "r",
            kind: "then",
            when: { place: "/a", test: { op: "like", value: { json: "1" } } },
            then: { place: "/a", test: { op: "is", value: { json: "1" } } },
          },
        ],
        pinned: [{ id: "p", name: "p", group: "good", set: [{ place: "/a" }] }],
      },
      checks: [
        { id: "1", kind: "constructor" },
        { id: "2", kind: "equals", path: "/a", value: "{" },
        { kind: "empty" },
        { id: "4", kind: "empty" },
        "x",
      ],
      answer: { fields: 1 },
      spec: { fields: 1 },
      notes: [{ title: "t" }],
      parked: { fields: 3 },
      extra: 1,
    };
    expect(readDesign(broken)).toEqual({
      status: [201],
      sources: { "/d": { kind: "fixed" } },
      cases: {
        fields: [{ place: "/a", good: [{ value: { json: "1" } }], bad: [] }],
        combine: "each",
        rules: [],
        pinned: [],
        deleted: [],
      },
      checks: [{ id: "4", kind: "empty" }],
      spec: { operation: "", fields: [], statuses: [] },
      notes: [],
      parked: { fields: [], checks: [], rules: [], pinned: [] },
    });
    expect(readDesign("x")).toBeUndefined();
  });

  it("the suite and the request too", () => {
    expect(
      readSuite({
        flows: [
          { id: "f", name: "f", steps: [{ id: "1", item: "a", kind: "wait" }], links: [{}] },
          { id: "g", name: "g", steps: [1] },
          {
            id: "h",
            name: "h",
            steps: [],
            links: [
              { id: "l", name: "l", from: "1", uses: [], source: { kind: "header", name: "X" } },
              { id: "m", name: "m", from: "1", uses: [], source: { kind: "header" } },
              { id: "n", name: "n", from: "1", uses: [], source: { kind: "cookies" } },
              {
                id: "o",
                name: "o",
                from: "1",
                uses: [],
                source: { kind: "body", path: "/a", item: 1 },
              },
            ],
          },
        ],
        environments: [{ name: "qa", values: { A: "1", B: 2 } }, { values: {} }],
        hosts: { "https://a.io": { name: "A" }, "https://b.io": 1 },
        framework: { client: "x", setsBaseUrl: "yes", addsCredentials: true },
      })
    ).toEqual({
      flows: [
        { id: "f", name: "f", steps: [{ id: "1", item: "a", kind: "step" }], links: [] },
        {
          id: "h",
          name: "h",
          steps: [],
          links: [
            { id: "l", name: "l", from: "1", uses: [], source: { kind: "header", name: "X" } },
            { id: "o", name: "o", from: "1", uses: [], source: { kind: "body", path: "/a" } },
          ],
        },
      ],
      environments: [{ name: "qa", values: { A: "1" } }],
      hosts: { "https://a.io": { name: "A" } },
      framework: { client: "x", addsCredentials: true },
    });
    expect(
      readRequest({
        method: "GET",
        endpoint: 5,
        headers: { A: 1, B: {} },
        cookies: "x",
        path_parameters: "id",
        data: 7,
        auth_config: { user: "u" },
        other: true,
        query_params: null,
      })
    ).toEqual({ method: "GET", headers: { A: "1" }, auth_config: { user: "u" }, other: true });
  });

  it("a file whose parts are all wrong still opens", () => {
    const parsed = parseCurl("curl https://a.io/x");
    const file = JSON.parse(
      writeSuiteFile([{ id: "a", name: "a", originalCurl: "", parsed }], emptySuite("s"), null)
    ) as Record<string, unknown> & { requests: Array<{ request: Record<string, unknown> }> };
    file.suite = { flows: 1, environments: [1], hosts: [], framework: 3, badValueStatus: "x" };
    file.requests[0]!.request.headers = "x";
    file.requests[0]!.request.test_design = { cases: [], checks: {}, sources: 1 };
    const read = readSuiteFile(JSON.stringify(file));
    if ("problem" in read) throw new Error(read.problem);
    expect(read.content.suite).toEqual(emptySuite("s"));
    expect(listPlaces(read.content.items[0]!.parsed)).toEqual([]);
    expect(isSuiteFile(JSON.stringify(file))).toBe(true);
  });

  it("a file of a newer version says so in the suite, and a saved copy doesn't", () => {
    const parsed = parseCurl("curl https://a.io/x");
    const text = writeSuiteFile(
      [{ id: "a", name: "a", originalCurl: "", parsed }],
      { ...emptySuite("s"), newer: true },
      null
    );
    expect(text).not.toContain("newer");
    const read = readSuiteFile(text.replace('"curlcraft": 1', '"curlcraft": 2'));
    expect("content" in read && read.content.suite.newer).toBe(true);
  });
});

describe("a new number each run", () => {
  it("is made of digits, whatever the field is called", () => {
    const info = (json: string, name: string) =>
      listPlaces(
        parseCurl(`curl https://a.io -H 'Content-Type: application/json' -d '{"${name}":${json}}'`)
      ).find((p) => p.place === `/${name}`)!;
    expect(suggestUnique(info("123456789", "requestId"))).toEqual({
      kind: "unique",
      make: "digits",
      length: 9,
    });
    expect(suggestUnique(info("5", "amount"))).toBeNull();
    expect(suggestUnique(info('"x"', "requestId"))).toEqual({ kind: "unique", make: "uuid" });
    expect([digitsIn("7"), digitsIn("-1234567.5"), digitsIn("1".repeat(40))]).toEqual([6, 8, 15]);
  });
});
