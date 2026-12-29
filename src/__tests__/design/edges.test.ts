/** Corners of the engines behind cases, checks, sources and the workspace. */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import {
  answerLines,
  mergeSample,
  proposeChecks,
  readAnswer,
  schemaStatus,
  shapeOf,
  type Answer,
} from "@/lib/design/answer";
import { emptySuite } from "@/lib/design/defaults";
import { listPlaces } from "@/lib/design/places";
import {
  fixPathPart,
  pathParts,
  suggestPathName,
  suggestUnique,
  syncPath,
  uniqueExample,
  valueSource,
} from "@/lib/design/sources";
import { ruleValues, suggestValues } from "@/lib/design/suggest";
import { useWorkspace } from "@/lib/hooks/useWorkspace";
import type { Check, FieldRule, Source, SpecRules } from "@/types/design";

const answer = (text: string): Answer => {
  const read = readAnswer(text);
  if ("problem" in read) throw new Error(read.problem);
  return read.answer;
};
const texts = (list: Array<{ value: unknown }>) => list.map((v) => JSON.stringify(v.value));

describe("proposals", () => {
  const GQL = parseCurl(
    `curl https://a.io/graphql -H 'Content-Type: application/json' -d '{"query":"{ a }"}'`
  );

  it("GraphQL answers have no errors; a documented shape is checked; a page isn't an answer", () => {
    const spec = {
      operation: "POST /graphql",
      fields: [],
      statuses: ["200"],
      responses: {
        "2XX": {
          type: "object",
          required: ["data"],
          properties: { data: { $ref: "#/definitions/D" } },
          definitions: { D: { required: ["a"], allOf: [{ required: ["b"] }] } },
        },
      },
    } as unknown as SpecRules;
    const out = proposeChecks(answer('{"data":{"a":1,"b":null,"c":"x"}}'), {
      parsed: GQL,
      spec,
      status: 200,
    });
    const kinds = out.map((p) => p.check.kind);
    expect(kinds).toContain("noErrors");
    expect(out).toContainEqual(
      expect.objectContaining({ check: { kind: "schema", status: "2XX" }, ticked: true })
    );
    const typeOf = (path: string) =>
      out.find((p) => p.check.kind === "type" && p.path === path)?.check;
    expect(typeOf("/data/a")).not.toHaveProperty("optional");
    const html = proposeChecks(answer("<!doctype html><p>hello</p>"), { parsed: GQL, status: 200 });
    expect(html.every((p) => p.check.kind !== "xmlThere")).toBe(true);
    expect(proposeChecks(answer("OK done"), { parsed: GQL }).length).toBeGreaterThan(0);
  });

  it("finds the documented shape of a status", () => {
    expect(schemaStatus({ "200": {}, "4XX": {}, default: {} }, "200")).toBe("200");
    expect(schemaStatus({ "4XX": {} }, "404")).toBe("4XX");
    expect(schemaStatus({ default: {} }, "500")).toBe("default");
    expect(schemaStatus({ default: {} }, "200")).toBeUndefined();
    expect(schemaStatus({ "201": {} }, "")).toBe("201");
  });

  it("a second answer: another value makes one of two, a third one of three", () => {
    const first = answer('{"s":"A","n":1,"x":2,"tok":"abc"}');
    const checks: Check[] = [
      { id: "1", kind: "equals", path: "/s", value: '"A"' },
      { id: "2", kind: "equals", path: "/n", value: "1.0" },
      { id: "3", kind: "there", path: "/x" },
      { id: "4", kind: "type", path: "/x", type: "number" },
      { id: "5", kind: "absent", path: "/error" },
      { id: "6", kind: "contains", text: "A" },
      { id: "7", kind: "type", path: "/new", type: "text" },
    ];
    const twice = mergeSample(checks, answer('{"s":"B","n":1,"new":"q"}'), shapeOf(first));
    expect(twice).toEqual([
      { id: "1", kind: "oneOf", path: "/s", values: ['"A"', '"B"'] },
      { id: "2", kind: "equals", path: "/n", value: "1.0" },
      { id: "4", kind: "type", path: "/x", type: "number", optional: true },
      { id: "5", kind: "absent", path: "/error" },
      { id: "6", kind: "contains", text: "A" },
      { id: "7", kind: "type", path: "/new", type: "text" },
    ]);
    const three = mergeSample(twice, answer('{"s":"C","n":1}'), shapeOf(first));
    expect(three[0]).toMatchObject({ values: ['"A"', '"B"', '"C"'] });
  });

  it("stays quick and short on a very large answer", () => {
    const big = answer(
      JSON.stringify(Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`f${i}`, i])))
    );
    expect(answerLines(big).length).toBeLessThan(5000);
  });
});

