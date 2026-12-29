import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { EMPTY_TABLE, expandCases } from "@/lib/design/cases";
import { cellValue, matchColumns, readTable, withRows } from "@/lib/design/csv";
import {
  addRow,
  addValue,
  deleteRows,
  dismissValue,
  editField,
  editRow,
  fieldOf,
  isVaried,
  readTyped,
  removeValue,
  requireFields,
  restoreRows,
  setCell,
  tableOf,
  typedAs,
  varyField,
} from "@/lib/design/editCases";
import { listPlaces } from "@/lib/design/places";
import type { ParsedCurl } from "@/types/curl";

const REQUEST = parseCurl(
  `curl 'https://a.io/x?limit=5' -H 'Content-Type: application/json' -d '{"country":"IN","amount":10,"on":true,"contact":{"email":"a@b.co"},"password":"pw-1"}'`
);
const places = listPlaces(REQUEST);
const at = (place: string) => places.find((p) => p.place === place);
const rowsOf = (parsed: ParsedCurl) =>
  expandCases(tableOf(parsed), {
    places: listPlaces(parsed),
    status: [200],
    badValueStatus: [400],
  } as never);

describe("a file of rows", () => {
  it("reads commas, semicolons, tabs, quotes and Windows line ends", () => {
    expect(readTable('name,country\r\n"a, b","say ""hi"""\r\n')).toEqual({
      columns: ["name", "country"],
      json: false,
      rows: [["a, b", 'say "hi"']],
    });
    expect(readTable("a;b\n1;2")).toMatchObject({ rows: [["1", "2"]] });
    expect(readTable("a\tb\n1\t2")).toMatchObject({ rows: [["1", "2"]] });
    expect(readTable("\uFEFFa,b\n1,2")).toMatchObject({ columns: ["a", "b"] });
  });

  it("reads a JSON list with every digit", () => {
    expect(readTable('[{"a":10.10,"b":"x"},{"b":null}]')).toEqual({
      columns: ["a", "b"],
      json: true,
      rows: [
        ["10.10", '"x"'],
        [null, "null"],
      ],
    });
  });

  it("says what is wrong with a file it can't use", () => {
    for (const text of ["", "a,b", "[1,2]", "[oops"])
      expect(readTable(text)).toHaveProperty("problem");
  });

  it("matches columns by name or path, a row's name and its status", () => {
    expect(
      matchColumns(["Case", "Country", "contact.email", "status", "whatever", "limit"], places)
    ).toEqual([
      { kind: "name" },
      { kind: "field", place: "/country" },
      { kind: "field", place: "/contact/email" },
      { kind: "status" },
      { kind: "none" },
      { kind: "field", place: "query limit" },
    ]);
    expect(matchColumns(["cc"], places, new Map([["cc", "/country"]]))).toEqual([
      { kind: "field", place: "/country" },
    ]);
  });

  it("gives a cell the field's own type, and never keeps a real secret", () => {
    expect(cellValue("12", at("/amount"))).toEqual({ json: "12" });
    expect(cellValue("12", at("/country"))).toEqual({ json: '"12"' });
    expect(cellValue("TRUE", at("/on"))).toEqual({ json: "true" });
    expect(cellValue("(not sent)", at("/country"))).toEqual({ absent: true });
    expect(cellValue("null", at("/amount"))).toEqual({ json: "null" });
    expect(JSON.stringify(cellValue("S3cret-real-pw!", at("/password")))).not.toContain(
      "S3cret-real-pw!"
    );
  });

  it("pins the rows, good or bad by their status, and replaces one of the same name", () => {
    const data = readTable("name,country,status\nUS works,US,200\nblank,,400");
    if ("problem" in data) throw new Error(data.problem);
    const uses = matchColumns(data.columns, places);
    const table = withRows(EMPTY_TABLE, data, uses, places, [200]);
    expect(table.pinned.map((r) => [r.name, r.group])).toEqual([
      ["US works", "good"],
      ["blank", "bad"],
    ]);
    const more = readTable("name,country,status\nUS works,CA,200");
    if ("problem" in more) throw new Error(more.problem);
    const again = withRows(table, more, uses, places, [200]);
    expect(again.pinned).toHaveLength(2);
    expect(JSON.stringify(again.pinned)).toContain("CA");
  });
});

