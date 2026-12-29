/**
 * What a suite file may hold. A file can be edited by hand, merged or damaged, so every part of a design is looked at
 * before the page uses it: a part of the wrong shape is left out, and the rest opens.
 */
import type { ParsedCurl } from "@/types/curl";
import type {
  AnswerShape,
  BadValue,
  CaseField,
  CaseRow,
  CaseRule,
  CaseTable,
  CaseValue,
  Check,
  FieldRule,
  Flow,
  FlowLink,
  FlowStep,
  KeptNote,
  LinkSource,
  PinnedRow,
  Source,
  SpecRules,
  SuiteDesign,
  TestDesign,
} from "@/types/design";

type Obj = Record<string, unknown>;
/** Reads one part, or says undefined when it isn't one. */
type Read<T> = (value: unknown) => T | undefined;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text: Read<string> = (v) => (typeof v === "string" ? v : undefined);
const number: Read<number> = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const flag: Read<boolean> = (v) => (typeof v === "boolean" ? v : undefined);
const one =
  <T extends string>(...words: T[]): Read<T> =>
  (v) =>
    words.includes(v as T) ? (v as T) : undefined;
const list =
  <T>(read: Read<T>): Read<T[]> =>
  (v) =>
    Array.isArray(v)
      ? v.flatMap((x) => {
          const item = read(x);
          return item === undefined ? [] : [item];
        })
      : undefined;
/** A list that means something only as a whole, like the changes of a row. */
const whole =
  <T>(read: Read<T>): Read<T[]> =>
  (v) => {
    const out = list(read)(v);
    return out && out.length === (v as unknown[]).length ? out : undefined;
  };
const record =
  <T>(read: Read<T>): Read<Record<string, T>> =>
  (v) =>
    isObj(v)
      ? Object.fromEntries(
          Object.entries(v).flatMap(([key, x]) => {
            const item = read(x);
            return item === undefined ? [] : [[key, item]];
          })
        )
      : undefined;

/** An object by its fields; one with `must` missing is no such object. What isn't named here is left out. */
function shape<T>(
  fields: { [K in keyof T]-?: Read<NonNullable<T[K]>> },
  must: ReadonlyArray<keyof T> = []
): Read<T> {
  return (v) => {
    if (!isObj(v)) return undefined;
    const out: Partial<T> = {};
    for (const key of Object.keys(fields) as Array<keyof T>) {
      const item = v[key as string] === undefined ? undefined : fields[key](v[key as string]);
      if (item !== undefined) out[key] = item;
      else if (must.includes(key)) return undefined;
    }
    return out as T;
  };
}

const json: Read<string> = (v) => {
  if (typeof v !== "string") return undefined;
  try {
    JSON.parse(v);
    return v;
  } catch {
    return undefined;
  }
};

const caseValue: Read<CaseValue> = (v) => {
  if (!isObj(v)) return undefined;
  if (v.absent === true) return { absent: true };
  const known = json(v.json);
  if (known !== undefined) return { json: known };
  if (typeof v.secret === "string")
    return { secret: v.secret, ...(typeof v.before === "string" && { before: v.before }) };
  if (typeof v.repeat === "string" && number(v.count) !== undefined)
    return { repeat: v.repeat, count: v.count as number };
  return typeof v.file === "string" ? { file: v.file } : undefined;
};

const statuses = list(number);

const source: Read<Source> = (v) => {
  if (!isObj(v)) return undefined;
  switch (v.kind) {
    case "fixed":
    case "custom":
      return { kind: v.kind };
    case "secret":
      return shape<Extract<Source, { kind: "secret" }>>({ kind: one("secret"), name: text }, [
        "name",
      ])(v);
    case "setting":
      return shape<Extract<Source, { kind: "setting" }>>(
        { kind: one("setting"), name: text, required: flag },
        ["name"]
      )(v);
    case "unique":
      return shape<Extract<Source, { kind: "unique" }>>(
        {
          kind: one("unique"),
          make: one("email", "text", "digits", "uuid", "now", "date", "epoch", "seconds", "days"),
          prefix: text,
          length: number,
          days: number,
        },
        ["make"]
      )(v);
    default:
      return undefined;
  }
};

const caseField = shape<CaseField>(
  {
    place: text,
    required: one("spec", "user"),
    good: list((v) => {
      const value = isObj(v) ? caseValue(v.value) : undefined;
      return value && { value };
    }),
    bad: list(shape<BadValue>({ value: caseValue, label: text, expected: statuses }, ["value"])),
    dismissed: list(text),
  },
  ["place"]
);
const field: Read<CaseField> = (v) => {
  const out = caseField(v);
  return out && { ...out, good: out.good ?? [], bad: out.bad ?? [] };
};

