/**
 * What an OpenAPI 3.0/3.1 or Swagger 2 file says about each operation: the values a field takes, what is
 * required, the documented statuses, and the shape of each answer as JSON Schema draft-07.
 */
import type { ParsedCurl } from "@/types/curl";
import type { Place, CaseTable, FieldRule, SpecRules } from "@/types/design";
import type { OpenApiSpec } from "@/types/import";
import { pointerKey, pointerParts } from "@/lib/codegen/bodyText";
import {
  collectParameters,
  deref,
  exampleOf,
  HTTP_METHODS,
  isBinary,
  isObj,
  JSON_MEDIA,
  lookup,
  resolveBaseUrl,
  schemaProperties,
  type Obj,
} from "@/lib/parsers/openApiParser";
import { EMPTY_TABLE, rowKey } from "./cases";
import { requestCredentials } from "./credentials";
import { listPlaces, type PlaceInfo } from "./places";
import { withRule } from "./suggest";

export interface SpecOperation {
  method: string;
  /** With the server's own path in front: /api/v3/accounts/{id}. */
  path: string;
  name: string;
  rules: SpecRules;
}

const text = (value: unknown): string => JSON.stringify(value) ?? "null";
const num = (value: unknown): string | undefined =>
  typeof value === "number" && Number.isFinite(value) ? String(value) : undefined;
const int = (value: unknown): number | undefined =>
  typeof value === "number" && value >= 0 ? value : undefined;

/** A schema with its references followed and its allOf parts merged into one. */
function whole(spec: Obj, node: unknown, refs: readonly string[] = []): Obj | null {
  let schema = node;
  let chain = refs;
  for (let i = 0; i < 10 && isObj(schema) && typeof schema.$ref === "string"; i++) {
    const { $ref, ...beside } = schema as Obj & { $ref: string };
    if (chain.includes($ref)) return null;
    chain = [...chain, $ref];
    const target = lookup(spec, $ref);
    // 3.1 allows words beside a reference; in 3.0 only nullable has a use there.
    schema = isObj(target) ? { ...target, ...beside } : target;
  }
  if (!isObj(schema)) return null;
  if (!Array.isArray(schema.allOf)) return { ...schema, "x-refs": chain };
  const { allOf, ...own } = schema;
  const parts = [...(allOf as unknown[]).map((p) => whole(spec, p, chain)), own].filter(isObj);
  const merged: Obj = Object.assign({}, ...parts);
  merged.properties = Object.assign({}, ...parts.map((p) => p.properties ?? {}));
  merged.required = parts.flatMap((p) => (Array.isArray(p.required) ? p.required : []));
  return { ...merged, "x-refs": chain };
}

const typesOf = (schema: Obj): string[] =>
  (Array.isArray(schema.type) ? schema.type : [schema.type]).filter(
    (t): t is string => typeof t === "string"
  );

function ruleOf(spec: Obj, place: string, schema: Obj, required: boolean): FieldRule {
  const types = typesOf(schema);
  const type = types.find((t) => t !== "null");
  const example = exampleOf(spec, schema);
  const exclusive = (
    word: "exclusiveMinimum" | "exclusiveMaximum",
    plain: "minimum" | "maximum"
  ) => {
    const given = schema[word];
    return typeof given === "number"
      ? { limit: num(given), open: true }
      : { limit: num(schema[plain]), open: given === true };
  };
  const min = exclusive("exclusiveMinimum", "minimum");
  const max = exclusive("exclusiveMaximum", "maximum");
  const values = Array.isArray(schema.enum)
    ? schema.enum
    : schema.const !== undefined
      ? [schema.const]
      : null;
  const rule: FieldRule = {
    place,
    type: (["string", "integer", "number", "boolean", "object", "array"] as const).find(
      (t) => t === (type ?? (isObj(schema.properties) ? "object" : schema.items ? "array" : ""))
    ),
    format: typeof schema.format === "string" ? schema.format : undefined,
    required: required || undefined,
    nullable:
      schema.nullable === true ||
      schema["x-nullable"] === true ||
      types.includes("null") ||
      values?.includes(null) ||
      undefined,
    enum: values?.map(text),
    min: min.limit,
    max: max.limit,
    exclusiveMin: (min.limit !== undefined && min.open) || undefined,
    exclusiveMax: (max.limit !== undefined && max.open) || undefined,
    multipleOf: num(schema.multipleOf),
    minLength: int(schema.minLength),
    maxLength: int(schema.maxLength),
    minItems: int(schema.minItems),
    maxItems: int(schema.maxItems),
    pattern: typeof schema.pattern === "string" ? schema.pattern : undefined,
    example:
      schema.example !== undefined || schema["x-example"] !== undefined || schema.pattern
        ? text(example)
        : undefined,
  };
  return Object.fromEntries(
    Object.entries(rule).filter(([, v]) => v !== undefined)
  ) as FieldRule & {
    place: string;
  };
}

