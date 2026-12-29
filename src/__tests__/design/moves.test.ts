import { describe, expect, it } from "vitest";
import { followEdit, parkMissing, renamePlace, touches } from "@/lib/design/moves";
import { EMPTY_TABLE } from "@/lib/design/cases";
import { parseCurl } from "@/lib/curl/parser";
import type { TestDesign } from "@/types/design";

const one = { json: '"1"' };
const three = { json: '"3"' };
const design = (): TestDesign => ({
  sources: { "/a": { kind: "setting", name: "A" } },
  cases: {
    ...EMPTY_TABLE,
    fields: [
      {
        place: "/a",
        required: "user",
        good: [{ value: { json: '"5"' } }],
        bad: [{ value: { json: '"2"' }, label: "two" }],
      },
      { place: "/b", good: [{ value: { json: '"4"' } }], bad: [] },
    ],
    rules: [
      {
        id: "r1",
        kind: "then",
        when: { place: "/a", test: { op: "is", value: one } },
        then: { place: "/b", test: { op: "is", value: three } },
      },
    ],
    pinned: [{ id: "p1", name: "by hand", group: "good", set: [{ place: "/a", value: one }] }],
    unknownIds: [{ place: "/a", value: "404", expected: [404] }],
  },
  checks: [
    { id: "c1", kind: "sent", path: "/echo", place: "/a" },
    { id: "c2", kind: "there", path: "/id" },
  ],
});

describe("a design follows its request", () => {
  it("a renamed field takes everything about it along", () => {
    const next = renamePlace(design(), "/a", "/z");
    expect(JSON.stringify(next)).not.toContain('"/a"');
    expect(touches(next, "/z")).toEqual({ cases: 4, checks: 1 });
    expect(touches(undefined, "/z")).toEqual({ cases: 0, checks: 0 });
  });

  it("a removed field is put aside with its rows, rules and checks, and comes back with them", () => {
    const parked = parkMissing(design(), new Set(["/a"]), new Set(["/b"]));
    expect(parked.cases!.fields.map((f) => f.place)).toEqual(["/b"]);
    expect(parked.cases!.rules).toEqual([]);
    expect(parked.cases!.pinned).toEqual([]);
    expect(parked.checks!.map((c) => c.id)).toEqual(["c2"]);
    expect(parked.parked!.fields).toHaveLength(1);

    const back = parkMissing(parked, new Set(), new Set(["/a", "/b"]));
    expect(back.parked).toBeUndefined();
    expect(back.cases!.fields.map((f) => f.place).sort()).toEqual(["/a", "/b"]);
    expect(back.cases!.rules).toHaveLength(1);
    expect(back.cases!.pinned).toHaveLength(1);
    expect(back.checks!.map((c) => c.id).sort()).toEqual(["c1", "c2"]);
  });

  it("nothing to put aside leaves the design as it was", () => {
    const own = design();
    expect(parkMissing(own, new Set(["/other"]), new Set(["/a", "/b"]))).toBe(own);
  });

  it("an edit in the editor: rename, remove, and an edit that changes no field", () => {
    const send = (body: string) =>
      parseCurl(`curl https://x.example.com/ -H "Content-Type: application/json" -d '${body}'`);
    const before = { ...send('{"a":"1","b":"3"}'), test_design: design() };
    const renamed = followEdit(before, { ...send('{"z":"1","b":"3"}'), test_design: design() });
    expect(renamed.test_design!.cases!.fields.map((f) => f.place)).toEqual(["/z", "/b"]);
    const removed = followEdit(before, { ...send('{"b":"3"}'), test_design: design() });
    expect(removed.test_design!.parked!.fields).toHaveLength(1);
    const same = { ...send('{"a":"5","b":"3"}'), test_design: design() };
    expect(followEdit(before, same)).toBe(same);
    const plain = send("{}");
    expect(followEdit(before, plain)).toBe(plain);
  });
});
