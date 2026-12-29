/**
 * The rows of a request's data table: the values that should work, combined, and the values that should be
 * rejected, one per row. The order is fixed, so the same table always gives the same rows and a small code diff.
 */
import type {
  CaseField,
  CaseRow,
  CaseRule,
  CaseTable,
  CaseValue,
  Combine,
  Place,
  RuleTest,
} from "@/types/design";
import { sameJson } from "@/lib/codegen/values";
import { redactBodyString } from "@/lib/utils/redaction";
import { placeLabel, placePath, type PlaceInfo } from "./places";

/** From here on the page says how many rows there are; above MOST_ROWS nothing is generated. */
export const MANY_ROWS = 50;
export const MOST_ROWS = 500;
/** Values per field in "every pair". */
export const MOST_VALUES = 10;

export interface CaseContext {
  places: readonly PlaceInfo[];
  /** The request's own expected statuses. */
  status: readonly number[];
  /** What the API says to a bad value, for the whole suite. */
  badValueStatus: readonly number[];
  /** Places the spec allows null for. */
  nullable?: ReadonlySet<Place>;
  /** Places of the request's credentials, outside the body. */
  credentials?: readonly Credential[];
}

/** A credential of the request, and a visibly false value of the same kind. */
export interface Credential {
  place: Place;
  wrong: string;
  /** Text before the other user's token: "Bearer ". */
  before: string;
}

export interface ImpossibleValue {
  place: Place;
  value: CaseValue;
  /** The number of the rule that never lets it appear (1 for the first). */
  rule: number;
}

export interface ExpandedCases {
  accepted: CaseRow[];
  rejected: CaseRow[];
  /** Rows of "should work" for each way of combining. */
  counts: Record<Combine, number>;
  impossible: ImpossibleValue[];
  /** Why no code can be made from this table. */
  problem: string | null;
}

export const EMPTY_TABLE: CaseTable = {
  fields: [],
  combine: "each",
  rules: [],
  pinned: [],
  deleted: [],
};

// ── values ───────────────────────────────────────────────────────────────────