const DEEPEST = 8;
const MOST_RULES = 2000;

/** Rules of every field under a body schema, readOnly ones left out. */
function bodyRules(spec: Obj, schema: unknown, variant: number): FieldRule[] {
  const out: FieldRule[] = [];
  const walk = (
    node: unknown,
    place: string,
    required: boolean,
    refs: readonly string[],
    depth: number
  ) => {
    if (out.length >= MOST_RULES || depth > DEEPEST) return;
    let given = whole(spec, node, refs);
    if (!given || given.readOnly === true) return;
    const options = (given.oneOf ?? given.anyOf) as unknown[] | undefined;
    if (Array.isArray(options) && options.length) {
      const { oneOf: _one, anyOf: _any, ...own } = given;
      const real = options.filter((o) => !(isObj(o) && o.type === "null"));
      const part = whole(
        spec,
        real[place === "" ? variant : 0] ?? real[0],
        given["x-refs"] as string[]
      );
      given = {
        ...own,
        ...part,
        properties: { ...((own.properties as Obj) ?? {}), ...((part?.properties as Obj) ?? {}) },
        required: [...((own.required as string[]) ?? []), ...((part?.required as string[]) ?? [])],
        ...(real.length < options.length && { nullable: true }),
      };
    }
    out.push(ruleOf(spec, place, given, required));
    const chain = (given["x-refs"] as string[]) ?? refs;
    const needed = new Set(Array.isArray(given.required) ? (given.required as string[]) : []);
    for (const [name, child] of Object.entries((given.properties as Obj) ?? {}))
      walk(child, `${place}/${pointerKey(name)}`, needed.has(name), chain, depth + 1);
    if (given.items !== undefined) walk(given.items, `${place}/0`, false, chain, depth + 1);
  };
  walk(schema, "", false, [], 0);
  return out;
}

function variantNames(spec: Obj, schema: unknown): string[] {
  const given = whole(spec, schema);
  const options = (given?.oneOf ?? given?.anyOf) as unknown[] | undefined;
  if (!Array.isArray(options)) return [];
  return options
    .filter((o) => !(isObj(o) && o.type === "null"))
    .map((o, i) => {
      const ref = isObj(o) && typeof o.$ref === "string" ? o.$ref.split("/").pop() : null;
      const title = isObj(deref(spec, o)) ? (deref(spec, o) as Obj).title : null;
      return ref ?? (typeof title === "string" ? title : `Variant ${i + 1}`);
    });
}

