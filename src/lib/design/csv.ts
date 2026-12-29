/** Rows from a spreadsheet or a data file: headers are matched to the request's fields, once, in the page. */
import type { CaseTable, CaseValue, PinnedRow, Place } from "@/types/design";
import { parseJsonExact, exactJson, isObject, type BodyValue } from "@/lib/codegen/values";
import { rowKey } from "./cases";
import { secretCell } from "./editCases";
import type { PlaceInfo } from "./places";
import { plainText } from "./sources";

export interface DataTable {
  columns: string[];
  /** null for a cell with nothing in it, or a JSON row that has no such field; "" is a text that is empty. */
  rows: Array<Array<string | null>>;
  /** Cells of a JSON file are JSON texts; those of a CSV are plain text. */
  json: boolean;
}

/** CSV with quoted cells, separated by commas, semicolons or tabs (what a spreadsheet copies). */
export function readTable(text: string): DataTable | { problem: string } {
  const source = text.replace(/^\uFEFF/, "").trim();
  if (!source) return { problem: "There are no rows here." };
  if (/^\[/.test(source)) {
    let list: BodyValue;
    try {
      list = parseJsonExact(source);
    } catch {
      return { problem: "This looks like JSON but can't be read. A list of objects is needed." };
    }
    if (!Array.isArray(list) || !list.length || !list.every(isObject))
      return { problem: "A JSON file needs a list of objects, one per row." };
    const columns = [...new Set(list.flatMap((row) => [...row.entries.keys()]))];
    return {
      columns,
      json: true,
      rows: list.map((row) =>
        columns.map((c) => (row.entries.has(c) ? exactJson(row.entries.get(c)!) : null))
      ),
    };
  }
  const [columns, ...rows] = blocks(source, separatorOf(source.split("\n")[0]!));
  if (!rows.length)
    return { problem: "The first line holds the names of the fields; there are no rows under it." };
  return { columns: columns!.map((c) => (c ?? "").trim()), json: false, rows };
}

const separatorOf = (line: string): string =>
  ["\t", ";", ","]
    .map((s) => [s, line.split(s).length] as const)
    .sort((a, b) => b[1] - a[1])[0]![0];

/** Text copied from a spreadsheet, as a block of cells. */
export const cells = (text: string, separator: string): string[][] =>
  blocks(text, separator).map((row) => row.map((cell) => cell ?? ""));

/** The same, with null for a cell that holds nothing at all: "" in quotes is an empty text. */
function blocks(text: string, separator: string): Array<Array<string | null>> {
  const rows: Array<Array<string | null>> = [];
  let row: Array<string | null> = [];
  let cell = "";
  let quoted = false;
  let hadQuotes = false;
  // Some programs put every cell in quotes: there "" says no more than nothing.
  let unquoted = false;
  const done = () => {
    row.push(cell === "" && !hadQuotes ? null : cell);
    unquoted ||= !hadQuotes;
    cell = "";
    hadQuotes = false;
  };
  const source = text.replace(/\r\n?/g, "\n");
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "" && !hadQuotes) quoted = hadQuotes = true;
    else if (c === separator) done();
    else if (c === "\n") {
      done();
      rows.push(row);
      row = [];
    } else cell += c;
  }
  done();
  rows.push(row);
  return rows
    .filter((r) => r.some((v) => v?.trim()))
    .map((r) => (unquoted ? r : r.map((v) => (v === "" ? null : v))));
}

const bare = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const NAMES = /^(name|case|test|test ?case|scenario|title|description)$/i;
const STATUS = /^(status|expected|expected ?status|status ?code|code)$/i;

export type ColumnUse =
  { kind: "name" } | { kind: "status" } | { kind: "field"; place: Place } | { kind: "none" };

/** What each column is: a field by its name or path, the row's name, or the status it expects. */
export function matchColumns(
  columns: readonly string[],
  places: readonly PlaceInfo[],
  /** Postman: the place where {{column}} stands in the request. */
  variables: ReadonlyMap<string, Place> = new Map()
): ColumnUse[] {
  const values = places.filter((p) => p.type !== "object" && p.type !== "list");
  const used = new Set<Place>();
  return columns.map((column): ColumnUse => {
    const known = variables.get(column);
    const path = `/${column
      .trim()
      .replace(/^\//, "")
      .replace(/\[(\d+)\]/g, ".$1")
      .replace(/\./g, "/")}`;
    const place =
      known ??
      values.find((p) => p.place === column.trim() || p.place === path)?.place ??
      values.find((p) => !used.has(p.place) && bare(p.label) === bare(column))?.place;
    if (place && !used.has(place)) {
      used.add(place);
      return { kind: "field", place };
    }
    if (NAMES.test(column.trim())) return { kind: "name" };
    if (STATUS.test(column.trim())) return { kind: "status" };
    return { kind: "none" };
  });
}

