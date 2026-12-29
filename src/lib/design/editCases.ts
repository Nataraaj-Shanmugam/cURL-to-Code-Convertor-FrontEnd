/** What the Data cases tab does to a request's table. Every function returns a new request, so each is one undo step. */
import type { ParsedCurl } from "@/types/curl";
import type {
  BadValue,
  CaseField,
  CaseRow,
  CaseTable,
  CaseValue,
  PinnedRow,
  Place,
} from "@/types/design";
import { isVisiblyWrong } from "@/lib/utils/redaction";
import { envName } from "@/lib/codegen/model";
import { EMPTY_TABLE, rowKey, sameValue } from "./cases";
import type { PlaceInfo } from "./places";

export const tableOf = (parsed: ParsedCurl): CaseTable => parsed.test_design?.cases ?? EMPTY_TABLE;

export function withTable(parsed: ParsedCurl, table: CaseTable): ParsedCurl {
  return { ...parsed, test_design: { ...parsed.test_design, cases: table } };
}

const editTable = (parsed: ParsedCurl, edit: (table: CaseTable) => CaseTable): ParsedCurl =>
  withTable(parsed, edit(tableOf(parsed)));

export const fieldOf = (parsed: ParsedCurl, place: Place): CaseField | undefined =>
  tableOf(parsed).fields.find((f) => f.place === place);

export const isVaried = (parsed: ParsedCurl, place: Place): boolean => !!fieldOf(parsed, place);

const emptyField = (place: Place): CaseField => ({ place, good: [], bad: [] });

/** Changes one field of the table, adding it when it isn't there. */
export function editField(
  parsed: ParsedCurl,
  place: Place,
  edit: (field: CaseField) => CaseField
): ParsedCurl {
  return editTable(parsed, (table) => ({
    ...table,
    fields: table.fields.some((f) => f.place === place)
      ? table.fields.map((f) => (f.place === place ? edit(f) : f))
      : [...table.fields, edit(emptyField(place))],
  }));
}

/** Ticks or unticks fields; an unticked one takes its values and its rows by hand with it. */
export function varyFields(parsed: ParsedCurl, places: readonly Place[], on: boolean): ParsedCurl {
  const wanted = new Set(places);
  return editTable(parsed, (table) => {
    if (on) {
      const have = new Set(table.fields.map((f) => f.place));
      const fresh = places.filter((p) => !have.has(p)).map(emptyField);
      return fresh.length ? { ...table, fields: [...table.fields, ...fresh] } : table;
    }
    return {
      ...table,
      fields: table.fields.filter((f) => !wanted.has(f.place)),
      rules: table.rules.filter((r) => !wanted.has(r.when.place) && !wanted.has(r.then.place)),
      pinned: table.pinned.filter((r) => !r.set.some((s) => wanted.has(s.place))),
    };
  });
}

export const varyField = (parsed: ParsedCurl, place: Place, on: boolean): ParsedCurl =>
  varyFields(parsed, [place], on);

export function requireFields(
  parsed: ParsedCurl,
  places: readonly Place[],
  on: boolean
): ParsedCurl {
  const wanted = new Set(places);
  return editTable(varyFields(parsed, on ? places : [], true), (table) => ({
    ...table,
    fields: table.fields.map((f) => {
      if (!wanted.has(f.place) || !!f.required === on) return f;
      const { required: _old, ...rest } = f;
      return on ? { ...rest, required: "user" as const } : rest;
    }),
  }));
}

/** Puts a value under "Should work" or "Should be rejected"; from the other group it moves. */
export function addValue(
  field: CaseField,
  value: CaseValue,
  group: "good" | "bad",
  label?: string
): CaseField {
  const without = removeValue(field, value);
  return group === "good"
    ? { ...without, good: [...without.good, { value }] }
    : { ...without, bad: [...without.bad, { value, ...(label && { label }) } as BadValue] };
}

export const removeValue = (field: CaseField, value: CaseValue): CaseField => ({
  ...field,
  good: field.good.filter((g) => !sameValue(g.value, value)),
  bad: field.bad.filter((b) => !sameValue(b.value, value)),
});

export const dismissValue = (field: CaseField, value: CaseValue): CaseField => ({
  ...removeValue(field, value),
  dismissed: [...new Set([...(field.dismissed ?? []), JSON.stringify(value)])],
});

/**
 * Text typed or pasted for a field, as the field's own type: 123 for a number, "123" for text. A number typed into a
 * text field stays text; the type picked beside the box decides otherwise.
 */
export type TypedAs = "text" | "number" | "json" | "absent" | "variable" | "long" | "file";

export function readTyped(
  text: string,
  as: TypedAs,
  info: PlaceInfo | undefined
): { value: CaseValue } | { problem: string } {
  switch (as) {
    case "absent":
      return { value: { absent: true } };
    case "variable":
      return /^[A-Za-z_][A-Za-z0-9_]*$/.test(text.trim())
        ? { value: { secret: text.trim() } }
        : { problem: "A variable's name has letters, digits and _ only" };
    case "file":
      return text.trim()
        ? { value: { file: text.trim() } }
        : { problem: "Enter the path of the file" };
    case "long": {
      const count = Math.floor(Number(text));
      return count > 0 && count <= 1_000_000
        ? { value: { repeat: "a", count } }
        : { problem: "Enter how many characters, up to 1,000,000" };
    }
    case "number":
      if (info?.secret && text.trim()) return { value: secretCell(text, info)! };
      return /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(text.trim())
        ? { value: { json: text.trim() } }
        : { problem: "This is not a number" };
    case "json":
      try {
        JSON.parse(text);
        return { value: { json: text.trim() } };
      } catch {
        return { problem: 'Write JSON: true, null, ["a"], {"id": 1}' };
      }
    case "text": {
      const hidden = secretCell(text, info);
      if (hidden) return { value: hidden };
      if (text.length > 200 && /^(.)\1+$/.test(text))
        return { value: { repeat: text[0]!, count: text.length } };
      return { value: { json: JSON.stringify(text) } };
    }
  }
}