function operationRules(
  spec: Obj,
  method: string,
  path: string,
  pathItem: Obj,
  operation: Obj
): SpecRules {
  const fields: FieldRule[] = [];
  let variants: SpecRules["variants"];
  const params = collectParameters(spec, pathItem, operation);
  for (const p of params) {
    if (!["query", "header", "path", "cookie"].includes(p.in)) continue;
    // Swagger 2 keeps the type on the parameter itself.
    const schema = whole(spec, p.raw.schema ?? p.raw);
    if (schema)
      fields.push(
        ruleOf(
          spec,
          `${p.in} ${p.name}`,
          { ...(p.raw.example !== undefined && { example: p.raw.example }), ...schema },
          p.raw.required === true
        )
      );
  }
  const body = (schema: unknown) => {
    const names = variantNames(spec, schema);
    if (names.length > 1)
      variants = names.map((name, i) => ({ name, fields: bodyRules(spec, schema, i) }));
    fields.push(...(variants?.[0]?.fields ?? bodyRules(spec, schema, 0)));
  };
  const form = (
    kind: "form" | "part",
    properties: Array<[string, unknown]>,
    needed: readonly string[]
  ) => {
    for (const [name, prop] of properties) {
      const schema = whole(spec, prop);
      if (!schema || schema.readOnly === true) continue;
      const rule = ruleOf(spec, `${kind} ${name}`, schema, needed.includes(name));
      fields.push(
        isBinary(spec, prop)
          ? { place: rule.place, ...(rule.required && { required: true }) }
          : rule
      );
    }
  };
  const requestBody = deref(spec, operation.requestBody);
  if (isObj(requestBody) && isObj(requestBody.content)) {
    const content = requestBody.content;
    const types = Object.keys(content);
    const json = types.find((t) => JSON_MEDIA.test(t));
    const other = types.find((t) =>
      /^(multipart\/|application\/x-www-form-urlencoded)/i.test(t.trim())
    );
    const schemaIn = (t: string) => (isObj(content[t]) ? (content[t] as Obj).schema : undefined);
    if (json) body(schemaIn(json));
    else if (other)
      form(
        /^multipart/i.test(other.trim()) ? "part" : "form",
        schemaProperties(spec, schemaIn(other)),
        (whole(spec, schemaIn(other))?.required as string[]) ?? []
      );
  } else {
    const bodyParam = params.find((p) => p.in === "body");
    if (bodyParam) body(bodyParam.raw.schema);
    const formParams = params.filter((p) => p.in === "formData");
    const consumes = String(operation.consumes ?? spec.consumes ?? "");
    const multipart =
      formParams.some((p) => p.raw.type === "file") || !/x-www-form-urlencoded/.test(consumes);
    form(
      multipart ? "part" : "form",
      formParams.map((p) => [p.name, p.raw]),
      formParams.filter((p) => p.raw.required === true).map((p) => p.name)
    );
  }

  const responses = isObj(operation.responses) ? operation.responses : {};
  const schemas: Record<string, unknown> = {};
  const leftOut = new Set<string>();
  for (const [status, given] of Object.entries(responses)) {
    const response = deref(spec, given);
    if (!isObj(response)) continue;
    const content = isObj(response.content) ? response.content : null;
    const json = content && Object.keys(content).find((t) => JSON_MEDIA.test(t));
    const schema = content
      ? json && isObj(content[json])
        ? (content[json] as Obj).schema
        : undefined
      : response.schema;
    if (isObj(schema) && Object.keys(schema).length)
      schemas[status] = draft07(spec, schema, leftOut);
  }
  return {
    operation: `${method.toUpperCase()} ${path}`,
    fields,
    statuses: Object.keys(responses).filter((s) => /^([1-5]\d\d|[1-5]XX|default)$/i.test(s)),
    ...(Object.keys(schemas).length > 0 && { responses: schemas }),
    ...(leftOut.size > 0 && { leftOut: [...leftOut] }),
    ...(variants && { variants }),
  };
}