/** A cell as the field's own kind of value: 12 for a number field, "12" for a text one. */
export function cellValue(cell: string, info: PlaceInfo | undefined, json = false): CaseValue {
  const plain = json && cell.startsWith('"') ? (JSON.parse(cell) as string) : cell;
  const hidden = /^\(?not sent\)?$|^<absent>$|^null$/i.test(plain.trim())
    ? null
    : secretCell(plain, info);
  if (hidden) return hidden;
  if (json) {
    if (info?.kind !== "body" && !cell.startsWith('"')) return { json: JSON.stringify(cell) };
    return { json: cell };
  }
  const text = cell.trim();
  if (/^\(?not sent\)?$|^<absent>$/i.test(text)) return { absent: true };
  if (info?.type === "file") return { file: text };
  if (info?.kind === "body") {
    if (/^null$/i.test(text)) return { json: "null" };
    if (
      (info.type === "number" && /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(text)) ||
      (info.type === "bool" && /^(true|false)$/i.test(text))
    )
      return { json: text.toLowerCase() };
    if ((info.type === "object" || info.type === "list") && /^[[{]/.test(text))
      return { json: text };
  }
  return { json: JSON.stringify(cell) };
}

/** The table with the file's rows pinned; a row with the name of one already there takes its place. */
export function withRows(
  table: CaseTable,
  data: DataTable,
  uses: readonly ColumnUse[],
  places: readonly PlaceInfo[],
  status: readonly number[],
  /** An empty cell sends an empty text, in place of what the request has. */
  blankIsEmpty = false
): CaseTable {
  const byPlace = new Map(places.map((p) => [p.place, p]));
  const nameAt = uses.findIndex((u) => u.kind === "name");
  const statusAt = uses.findIndex((u) => u.kind === "status");
  const pinned: PinnedRow[] = [...table.pinned];
  // Rows of the file itself never replace each other, also when two have the same name.
  const own = new Set<PinnedRow>();
  const ownIds = new Map<string, number>();
  /** Each secret of the file by its place and value: two passwords are two variables. */
  const secrets = new Map<string, string>();
  const taken = new Set(
    [
      ...table.pinned.flatMap((r) => r.set),
      ...table.fields.flatMap((f) => [...f.good, ...f.bad]),
    ].flatMap(({ value }) => ("secret" in value ? [value.secret] : []))
  );
  const apart = (place: Place, cell: string, value: CaseValue): CaseValue | null => {
    if (!("secret" in value)) return value;
    const text = data.json && cell.startsWith('"') ? (JSON.parse(cell) as string) : cell;
    // The request's own secret: the row leaves it as it is.
    if (plainText(byPlace.get(place)?.json ?? "") === text) return null;
    const key = JSON.stringify([place, text]);
    let name = secrets.get(key);
    if (!name) {
      name = value.secret;
      for (let n = 2; taken.has(name); n++) name = `${value.secret}_${n}`;
      taken.add(name);
      secrets.set(key, name);
    }
    return { secret: name };
  };
  for (const row of data.rows) {
    const set = uses.flatMap((use, i) => {
      const cell = row[i] ?? (blankIsEmpty && !data.json ? "" : null);
      if (use.kind !== "field" || cell === null) return [];
      if (cell === "" && byPlace.get(use.place)?.type === "file") return [];
      const value = apart(use.place, cell, cellValue(cell, byPlace.get(use.place), data.json));
      return value ? [{ place: use.place, value }] : [];
    });
    const plain = (i: number) => {
      const cell = i < 0 ? null : row[i];
      return cell
        ? (data.json && cell.startsWith('"') ? (JSON.parse(cell) as string) : cell).trim()
        : "";
    };
    const expected = plain(statusAt)
      .split(/[^\d]+/)
      .filter((s) => /^[1-5]\d\d$/.test(s))
      .map(Number);
    const group = expected.length && expected.every((s) => s >= 400) ? "bad" : "good";
    const name = plain(nameAt);
    const same = expected.join() === status.join();
    // Two rows can send the same and still be two, by their name or what they expect.
    const key = rowKey(group, set);
    const times = (ownIds.get(key) ?? 0) + 1;
    ownIds.set(key, times);
    const made: PinnedRow = {
      id: times > 1 ? `${key}#${times}` : key,
      group,
      name,
      set,
      ...(expected.length > 0 && !same && { expected }),
    };
    const at = pinned.findIndex((p) => !own.has(p) && (name ? p.name === name : p.id === made.id));
    own.add(made);
    if (at >= 0) pinned[at] = made;
    else pinned.push(made);
  }
  // A row that was deleted once is wanted again when a file brings it.
  const ids = new Set([...own].map((row) => row.id));
  return { ...table, pinned, deleted: table.deleted.filter((id) => !ids.has(id)) };
}