/** A real secret typed, pasted or read from a file is kept as a variable, never as its value. */
export const secretCell = (text: string, info: PlaceInfo | undefined): CaseValue | null =>
  info?.secret && text.trim() !== "" && !isVisiblyWrong(text)
    ? { secret: `OTHER_${envName(info.label)}` }
    : null;

/** The table with the values of a field that became a secret as a variable: a file or a report never shows them. */
export function valuesAsVariable(table: CaseTable, info: PlaceInfo): CaseTable {
  const one = (value: CaseValue): CaseValue => {
    if (!("json" in value) || !/^["\d-]/.test(value.json)) return value;
    const text = value.json.startsWith('"') ? (JSON.parse(value.json) as string) : value.json;
    return secretCell(text, { ...info, secret: true }) ?? value;
  };
  const list = <T extends { value: CaseValue }>(values: readonly T[]): T[] =>
    values
      .map((v) => ({ ...v, value: one(v.value) }))
      .filter((v, i, all) => all.findIndex((x) => sameValue(x.value, v.value)) === i);
  const { place } = info;
  return {
    ...table,
    fields: table.fields.map((f) =>
      f.place === place ? { ...f, good: list(f.good), bad: list(f.bad) } : f
    ),
    pinned: table.pinned.map((row) => {
      const set = row.set.map((s) => (s.place === place ? { ...s, value: one(s.value) } : s));
      // Its name could show the value: without one, the row is named by its changes.
      return set.some((s, i) => s.value !== row.set[i]!.value)
        ? { ...row, id: rowKey(row.group, set), name: "", set }
        : row;
    }),
  };
}

/** The type a new value of a field starts with. */
export const typedAs = (info: PlaceInfo | undefined): TypedAs =>
  !info || !info.place.startsWith("/") || info.type === "text" || info.type === "null"
    ? info?.type === "file"
      ? "file"
      : "text"
    : info.type === "number"
      ? "number"
      : "json";

// ── rows ─────────────────────────────────────────────────────────────────────

const pinnedAt = (table: CaseTable, row: CaseRow, group: "good" | "bad") =>
  table.pinned.findIndex((p) => p.id === row.id && p.group === group);

const freeId = (pinned: readonly PinnedRow[], id: string): string => {
  let out = id;
  for (let n = 2; pinned.some((p) => p.id === out); n++) out = `${id}#${n}`;
  return out;
};

/** Editing a generated row pins it: it survives changes to the fields. */
export function editRow(
  parsed: ParsedCurl,
  group: "good" | "bad",
  row: CaseRow,
  edit: Partial<Pick<CaseRow, "name" | "set" | "expected" | "contains">>
): ParsedCurl {
  return editTable(parsed, (table) => {
    const at = pinnedAt(table, row, group);
    const merged: PinnedRow = { ...(table.pinned[at] ?? { ...row, group }), ...edit };
    // Its changes give a row its name until the user types one.
    if (edit.set && at < 0 && edit.name === undefined) merged.name = "";
    if (edit.expected && !edit.expected.length) delete merged.expected;
    if (edit.contains === "") delete merged.contains;
    if (at >= 0) return { ...table, pinned: table.pinned.map((p, i) => (i === at ? merged : p)) };
    const key = edit.set ? rowKey(group, edit.set) : row.id;
    // A kept row with the same values makes way; one that only began with them keeps its id.
    const others = table.pinned.filter(
      (p) => !(p.group === group && edit.set && rowKey(group, p.set) === key)
    );
    const id = freeId(others, key);
    return {
      ...table,
      pinned: [...others, { ...merged, id }],
      // The row it was made from would come back beside it.
      deleted: id === row.id ? table.deleted : [...new Set([...table.deleted, row.id])],
    };
  });
}

export function deleteRows(
  parsed: ParsedCurl,
  group: "good" | "bad",
  rows: readonly CaseRow[]
): ParsedCurl {
  return editTable(parsed, (table) => {
    const ids = new Set(rows.map((r) => r.id));
    const pinned = table.pinned.filter((p) => !(p.group === group && ids.has(p.id)));
    return { ...table, pinned, deleted: [...new Set([...table.deleted, ...ids])] };
  });
}

export const restoreRows = (parsed: ParsedCurl): ParsedCurl =>
  editTable(parsed, (table) => ({ ...table, deleted: [] }));

let made = 0;
export function addRow(
  parsed: ParsedCurl,
  group: "good" | "bad",
  row: Omit<PinnedRow, "id" | "group">
): ParsedCurl {
  const id = `${group}:own:${Date.now().toString(36)}${(++made).toString(36)}`;
  return editTable(parsed, (table) => ({
    ...table,
    pinned: [...table.pinned, { ...row, id, group }],
  }));
}

/** The row's value for one place changed; the request's own value takes the change away. */
export function setCell(row: CaseRow, place: Place, value: CaseValue | null): CaseRow["set"] {
  const rest = row.set.filter((s) => s.place !== place);
  if (!value) return rest;
  return row.set.some((s) => s.place === place)
    ? row.set.map((s) => (s.place === place ? { place, value } : s))
    : [...rest, { place, value }];
}