export function readSpec(given: OpenApiSpec): SpecOperation[] {
  const spec = given as unknown as Obj;
  const out: SpecOperation[] = [];
  for (const [path, raw] of Object.entries(given.paths ?? {})) {
    const pathItem = deref(spec, raw);
    if (!isObj(pathItem)) continue;
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!isObj(operation)) continue;
      const base = resolveBaseUrl(given, [operation, pathItem, spec]).url;
      out.push({
        method: method.toUpperCase(),
        path: base.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "") + path,
        name: String(
          operation.summary || operation.operationId || `${method.toUpperCase()} ${path}`
        ),
        rules: operationRules(spec, method, path, pathItem, operation),
      });
    }
  }
  return out;
}

// ── JSON Schema draft-07 ─────────────────────────────────────────────────────

/** OpenAPI's own words, which say nothing about an answer's shape. */
const NOT_SHAPE =
  /^(x-.*|example|examples|discriminator|xml|externalDocs|deprecated|readOnly|writeOnly|nullable|\$comment|\$id|\$schema|\$anchor|\$dynamicAnchor)$/;
/** Words of newer drafts that draft-07 has nothing for. */
const NEWER = [
  "unevaluatedProperties",
  "unevaluatedItems",
  "dependentSchemas",
  "minContains",
  "maxContains",
  "$dynamicRef",
  "contentSchema",
];
const ONE = [
  "additionalProperties",
  "additionalItems",
  "contains",
  "propertyNames",
  "not",
  "if",
  "then",
  "else",
];
const MANY = ["allOf", "anyOf", "oneOf"];
const NAMED = ["properties", "patternProperties"];

/** A response schema for draft-07 validators. Shared parts go under `definitions`, so one that holds itself works. */
export function draft07(spec: Obj, root: unknown, leftOut: Set<string> = new Set()): Obj {
  const definitions: Obj = {};
  const names = new Map<string, string>();

  const convert = (node: unknown): unknown => {
    if (typeof node === "boolean") return node;
    if (!isObj(node)) return {};
    if (typeof node.$ref === "string") {
      const { $ref, ...beside } = node as Obj & { $ref: string };
      const target = lookup(spec, $ref);
      if (target === undefined) return {};
      let name = names.get($ref);
      if (!name) {
        const wanted = $ref
          .split("/")
          .pop()!
          .replace(/[^\w.-]/g, "_");
        name = wanted;
        for (let n = 2; name in definitions; n++) name = `${wanted}_${n}`;
        names.set($ref, name);
        definitions[name] = {};
        definitions[name] = convert(target);
      }
      const ref = { $ref: `#/definitions/${name}` };
      const rest = convert(beside) as Obj;
      const both = Object.keys(rest).length ? { allOf: [ref, rest] } : ref;
      return beside.nullable === true || beside["x-nullable"] === true ? orNull(both) : both;
    }
    const out: Obj = {};
    for (const [word, value] of Object.entries(node)) {
      if (NOT_SHAPE.test(word)) continue;
      if (NEWER.includes(word)) leftOut.add(word);
      else if (NAMED.includes(word) && isObj(value))
        out[word] = Object.fromEntries(
          Object.entries(value)
            // An answer never holds a field that is only for sending.
            .filter(([, child]) => !isWriteOnly(spec, child))
            .map(([name, child]) => [name, convert(child)])
        );
      else if (MANY.includes(word) && Array.isArray(value)) out[word] = value.map(convert);
      else if (ONE.includes(word)) out[word] = convert(value);
      else if (word === "items") {
        if (Array.isArray(node.prefixItems)) out.additionalItems = convert(value);
        else out.items = Array.isArray(value) ? value.map(convert) : convert(value);
      } else if (word === "prefixItems" && Array.isArray(value)) out.items = value.map(convert);
      else if (word === "$defs" || word === "definitions") continue;
      else if (word === "dependentRequired") out.dependencies = value;
      else if (word === "exclusiveMinimum" || word === "exclusiveMaximum") {
        const plain = word === "exclusiveMinimum" ? "minimum" : "maximum";
        if (value === true && node[plain] !== undefined) out[word] = node[plain];
        else if (typeof value === "number") out[word] = value;
      } else if (word === "minimum" || word === "maximum") {
        if (node[word === "minimum" ? "exclusiveMinimum" : "exclusiveMaximum"] !== true)
          out[word] = value;
      } else if (word === "required") {
        const properties = isObj(node.properties) ? node.properties : {};
        const kept = (Array.isArray(value) ? value : []).filter(
          (name) => !isWriteOnly(spec, properties[String(name)])
        );
        if (kept.length) out.required = kept;
      } else if (word === "type" && value === "file") continue;
      else out[word] = value;
    }
    return node.nullable === true || node["x-nullable"] === true ? orNull(out) : out;
  };
  const schema = convert(root) as Obj;
  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    ...schema,
    ...(Object.keys(definitions).length > 0 && { definitions }),
  };
}