const ruleSide: Read<CaseRule["when"]> = (v) => {
  if (!isObj(v) || typeof v.place !== "string" || !isObj(v.test)) return undefined;
  if (v.test.op === "oneOf") {
    const values = whole(caseValue)(v.test.values);
    return values && { place: v.place, test: { op: "oneOf", values } };
  }
  const op = one("is", "isNot")(v.test.op);
  const value = caseValue(v.test.value);
  return op && value ? { place: v.place, test: { op, value } } : undefined;
};
const rule = shape<CaseRule>(
  { id: text, when: ruleSide, then: ruleSide, kind: one("then", "never"), breakIt: flag },
  ["id", "when", "then", "kind"]
);

const pinned = shape<PinnedRow>(
  {
    id: text,
    name: text,
    set: whole(
      shape<CaseRow["set"][number]>({ place: text, value: caseValue }, ["place", "value"])
    ),
    expected: statuses,
    contains: text,
    group: one("good", "bad"),
  },
  ["id", "name", "set", "group"]
);

const expecting = shape<{ expected: number[] }>({ expected: statuses }, ["expected"]);
const caseTable: Read<CaseTable> = (v) => {
  const out = shape<CaseTable>({
    fields: list(field),
    combine: one("each", "pairs", "all"),
    rules: list(rule),
    pinned: list(pinned),
    deleted: list(text),
    access: shape<NonNullable<CaseTable["access"]>>({
      none: expecting,
      wrong: expecting,
      other: shape<{ expected: number[]; env: string }>({ expected: statuses, env: text }, [
        "expected",
        "env",
      ]),
    }),
    unknownIds: list(
      shape<NonNullable<CaseTable["unknownIds"]>[number]>(
        { place: text, value: text, expected: statuses },
        ["place", "value", "expected"]
      )
    ),
  })(v);
  return (
    out && {
      ...out,
      fields: out.fields ?? [],
      combine: out.combine ?? "each",
      rules: out.rules ?? [],
      pinned: out.pinned ?? [],
      deleted: out.deleted ?? [],
    }
  );
};

const jsonType = one("text", "number", "bool", "object", "list");

/** What each kind of check needs beside its id. */
const CHECKS: { [K in Check["kind"]]: Record<string, Read<unknown>> } = {
  there: { path: text },
  type: { path: text, type: jsonType },
  sent: { path: text, place: text },
  equals: { path: text, value: json },
  oneOf: { path: text, values: whole(json) },
  format: { path: text, format: one("uuid", "date", "date-time", "email") },
  above: { path: text, value: json },
  below: { path: text, value: json },
  length: { path: text, value: number },
  every: { path: text, item: text, type: jsonType },
  absent: { path: text },
  contains: { text },
  header: { name: text, value: text },
  noErrors: {},
  empty: {},
  time: { ms: number },
  schema: { status: text },
  xmlThere: { path: text },
  xmlEquals: { path: text, value: text },
};
const check: Read<Check> = (v) => {
  if (!isObj(v) || typeof v.id !== "string") return undefined;
  const needs = Object.prototype.hasOwnProperty.call(CHECKS, String(v.kind))
    ? CHECKS[v.kind as Check["kind"]]
    : undefined;
  if (!needs || Object.entries(needs).some(([key, read]) => read(v[key]) === undefined))
    return undefined;
  return v as unknown as Check;
};

const answer: Read<AnswerShape> = shape<AnswerShape>(
  {
    fields: list(
      shape<AnswerShape["fields"][number]>(
        { path: text, type: one("text", "number", "bool", "object", "list", "null") },
        ["path", "type"]
      )
    ),
    samples: number,
  },
  ["fields", "samples"]
);

const fieldRule = shape<FieldRule>(
  {
    place: text,
    type: one("string", "integer", "number", "boolean", "object", "array"),
    format: text,
    required: flag,
    nullable: flag,
    enum: list(json),
    min: text,
    max: text,
    exclusiveMin: flag,
    exclusiveMax: flag,
    multipleOf: text,
    minLength: number,
    maxLength: number,
    minItems: number,
    maxItems: number,
    pattern: text,
    example: json,
  },
  ["place"]
);
const spec: Read<SpecRules> = (v) => {
  const out = shape<SpecRules>({
    operation: text,
    fields: list(fieldRule),
    statuses: list(text),
    responses: record((x) => (isObj(x) ? x : undefined)),
    leftOut: list(text),
    variants: list(
      shape<NonNullable<SpecRules["variants"]>[number]>({ name: text, fields: list(fieldRule) }, [
        "name",
        "fields",
      ])
    ),
    variant: number,
  })(v);
  return (
    out && {
      ...out,
      operation: out.operation ?? "",
      fields: out.fields ?? [],
      statuses: out.statuses ?? [],
    }
  );
};

const note = shape<KeptNote>({ title: text, text }, ["title", "text"]);