describe("typing a value", () => {
  it("keeps 123 the text and 123 the number apart", () => {
    expect(readTyped("123", "text", at("/country"))).toEqual({ value: { json: '"123"' } });
    expect(readTyped("123", "number", at("/amount"))).toEqual({ value: { json: "123" } });
    expect(readTyped("12a", "number", at("/amount"))).toHaveProperty("problem");
    expect(readTyped('{"a":1}', "json", at("/contact"))).toEqual({ value: { json: '{"a":1}' } });
    expect(readTyped("{a", "json", at("/contact"))).toHaveProperty("problem");
    expect(readTyped("", "absent", at("/country"))).toEqual({ value: { absent: true } });
    expect(readTyped("300", "long", at("/country"))).toMatchObject({ value: { count: 300 } });
    expect(readTyped("x", "long", at("/country"))).toHaveProperty("problem");
    expect(readTyped("OTHER_TOKEN", "variable", at("/country"))).toEqual({
      value: { secret: "OTHER_TOKEN" },
    });
    expect(readTyped("no good", "variable", at("/country"))).toHaveProperty("problem");
    expect(readTyped("a.pdf", "file", undefined)).toEqual({ value: { file: "a.pdf" } });
    expect(typedAs(at("/amount"))).toBe("number");
    expect(typedAs(at("/country"))).toBe("text");
  });
});

describe("the table's edits", () => {
  const varied = editField(varyField(REQUEST, "/country", true), "/country", (f) =>
    addValue(addValue(f, { json: '"US"' }, "good"), { json: '""' }, "bad", "empty")
  );

  it("adds, moves, removes and turns down values", () => {
    expect(isVaried(varied, "/country")).toBe(true);
    const field = fieldOf(varied, "/country")!;
    const moved = addValue(field, { json: '"US"' }, "bad");
    expect(moved.good).toEqual([]);
    expect(moved.bad).toHaveLength(2);
    expect(removeValue(field, { json: '""' }).bad).toEqual([]);
    expect(dismissValue(field, { json: '""' }).dismissed).toHaveLength(1);
    expect(isVaried(varyField(varied, "/country", false), "/country")).toBe(false);
  });

  it("asks for required fields and stops asking", () => {
    const required = requireFields(varied, ["/country", "/amount"], true);
    expect(
      rowsOf(required)
        .rejected.map((r) => r.name)
        .join("\n")
    ).toMatch(/amount/);
    expect(
      fieldOf(requireFields(required, ["/amount"], false), "/amount")?.required
    ).toBeUndefined();
  });

  it("pins an edited row, deletes and restores generated ones", () => {
    const { accepted, rejected } = rowsOf(varied);
    const us = accepted.find((r) => r.set.length)!;
    const edited = editRow(varied, "good", us, { name: "American" });
    expect(rowsOf(edited).accepted.map((r) => r.name)).toContain("American");
    expect(rowsOf(edited).accepted).toHaveLength(accepted.length);
    const fewer = deleteRows(varied, "bad", rejected);
    expect(rowsOf(fewer).rejected).toEqual([]);
    expect(rowsOf(restoreRows(fewer)).rejected).toHaveLength(rejected.length);
    const more = addRow(varied, "bad", {
      name: "both",
      set: [
        { place: "/country", value: { json: '"X"' } },
        { place: "/amount", value: { json: "-1" } },
      ],
      expected: [422],
    });
    expect(rowsOf(more).rejected.find((r) => r.name === "both")?.expected).toEqual([422]);
  });

  it("changes one cell of a row, and the request's own value takes the change away", () => {
    const row = { id: "r", name: "r", set: [{ place: "/country", value: { json: '"US"' } }] };
    expect(setCell(row, "/amount", { json: "1" })).toHaveLength(2);
    expect(setCell(row, "/country", null)).toEqual([]);
  });
});