const isWriteOnly = (spec: Obj, node: unknown): boolean => {
  const schema = deref(spec, node);
  return isObj(schema) && schema.writeOnly === true;
};

/** The same schema, or null. */
function orNull(schema: Obj): Obj {
  if (typeof schema.type === "string")
    return {
      ...schema,
      type: [schema.type, "null"],
      ...(Array.isArray(schema.enum) &&
        !schema.enum.includes(null) && { enum: [...(schema.enum as unknown[]), null] }),
    };
  if (!Object.keys(schema).length) return schema;
  return { anyOf: [schema, { type: "null" }] };
}

// ── attaching rules to requests ──────────────────────────────────────────────

const segments = (path: string) => path.split("?")[0]!.split("/").filter(Boolean);
const isVariable = (segment: string) => /^\{.*\}$|^:\w/.test(segment);

/** The operation a request calls: a fixed part of the path beats a variable one (/users/me over /users/{id}). */
export function matchOperation(
  parsed: ParsedCurl,
  operations: readonly SpecOperation[]
): SpecOperation | null {
  const own = segments(parsed.path_template || parsed.endpoint || "/");
  const base = segments((parsed.base_url ?? "").replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, ""));
  const full = [...base, ...own];
  let best: { op: SpecOperation; score: number } | null = null;
  for (const op of operations) {
    if (op.method !== parsed.method.toUpperCase()) continue;
    for (const wanted of [segments(op.path), segments(op.rules.operation.split(" ")[1]!)]) {
      // The host may add a path of its own in front, such as a gateway's.
      const tail = full.slice(-wanted.length);
      if (!wanted.length || tail.length !== wanted.length) continue;
      if (!wanted.every((w, i) => isVariable(w) || w === tail[i] || isVariable(tail[i]!))) continue;
      const fixed = wanted.filter((w, i) => w === tail[i]).length;
      if (!fixed) continue;
      const score = fixed * 100 + wanted.length - (full.length - wanted.length) * 10;
      if (!best || score > best.score) best = { op, score };
    }
  }
  return best?.op ?? null;
}

/** /users/123 with the operation's /users/{userId}: the part becomes a variable that keeps 123 as its value. */
export function nameSpecPath(parsed: ParsedCurl, operation: string): ParsedCurl {
  const wanted = segments(operation.split(" ")[1] ?? "");
  const template = parsed.path_template || parsed.endpoint || "";
  const own = template.split("/");
  const offset = own.length - wanted.length;
  if (offset < 0) return parsed;
  const values: Record<string, string> = { ...parsed.test_design?.pathValues };
  const names = new Set((parsed.path_parameters ?? []).map(String));
  let changed = false;
  wanted.forEach((segment, i) => {
    const name = /^\{([\w.-]+)\}$/.exec(segment)?.[1]?.replace(/\W/g, "_");
    const given = own[offset + i];
    if (!name || !given || isVariable(given) || names.has(name)) return;
    names.add(name);
    try {
      values[name] = decodeURIComponent(given);
    } catch {
      values[name] = given;
    }
    own[offset + i] = `{${name}}`;
    changed = true;
  });
  if (!changed) return parsed;
  return {
    ...parsed,
    path_template: own.join("/"),
    path_parameters: [...names],
    test_design: { ...parsed.test_design, pathValues: values },
  };
}