describe("values a rule makes", () => {
  const of = (rule: Partial<FieldRule>, info?: Parameters<typeof ruleValues>[1]) =>
    ruleValues({ place: "/v", ...rule } as FieldRule, info);
  it("numbers: limits, steps, listed values", () => {
    expect(texts(of({ type: "number", min: "0.50", max: "9.99", multipleOf: "0.01" }).bad)).toEqual(
      expect.arrayContaining(['{"json":"0.49"}', '{"json":"10.00"}'])
    );
    expect(texts(of({ type: "integer", enum: ["1", "2"] }).bad)).toContain('{"json":"-999"}');
    expect(
      of({ type: "integer", max: "9", exclusiveMax: true }).good.map((g) => g.value)
    ).toContainEqual({ json: "8" });
  });
  it("texts: lengths, long ones by their count, patterns, formats", () => {
    const long = of({ type: "string", minLength: 1, maxLength: 5000 });
    expect(texts(long.good).join()).toContain('"count":5000');
    expect(texts(long.bad).join()).toContain('"count":5001');
    expect(long.bad.map((b) => b.label)).toContain("empty");
    const info = listPlaces(
      parseCurl(`curl https://a.io -H 'Content-Type: application/json' -d '{"v":"AB12"}'`)
    ).find((p) => p.place === "/v")!;
    expect(
      of({ type: "string", pattern: "^[A-Z]{2}\\d{2}$" }, info).bad.map((b) => b.label)
    ).toContain("wrong shape");
    expect(() => of({ type: "string", pattern: "([" }, info)).not.toThrow();
    for (const format of ["email", "date", "date-time", "uuid"])
      expect(of({ type: "string", format }).bad.length).toBeGreaterThanOrEqual(
        format === "ipv4" ? 0 : 1
      );
  });
  it("lists, booleans and null", () => {
    const list = listPlaces(
      parseCurl(`curl https://a.io -H 'Content-Type: application/json' -d '{"v":[1,2]}'`)
    ).find((p) => p.place === "/v")!;
    const { good, bad } = of({ type: "array", minItems: 2, maxItems: 3 }, list);
    expect(texts(good).length + texts(bad).length).toBeGreaterThan(1);
    expect(texts(bad).join()).toContain("[1,1,1,1]");
    expect(of({ type: "boolean" }).bad.length).toBeGreaterThan(0);
  });
  it("outside a JSON body every value is text", () => {
    const place = listPlaces(parseCurl("curl 'https://a.io/x?n=5&t=abc'"));
    expect(
      texts(
        ruleValues(
          { place: "query n", type: "integer", max: "9" },
          place.find((p) => p.place === "query n")
        ).bad
      )
    ).toContain('{"json":"\\"10\\""}');
    expect(suggestValues(place.find((p) => p.place === "query n")!).length).toBeGreaterThan(0);
    expect(
      suggestValues(
        place.find((p) => p.place === "query t")!,
        { place: "query t", type: "string", maxLength: 5 }
      ).length
    ).toBeGreaterThan(0);
  });
});