export const readDesign: Read<TestDesign> = shape<TestDesign>({
  name: text,
  status: statuses,
  tags: list(text),
  off: flag,
  sources: record(source),
  pathValues: record(text),
  secretNames: record(text),
  secretRaw: list(text),
  cases: caseTable,
  checks: list(check),
  answer,
  spec,
  notes: list(note),
  parked: (v) => {
    if (!isObj(v)) return undefined;
    return {
      fields: list(field)(v.fields) ?? [],
      checks: list(check)(v.checks) ?? [],
      rules: list(rule)(v.rules) ?? [],
      pinned: list(pinned)(v.pinned) ?? [],
    };
  },
});

// ── the suite ────────────────────────────────────────────────────────────────

const linkSource: Read<LinkSource> = (v) => {
  if (!isObj(v)) return undefined;
  if (v.kind === "header" || v.kind === "cookie")
    return typeof v.name === "string" ? { kind: v.kind, name: v.name } : undefined;
  if (v.kind !== "body" || typeof v.path !== "string") return undefined;
  const item = shape<{ field: string; value: string; then: string }>(
    { field: text, value: json, then: text },
    ["field", "value", "then"]
  )(v.item);
  return { kind: "body", path: v.path, ...(item && { item }) };
};

const flow: Read<Flow> = (v) => {
  const out = shape<Flow>(
    {
      id: text,
      name: text,
      steps: whole(
        shape<FlowStep>(
          {
            id: text,
            item: text,
            kind: one("signIn", "step", "wait", "cleanUp"),
            wait: shape<NonNullable<FlowStep["wait"]>>(
              { path: text, value: json, everySeconds: number, upToSeconds: number },
              ["path", "value", "everySeconds", "upToSeconds"]
            ),
          },
          ["id", "item", "kind"]
        )
      ),
      links: list(
        shape<FlowLink>(
          {
            id: text,
            name: text,
            from: text,
            source: linkSource,
            secret: flag,
            uses: list(
              shape<FlowLink["uses"][number]>(
                { step: text, place: text, before: text, after: text },
                ["step", "place"]
              )
            ),
          },
          ["id", "name", "from", "source", "uses"]
        )
      ),
      tags: list(text),
      alsoAlone: list(text),
    },
    ["id", "name", "steps"]
  )(v);
  // A step that waits has to say for what.
  const steps = out?.steps.map((s) =>
    s.kind === "wait" && !s.wait ? { ...s, kind: "step" as const } : s
  );
  return out && { ...out, steps: steps!, links: out.links ?? [] };
};

export const readSuite: Read<Partial<SuiteDesign>> = shape<Partial<SuiteDesign>>({
  name: text,
  flows: list(flow),
  environments: list((v) =>
    isObj(v) && typeof v.name === "string"
      ? { name: v.name, values: record(text)(v.values) ?? {} }
      : undefined
  ),
  hosts: record(
    shape<SuiteDesign["hosts"][string]>(
      {
        name: text,
        required: flag,
        reads: record(
          shape<{ variable: string; path?: string }>({ variable: text, path: text }, ["variable"])
        ),
        paths: record(
          shape<{ variable: string; here: string; there: string }>(
            { variable: text, here: text, there: text },
            ["variable", "here", "there"]
          )
        ),
      },
      ["name"]
    )
  ),
  collections: record(record(record(text))),
  badValueStatus: statuses,
  framework: (v) =>
    isObj(v)
      ? (Object.fromEntries(
          Object.entries(v).filter(
            ([key, x]) =>
              typeof x === (/^(setsBaseUrl|addsCredentials)$/.test(key) ? "boolean" : "string")
          )
        ) as unknown as SuiteDesign["framework"])
      : undefined,
  newer: flag,
});

// ── the request ──────────────────────────────────────────────────────────────

const TEXTS =
  /^(method|url|base_url|endpoint|path_template|data_raw|data_type|data_file|cookie_file)$/;
const LISTS = /^(path_parameters|form_data_literal|data_binary_files|warnings)$/;
const WORDS = /^(headers|form_data_types|form_files|form_file_types)$/;
const OBJECTS = /^(query_params|form_data|cookies|misc_flags|\w+_config)$/;

/** The request's own fields; one of the wrong kind would break the editor, so it is left out. */
export function readRequest(request: Obj): ParsedCurl {
  const out: Obj = {};
  for (const [key, value] of Object.entries(request)) {
    if (value === null || value === undefined) continue;
    if (TEXTS.test(key)) {
      if (typeof value === "string") out[key] = value;
    } else if (LISTS.test(key)) {
      if (Array.isArray(value)) out[key] = value;
    } else if (WORDS.test(key)) {
      const words = record((v) => (isObj(v) || Array.isArray(v) ? undefined : String(v)))(value);
      if (words) out[key] = words;
    } else if (OBJECTS.test(key)) {
      if (isObj(value)) out[key] = value;
    } else if (key === "data") {
      if (typeof value === "string" || typeof value === "object") out[key] = value;
    } else if (key === "test_design") {
      const design = readDesign(value);
      if (design && Object.keys(design).length) out[key] = design;
    } else out[key] = value;
  }
  return out as unknown as ParsedCurl;
}