const fieldsOf = (rules: SpecRules): FieldRule[] => {
  const outside = rules.fields.filter((f) => !/^(\/|$)/.test(f.place));
  const variant = rules.variants?.[rules.variant ?? 0];
  return variant ? [...outside, ...variant.fields] : rules.fields;
};

/** Header names are the same in any case. */
export const placeKey = (place: Place): Place =>
  place.startsWith("header ") ? place.toLowerCase() : place;

export const ruleFor = (rules: SpecRules | undefined, place: string): FieldRule | undefined =>
  rules &&
  fieldsOf(rules).find(
    (f) => placeKey(f.place) === placeKey(place.replace(/\/\d+(?=\/|$)/g, "/0"))
  );

/**
 * The request's case table with what the spec says filled in: values that should work and should be rejected,
 * required fields, and the access and unknown-ID rows its statuses speak of. The user's own edits stay.
 */
export function specCases(parsed: ParsedCurl): CaseTable {
  const design = parsed.test_design;
  const rules = design?.spec;
  const table = design?.cases ?? EMPTY_TABLE;
  if (!rules) return table;
  const places = new Map(listPlaces(parsed).map((p) => [placeKey(p.place), p]));
  const fields = [...table.fields];
  const notFound =
    rules.statuses.includes("404") && !["400", "422"].some((s) => rules.statuses.includes(s));
  for (const rule of fieldsOf(rules)) {
    const info: PlaceInfo | undefined = places.get(placeKey(rule.place));
    // A whole body, a type the request doesn't send, or a value whose spelling the rule can't know.
    if (rule.place === "" || !info || info.secret) continue;
    if (info.kind === "header" && /^(content-type|accept)$/i.test(info.label)) continue;
    const at = fields.findIndex((f) => f.place === info.place);
    const given = fields[at] ?? { place: info.place, good: [], bad: [] };
    let next = withRule(given, info.alwaysSent ? { ...rule, required: false } : rule, info);
    // An ID inside the limits is no ID that exists, and one outside them is often just not found.
    if (info.kind === "path")
      next = {
        ...next,
        good: rule.enum ? next.good : given.good,
        bad: notFound
          ? next.bad.map((v) => (given.bad.includes(v) ? v : { ...v, expected: [404] }))
          : next.bad,
      };
    if (!next.required && !next.good.length && !next.bad.length) continue;
    if (at >= 0) fields[at] = next;
    else fields.push(next);
  }
  const { places: credentials } = requestCredentials(parsed);
  const says = (status: string) => rules.statuses.includes(status);
  const access = { ...table.access };
  if (credentials.length && says("401")) {
    access.none ??= { expected: [401] };
    access.wrong ??= { expected: [401] };
  }
  if (credentials.length && says("403"))
    access.other ??= { expected: [403], env: "OTHER_USER_TOKEN" };
  const known = new Set((table.unknownIds ?? []).map((u) => u.place));
  const unknownIds = [
    ...(table.unknownIds ?? []),
    ...(says("404")
      ? [...places.values()]
          .filter((p) => p.kind === "path" && !known.has(p.place) && JSON.parse(p.json))
          .map((p) => ({
            place: p.place,
            value: unknownId(JSON.parse(p.json) as string),
            expected: [404],
          }))
      : []),
  ];
  return {
    ...table,
    fields,
    ...(Object.keys(access).length > 0 && { access }),
    ...(unknownIds.length > 0 && { unknownIds }),
  };
}

/** An ID of the same shape that nothing should have. */
export function unknownId(value: string): string {
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value))
    return "ffffffff-ffff-4fff-8fff-ffffffffffff";
  if (/^\d+$/.test(value)) return "9".repeat(Math.max(value.length, 9));
  return `${value.replace(/[a-z0-9]+$/i, "")}no-such-id`;
}