describe("sources and addresses", () => {
  it("shows an example of each new value", () => {
    const of = (make: string, more = {}) =>
      uniqueExample({ kind: "unique", make, ...more } as Extract<Source, { kind: "unique" }>);
    expect(of("uuid")).toMatch(/^[0-9a-f-]{36}$/);
    expect(of("text", { prefix: "a-", length: 4 })).toHaveLength(4);
    expect(of("text", { prefix: "order-", length: 30 })).toMatch(/^order-/);
    expect(of("digits", { length: 4 })).toMatch(/^\d{4}$/);
    expect(of("email", { length: 20 }).length).toBeLessThanOrEqual(20);
    expect(of("seconds")).toMatch(/^\d{10}$/);
    expect(of("epoch")).toMatch(/^\d{13}$/);
    for (const make of ["date", "days"]) expect(of(make)).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(of("now")).toMatch(/T/);
  });

  it("suggests a new value from the name of a field", () => {
    const place = (name: string, value: unknown) =>
      listPlaces(
        parseCurl(
          `curl https://a.io -H 'Content-Type: application/json' -d '${JSON.stringify({ [name]: value })}'`
        )
      ).find((p) => p.place === `/${name}`)!;
    expect(suggestUnique(place("reference", "INV-77"))).toMatchObject({
      make: "text",
      prefix: "INV-",
    });
    expect(suggestUnique(place("userName", "7788"))).toMatchObject({ make: "digits" });
    expect(suggestUnique(place("on", true))).toBeNull();
    expect(suggestUnique(place("colour", "red"))).toBeNull();
  });

  it("names parts apart, and leaves an address alone that has nothing to change", () => {
    const parsed = parseCurl("curl https://a.io/categories/5/categories/6/7");
    const parts = pathParts(parsed);
    expect(suggestPathName(parts, parts[1]!)).toBe("categoryId");
    expect(suggestPathName(parts, parts[4]!)).toBe("id");
    expect(fixPathPart(parsed, 2)).toBe(parsed);
    expect(syncPath(parsed, parsed)).toBe(parsed);
    expect(valueSource(parsed, "nope" as never)).toBeFalsy();
  });
});

describe("the workspace's document", () => {
  const start = () =>
    renderHook(() =>
      useWorkspace({
        items: [
          { id: "a", originalCurl: "", parsed: parseCurl("curl https://a.io/1") },
          {
            id: "b",
            originalCurl: "",
            parsed: parseCurl(
              `curl https://a.io/2 -H 'Content-Type: application/json' -d '{"x":{"y":1}}'`
            ),
          },
        ],
        suite: {
          ...emptySuite("s"),
          flows: [
            {
              id: "f",
              name: "f",
              steps: [
                { id: "1", item: "a", kind: "step" },
                { id: "2", item: "b", kind: "step" },
              ],
              links: [
                {
                  id: "l",
                  name: "v",
                  from: "1",
                  source: { kind: "body", path: "/v" },
                  uses: [{ step: "2", place: "/x/y" }],
                },
              ],
            },
          ],
        },
        selectedId: "b",
      })
    );

  it("a change that changes nothing makes no step of undo", () => {
    const { result } = start();
    act(() => result.current.move("a", 0));
    act(() => result.current.move("nobody", 1));
    act(() => result.current.setSuite((s) => s));
    act(() => result.current.updateRequests((p) => p));
    act(() => result.current.duplicate("nobody"));
    act(() => result.current.setRequest("nobody", parseCurl("curl https://a.io")));
    act(() => result.current.add([]));
    act(() => result.current.select("nobody"));
    act(() => result.current.undo());
    act(() => result.current.redo());
    expect(result.current.canUndo).toBe(false);
    expect(result.current.selectedId).toBe("b");
  });

  it("links follow a renamed field, and undo shows the request it happened in", () => {
    const { result } = start();
    const b = result.current.items[1]!;
    act(() => result.current.setRequest("b", { ...b.parsed, data: { z: { y: 1 } } as never }));
    expect(result.current.suite.flows[0]!.links[0]!.uses[0]!.place).toBe("/z/y");
    act(() => result.current.select("a"));
    act(() => result.current.undo());
    expect(result.current.selectedId).toBe("b");
    expect(result.current.suite.flows[0]!.links[0]!.uses[0]!.place).toBe("/x/y");
    act(() => result.current.redo());
    expect(result.current.suite.flows[0]!.links[0]!.uses[0]!.place).toBe("/z/y");
  });

  it("added requests with a taken id get their own, and flows come along", () => {
    const { result } = start();
    const flow = { ...result.current.suite.flows[0]!, id: "g" };
    act(() =>
      result.current.add(
        [{ id: "a", originalCurl: "", parsed: parseCurl("curl https://a.io/9") }],
        [flow]
      )
    );
    expect(new Set(result.current.items.map((i) => i.id)).size).toBe(3);
    expect(result.current.suite.flows).toHaveLength(2);
    act(() => result.current.rename("a", "  "));
    act(() => result.current.open({ items: [], suite: emptySuite() }));
    expect(result.current.selectedId).toBeNull();
    act(() => result.current.undo());
    expect(result.current.items).toHaveLength(3);
  });
});