export function sameValue(a: CaseValue, b: CaseValue): boolean {
  if ("json" in a && "json" in b) return sameJson(a.json, b.json);
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A value as the table, the case names and the lists show it. A secret is never written out. */
export function showValue(value: CaseValue, secret = false): string {
  if ("absent" in value) return "not sent";
  if ("secret" in value) return `$${value.secret}`;
  if ("repeat" in value) return `${value.count} × ${JSON.stringify(value.repeat).slice(1, -1)}`;
  if ("file" in value) return value.file.split(/[\\/]/).pop() || "no file";
  if (secret && value.json !== "null" && value.json !== '""') return "another value";
  if (/^[[{]/.test(value.json)) return redactBodyString(value.json, { placeholder: "•••" });
  if (!value.json.startsWith('"')) return value.json;
  const text = JSON.parse(value.json) as string;
  // Text that would read as another type, or as nothing, keeps its quotes.
  return text.trim() === "" || /^(true|false|null|not sent|-?\d[\d.eE+-]*|[[{].*)$/.test(text)
    ? value.json
    : text;
}

/** A value in a cell of a field that holds text: digits need no quotes there, only what would read as nothing does. */
export function showIn(value: CaseValue, type: string | undefined, secret = false): string {
  if (!secret && type === "text" && "json" in value && value.json.startsWith('"')) {
    const text = JSON.parse(value.json) as string;
    return text.trim() === "" || /^(null|not sent)$|^"/i.test(text) ? value.json : text;
  }
  return showValue(value, secret);
}

const testHolds = (test: RuleTest, value: CaseValue): boolean =>
  "values" in test
    ? test.values.some((v) => sameValue(v, value))
    : sameValue(test.value, value) === (test.op === "is");

// ── names ────────────────────────────────────────────────────────────────────

const LONGEST_NAME = 60;

const cut = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most - 1)}…` : text;

class Names {
  private readonly used = new Set<string>();
  private readonly labels = new Map<Place, string>();
  private readonly secrets: ReadonlySet<Place>;

  constructor(places: readonly PlaceInfo[], fields: readonly Place[]) {
    this.secrets = new Set(places.filter((p) => p.secret || p.holds).map((p) => p.place));
    const counts = new Map<string, number>();
    for (const place of fields) {
      const label = placeLabel(place);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    for (const place of fields) {
      const label = placeLabel(place);
      this.labels.set(place, counts.get(label)! > 1 ? placePath(place) : label);
    }
  }

  label(place: Place): string {
    return this.labels.get(place) ?? placeLabel(place);
  }

  value(place: Place, value: CaseValue): string {
    const shown = showValue(value, this.secrets.has(place)).replace(/\s+/g, " ");
    // Outside a JSON body everything is text, so quotes would say nothing.
    const plain =
      !place.startsWith("/") && /^"[^"\s][^"]*"$/.test(shown) ? shown.slice(1, -1) : shown;
    return cut(plain, 24);
  }

  /** "country=US, accountType not sent" */
  changes(set: CaseRow["set"]): string {
    return set.map(({ place, value }) => this.change(place, value)).join(", ");
  }

  change(place: Place, value: CaseValue, label?: string): string {
    if (label) return `${this.label(place)} ${label}`;
    if ("absent" in value) return `${this.label(place)} not sent`;
    if ("json" in value && value.json === "null") return `${this.label(place)} null`;
    return `${this.label(place)}=${this.value(place, value)}`;
  }

  unique(name: string): string {
    // A control character or a line break has no place in a test's name.
    // eslint-disable-next-line no-control-regex
    const base = cut(name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim() || "case", LONGEST_NAME);
    let out = base;
    for (let n = 2; this.used.has(out.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      out = `${base.slice(0, LONGEST_NAME - suffix.length).trimEnd()}${suffix}`;
    }
    this.used.add(out.toLowerCase());
    return out;
  }
}

// ── combining ────────────────────────────────────────────────────────────────

/** A column of the search: the request's own value first. */
interface Column {
  place: Place;
  values: CaseValue[];
}

/** One value index per column; -1 while it is open. */
type Pick = number[];

class Combiner {
  /** For each rule: its two columns and which of their values satisfy its two tests. */
  private readonly rules: Array<{ a: number; b: number; bad: (i: number, j: number) => boolean }>;
  /** Columns that share a rule with each column. */
  private readonly linked: number[][];

  constructor(
    readonly columns: readonly Column[],
    rules: readonly CaseRule[]
  ) {
    const at = new Map(columns.map((c, i) => [c.place, i]));
    this.rules = rules.flatMap((rule) => {
      const a = at.get(rule.when.place);
      const b = at.get(rule.then.place);
      if (a === undefined || b === undefined) return [];
      const when = columns[a]!.values.map((v) => testHolds(rule.when.test, v));
      const then = columns[b]!.values.map((v) => testHolds(rule.then.test, v));
      return [{ a, b, bad: (i, j) => when[i]! && then[j]! === (rule.kind === "never") }];
    });
    this.linked = columns.map((_, i) => [
      ...new Set(this.rules.flatMap((r) => (r.a === i ? [r.b] : r.b === i ? [r.a] : []))),
    ]);
  }

  /** Whether the value just set at `column` breaks a rule with what is already picked. */
  private fits(pick: Pick, column: number): boolean {
    return this.rules.every(
      (r) =>
        (r.a !== column && r.b !== column) ||
        pick[r.a]! < 0 ||
        pick[r.b]! < 0 ||
        !r.bad(pick[r.a]!, pick[r.b]!)
    );
  }

  holds(pick: Pick): boolean {
    return pick.every((_, i) => this.fits(pick, i));
  }

  /** Whether the open columns that rules reach from the picked ones can still be filled. */
  completable(pick: Pick): boolean {
    if (!this.rules.length) return true;
    if (!pick.every((v, i) => v < 0 || this.fits(pick, i))) return false;
    const reached = new Set(pick.flatMap((v, i) => (v >= 0 ? [i] : [])));
    const open: number[] = [];
    for (const i of reached)
      for (const next of this.linked[i]!)
        if (!reached.has(next)) {
          reached.add(next);
          open.push(next);
        }
    // Columns with rules only among themselves can fail too.
    this.linked.forEach((links, i) => {
      if (links.length && !reached.has(i)) {
        reached.add(i);
        open.push(i);
      }
    });
    const trial = [...pick];
    let steps = 0;
    const fill = (n: number): boolean => {
      if (n === open.length) return true;
      if (++steps > 20_000) return true; // too deep to prove: let the final check decide
      const column = open[n]!;
      for (let v = 0; v < this.columns[column]!.values.length; v++) {
        trial[column] = v;
        if (this.fits(trial, column) && fill(n + 1)) return true;
      }
      trial[column] = -1;
      return false;
    };
    return fill(0);
  }

  /**
   * Fills the open columns: each takes the value `score` likes best among those that can still lead to a whole
   * row. Null when no value of some column fits.
   */
  complete(pick: Pick, score: (column: number, value: number, pick: Pick) => number): Pick | null {
    const out = [...pick];
    for (let column = 0; column < this.columns.length; column++) {
      if (out[column]! >= 0) continue;
      const order = this.columns[column]!.values.map((_, value) => ({
        value,
        score: score(column, value, out),
      })).sort((a, b) => b.score - a.score || a.value - b.value);
      const found = order.find(({ value }) => {
        out[column] = value;
        return this.completable(out);
      });
      if (!found) return null;
      out[column] = found.value;
    }
    return this.holds(out) ? out : null;
  }

  /** Rows that hold every value at least once, beside the ones in `start`. */
  each(start: readonly Pick[]): { rows: Pick[]; impossible: Array<[number, number]> } {
    const open = new Set<string>();
    this.columns.forEach((c, i) => c.values.forEach((_, v) => open.add(`${i}:${v}`)));
    const cover = (row: Pick) => row.forEach((v, i) => open.delete(`${i}:${v}`));
    start.forEach(cover);
    const rows: Pick[] = [];
    const add = (row: Pick) => {
      rows.push(row);
      cover(row);
    };
    const own = this.columns.map(() => 0);
    if (this.holds(own)) add(own);
    const impossible: Array<[number, number]> = [];
    while (open.size) {
      const [column, value] = open.values().next().value!.split(":").map(Number) as [
        number,
        number,
      ];
      const pick = this.columns.map(() => -1);
      pick[column] = value;
      const row = this.completable(pick)
        ? this.complete(pick, (i, v) => (open.has(`${i}:${v}`) ? 2 : v === 0 ? 1 : 0))
        : null;
      if (row) add(row);
      else {
        impossible.push([column, value]);
        open.delete(`${column}:${value}`);
      }
    }
    return { rows, impossible };
  }

  /** Rows that hold every pair of values the rules allow, beside the ones in `start`. */
  pairs(start: readonly Pick[]): Pick[] {
    const n = this.columns.length;
    if (n < 2) return this.each(start).rows;
    // open[i][j] holds the pairs (value of i, value of j) no row has yet, for i < j.
    const width = this.columns.map((c) => c.values.length);
    const open = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) =>
        j > i ? new Uint8Array(width[i]! * width[j]!).fill(1) : null
      )
    );
    let left = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) left += width[i]! * width[j]!;
    const isOpen = (i: number, a: number, j: number, b: number): number =>
      i < j ? open[i]![j]![a * width[j]! + b]! : open[j]![i]![b * width[i]! + a]!;
    // How many open pairs each value still has: the tie-breaker that keeps the number of rows low.
    const total = width.reduce((sum, w) => sum + w, 0);
    const weight = this.columns.map((_, i) => new Array<number>(width[i]!).fill(total - width[i]!));
    const close = (i: number, a: number, j: number, b: number) => {
      if (!open[i]![j]![a * width[j]! + b]) return;
      weight[i]![a]!--;
      weight[j]![b]!--;
      left--;
      open[i]![j]![a * width[j]! + b] = 0;
    };
    const cover = (row: Pick) => {
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) close(i, row[i]!, j, row[j]!);
    };
    start.forEach(cover);
    const rows: Pick[] = [];
    const own = this.columns.map(() => 0);
    if (this.holds(own)) {
      rows.push(own);
      cover(own);
    }
    const gain = (column: number, value: number, pick: Pick): number => {
      let sum = 0;
      for (let other = 0; other < n; other++)
        if (other !== column && pick[other]! >= 0)
          sum += isOpen(column, value, other, pick[other]!);
      return sum * 1e6 + weight[column]![value]!;
    };
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++)
        for (let a = 0; a < width[i]!; a++)
          for (let b = 0; b < width[j]!; b++) {
            if (!left) return rows;
            if (!isOpen(i, a, j, b)) continue;
            const pick = this.columns.map(() => -1);
            pick[i] = a;
            pick[j] = b;
            const row = this.completable(pick) ? this.complete(pick, gain) : null;
            if (!row) close(i, a, j, b);
            else {
              rows.push(row);
              cover(row);
              if (rows.length > MOST_ROWS) return rows;
            }
          }
    return rows;
  }

  /** Every combination the rules allow, up to `most`. */
  all(most: number): Pick[] {
    const rows: Pick[] = [];
    const pick = this.columns.map(() => -1);
    const walk = (column: number) => {
      if (rows.length > most) return;
      if (column === this.columns.length) return void rows.push([...pick]);
      for (let v = 0; v < this.columns[column]!.values.length; v++) {
        pick[column] = v;
        if (this.fits(pick, column) && (!this.linked[column]!.length || this.completable(pick)))
          walk(column + 1);
      }
      pick[column] = -1;
    };
    walk(0);
    return rows;
  }
}

// ── the table ────────────────────────────────────────────────────────────────

const ownValue = (places: ReadonlyMap<Place, PlaceInfo>, place: Place): CaseValue => {
  const info = places.get(place);
  if (!info) return { absent: true };
  return info.type === "file" ? { file: JSON.parse(info.json) as string } : { json: info.json };
};

/** The rows of a table, in the order they are generated. */
export function expandCases(table: CaseTable, context: CaseContext): ExpandedCases {
  const places = new Map(context.places.map((p) => [p.place, p]));
  const ruled = table.rules.flatMap((r) => [r.when.place, r.then.place]);
  const fieldPlaces = table.fields.map((f) => f.place);
  const names = new Names(context.places, fieldPlaces);

  // One column per field with a second good value, and one with the request's value for a place only a rule names.
  const columns: Column[] = [];
  for (const field of table.fields) {
    const values = [ownValue(places, field.place)];
    for (const { value } of field.good)
      if (!values.some((v) => sameValue(v, value))) values.push(value);
    if (values.length > 1 || ruled.includes(field.place))
      columns.push({ place: field.place, values });
  }
  for (const place of new Set(ruled))
    if (!columns.some((c) => c.place === place))
      columns.push({ place, values: [ownValue(places, place)] });

  const combiner = new Combiner(columns, table.rules);
  const setOf = (pick: Pick): CaseRow["set"] =>
    columns.flatMap((c, i) => (pick[i] ? [{ place: c.place, value: c.values[pick[i]!]! }] : []));

  const pinnedGood = table.pinned.filter((r) => r.group === "good");
  const pinnedPicks = pinnedGood.flatMap((row) => {
    const pick = columns.map((c) => {
      const given = row.set.find((s) => s.place === c.place);
      return given ? c.values.findIndex((v) => sameValue(v, given.value)) : 0;
    });
    // A pinned row counts towards the pairs when all its values are the table's.
    return pick.includes(-1) ? [] : [pick];
  });

  const each = combiner.each(pinnedPicks);
  const impossible = each.impossible.map(([column, value]): ImpossibleValue => {
    const place = columns[column]!.place;
    const rule = table.rules.findIndex((r) => r.when.place === place || r.then.place === place);
    return { place, value: columns[column]!.values[value]!, rule: rule + 1 };
  });
  const crowded = columns.find((c) => c.values.length > MOST_VALUES);
  const pairs = crowded ? [] : combiner.pairs(pinnedPicks);
  const all = combiner.all(MOST_ROWS);
  const product = columns.reduce((n, c) => n * c.values.length, 1);
  const counts: Record<Combine, number> = {
    each: each.rows.length + pinnedGood.length,
    pairs: pairs.length + pinnedGood.length,
    all: (all.length > MOST_ROWS ? Math.max(product, all.length) : all.length) + pinnedGood.length,
  };

  let problem: string | null = null;
  const picks = { each: each.rows, pairs, all }[table.combine];
  if (table.combine === "pairs" && crowded)
    problem = `"${names.label(crowded.place)}" has ${crowded.values.length} values. Every pair takes at most ${MOST_VALUES} for one field: use "Each value once", or remove some.`;

  const deleted = new Set(table.deleted);
  const accepted: CaseRow[] = pinnedGood.map(({ group: _group, ...row }) => ({
    ...row,
    name: names.unique(row.name || (row.set.length ? names.changes(row.set) : "as in the request")),
  }));
  const pinnedKeys = new Set(pinnedGood.map((r) => rowKey("good", r.set)));
  for (const pick of picks) {
    const set = setOf(pick);
    const id = rowKey("good", set);
    if (deleted.has(id) || pinnedKeys.has(id)) continue;
    accepted.push({
      id,
      name: names.unique(set.length ? names.changes(set) : "as in the request"),
      set,
    });
  }
  const rejected = rejectedRows(table, context, names, places, deleted);

  if (
    !problem &&
    !accepted.length &&
    (columns.length || table.pinned.length || table.deleted.length)
  ) {
    problem = table.rules.length
      ? `No row is left that should work. Rule ${firstBreaking(combiner, table.rules, columns)} rules out the request's own values: change it, or add a value it allows.`
      : "Every row that should work was deleted. Add one, or bring the deleted rows back.";
  }
  if (!problem && accepted.length + rejected.length > MOST_ROWS)
    problem = `This table has ${accepted.length + rejected.length} rows, and ${MOST_ROWS} is the most for one request. ${
      table.combine === "all"
        ? `"Every pair" gives ${counts.pairs} and "Each value once" ${counts.each}.`
        : table.combine === "pairs"
          ? `"Each value once" gives ${counts.each}.`
          : "Remove some values."
    }`;
  return { accepted, rejected, counts, impossible, problem };
}

/** The number of the first rule that the request's own values break; 1 when it is a mix of rules. */
function firstBreaking(
  combiner: Combiner,
  rules: readonly CaseRule[],
  columns: readonly Column[]
): number {
  const own = columns.map(() => 0);
  const at = rules.findIndex((rule) => !new Combiner(combiner.columns, [rule]).holds(own));
  return at < 0 ? 1 : at + 1;
}

/** The same changes give the same id, so a deleted row stays deleted when the table is made again. */
export const rowKey = (group: "good" | "bad", set: CaseRow["set"]): string =>
  `${group}:${JSON.stringify(set.map(({ place, value }) => [place, value]))}`;

/** What `required` adds by itself: not sent, and null unless the spec allows it. */
export function requiredValues(
  field: CaseField,
  info: PlaceInfo | undefined,
  nullable: boolean
): Array<{ value: CaseValue }> {
  if (!field.required) return [];
  const out: Array<{ value: CaseValue }> = [];
  if (!info?.alwaysSent) out.push({ value: { absent: true } });
  if (!nullable && field.place.startsWith("/")) out.push({ value: { json: "null" } });
  return out;
}

function rejectedRows(
  table: CaseTable,
  context: CaseContext,
  names: Names,
  places: ReadonlyMap<Place, PlaceInfo>,
  deleted: ReadonlySet<string>
): CaseRow[] {
  const rows: CaseRow[] = [];
  const add = (row: Omit<CaseRow, "id"> & { id?: string }) => {
    const id = row.id ?? rowKey("bad", row.set);
    if (!deleted.has(id) && !rows.some((r) => r.id === id))
      rows.push({ ...row, id, name: names.unique(row.name || names.changes(row.set)) });
  };
  for (const { group, ...row } of table.pinned) if (group === "bad") add(row);
  for (const field of table.fields) {
    const bad = [
      ...requiredValues(field, places.get(field.place), !!context.nullable?.has(field.place)),
      ...field.bad,
    ];
    for (const { value, label, expected } of bad as CaseField["bad"])
      add({
        name: names.change(field.place, value, label),
        set: [{ place: field.place, value }],
        ...(expected && { expected }),
      });
  }
  table.rules.forEach((rule, i) => {
    if (!rule.breakIt) return;
    const set = breaking(rule, table, places);
    if (set)
      add({ id: `bad:rule:${rule.id}`, name: names.changes(set) || `breaks rule ${i + 1}`, set });
  });
  for (const { place, value, expected } of table.unknownIds ?? [])
    add({
      name: `${names.label(place)} that doesn't exist`,
      set: [{ place, value: { json: JSON.stringify(value) } }],
      expected,
    });
  const credentials = context.credentials ?? [];
  if (credentials.length && table.access) {
    const { none, wrong, other } = table.access;
    if (none)
      add({
        id: "bad:access:none",
        name: "no credentials",
        set: credentials.map(({ place }) => ({ place, value: { absent: true } })),
        expected: none.expected,
      });
    if (wrong)
      add({
        id: "bad:access:wrong",
        name: "wrong credentials",
        set: credentials.map((c) => ({ place: c.place, value: { json: JSON.stringify(c.wrong) } })),
        expected: wrong.expected,
      });
    const first = credentials[0]!;
    if (other)
      add({
        id: "bad:access:other",
        name: "another user",
        set: [
          {
            place: first.place,
            value: { secret: other.env, ...(first.before && { before: first.before }) },
          },
        ],
        expected: other.expected,
      });
  }
  return rows;
}

/** Two values of the table that break `rule` together, as changes to the request; null when no pair does. */
function breaking(
  rule: CaseRule,
  table: CaseTable,
  places: ReadonlyMap<Place, PlaceInfo>
): CaseRow["set"] | null {
  const valuesOf = (place: Place): CaseValue[] => {
    const own = ownValue(places, place);
    const field = table.fields.find((f) => f.place === place);
    return [own, ...(field?.good ?? []).map((g) => g.value)];
  };
  // The rule's own values too: "currency is INR" broken for a table that never lists another currency.
  const named = (test: RuleTest) => ("values" in test ? test.values : [test.value]);
  for (const a of [...valuesOf(rule.when.place), ...named(rule.when.test)])
    for (const b of [...valuesOf(rule.then.place), ...named(rule.then.test)])
      if (testHolds(rule.when.test, a) && testHolds(rule.then.test, b) === (rule.kind === "never"))
        return [
          { place: rule.when.place, value: a },
          { place: rule.then.place, value: b },
        ].filter(({ place, value }) => !sameValue(value, ownValue(places, place)));
  return null;
}

/** Whether the table adds anything to the request's own single row. */
export const hasRows = (table: CaseTable | undefined): boolean =>
  !!table &&
  (table.pinned.length > 0 ||
    table.fields.some((f) => f.good.length > 0 || f.bad.length > 0 || f.required) ||
    table.rules.some((r) => r.breakIt) ||
    !!table.unknownIds?.length ||
    !!(table.access && (table.access.none || table.access.wrong || table.access.other)));