// ── coverage ─────────────────────────────────────────────────────────────────

export interface CoverageRow {
  operation: string;
  /** The request that covers it, or null. */
  request: string | null;
  statuses: Array<{ status: string; covered: boolean }>;
}

/** Statuses a test can't cause at will. */
const NOT_ASKED = /^(429|5\d\d|5XX|1\d\d|default)$/i;

/** Which documented statuses have a case. `expected` lists the statuses a request's rows and its own test expect. */
export function coverage(
  operations: readonly SpecOperation[],
  requests: ReadonlyArray<{ name: string; parsed: ParsedCurl; expected: readonly number[] }>
): CoverageRow[] {
  const matched = requests.map((r) => ({ ...r, op: matchOperation(r.parsed, operations) }));
  return operations.map((op) => {
    const own = matched.filter((r) => r.op === op);
    const expected = new Set(own.flatMap((r) => r.expected));
    return {
      operation: op.rules.operation,
      request: own[0]?.name ?? null,
      statuses: op.rules.statuses
        .filter((s) => !NOT_ASKED.test(s))
        .map((status) => ({
          status,
          covered: /XX$/i.test(status)
            ? [...expected].some((e) => String(e)[0] === status[0])
            : expected.has(Number(status)),
        })),
    };
  });
}

// ── bodies of several kinds ──────────────────────────────────────────────────

const SAMPLES: Record<string, string> = {
  string: '"text"',
  integer: "1",
  number: "1",
  boolean: "true",
  array: "[]",
};

/** The smallest body of one kind: its required fields, with this request's own values where they are the same. */
function variantBody(parsed: ParsedCurl, fields: readonly FieldRule[]): string {
  const own = new Map(listPlaces(parsed).map((p) => [p.place, p]));
  const under = (place: string) =>
    fields.filter((f) => {
      const rest = f.place.slice(place.length);
      return f.place.startsWith(`${place}/`) && !rest.slice(1).includes("/");
    });
  const value = (rule: FieldRule): string => {
    const here = own.get(rule.place);
    const allowed = !rule.enum || (!!here && rule.enum.includes(here.json));
    const plain = rule.type !== "object" && rule.type !== "array";
    const type = here && { text: "string", number: "number", bool: "boolean" }[here.type as string];
    // A row's body is written into the code as it is, so it takes no secret along.
    if (
      here &&
      !here.secret &&
      plain &&
      allowed &&
      (!rule.type || rule.type.replace("integer", "number") === type)
    )
      return here.json;
    if (rule.type === "object" || (!rule.type && under(rule.place).length))
      return object(rule.place);
    return rule.example ?? rule.enum?.[0] ?? rule.min ?? SAMPLES[rule.type ?? "string"]!;
  };
  const object = (place: string): string =>
    `{${under(place)
      .filter((f) => f.required)
      .map((f) => `${JSON.stringify(pointerParts(f.place).pop())}: ${value(f)}`)
      .join(", ")}}`;
  return object("");
}

/** The other kinds of body the spec allows, as rows that should work. One that is there already stays as it is. */
export function withVariantRows(parsed: ParsedCurl): ParsedCurl {
  const design = parsed.test_design;
  const variants = design?.spec?.variants ?? [];
  const table = design?.cases ?? EMPTY_TABLE;
  const rows = variants.flatMap(({ name, fields }, i) => {
    const title = name || `kind ${i + 1}`;
    if (i === (design?.spec?.variant ?? 0) || table.pinned.some((r) => r.name === title)) return [];
    const set = [{ place: "", value: { json: variantBody(parsed, fields) } }];
    return [{ id: rowKey("good", set), name: title, group: "good" as const, set }];
  });
  return rows.length
    ? {
        ...parsed,
        test_design: { ...design, cases: { ...table, pinned: [...table.pinned, ...rows] } },
      }
    : parsed;
}
