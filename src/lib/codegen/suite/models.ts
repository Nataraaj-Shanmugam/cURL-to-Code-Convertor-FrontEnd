/** Request bodies as Java classes (Lombok) in models/, and the builder calls that fill them. REST Assured only. */
import type { TargetFile } from "../targets/info";
import { pointerKey, type BodyHole } from "../bodyText";
import type { Val } from "../model";
import { generatePojo, MAX_POJO_DEPTH, type PojoClassSchema, type PojoResult } from "../pojo";
import { BodyObject, intValue, isNumber, isObject, type BodyValue } from "../values";
import type { PlanBody } from "./plan";

type JsonBody = Extract<PlanBody, { kind: "json" }>;

/** A bigger body is easier to read as text than as a builder of a few hundred lines. */
const MAX_VALUES = 400;
/** Java takes at most 255 parameters, and the class has a constructor with every field. */
const MAX_FIELDS = 250;

export interface ModelWriter {
  text: (text: string) => string;
  /** A value that is only known when the test runs. */
  hole: (value: Val, as: "text" | "json") => string;
}

/** Why a body can't be a class that writes the same JSON, or null. */
function reason(body: JsonBody): string | null {
  if (!isObject(body.value)) return "it isn't a JSON object";
  if (body.holes.size !== body.pieces.filter((p) => typeof p !== "string").length)
    return "it has a value inside a longer text";
  let count = 0;
  let nulls = false;
  let gaps = false;
  let why: string | null = null;
  const walk = (value: BodyValue, depth: number): void => {
    count++;
    if (value === null) nulls = true;
    if (depth > MAX_POJO_DEPTH) why ??= `it is nested more than ${MAX_POJO_DEPTH} levels deep`;
    if (isObject(value)) {
      if (value.entries.size > MAX_FIELDS)
        why ??= `it has more than ${MAX_FIELDS} fields side by side`;
      for (const [key, item] of value.entries) {
        if (!key || key.startsWith("@") || key === "_text")
          why ??= `a class can't keep the name ${key || '""'}`;
        walk(item, depth + 1);
      }
    } else if (Array.isArray(value)) {
      const objects = value.filter(isObject);
      if (value.some((v) => Array.isArray(v) || (isObject(v) && objects.length < value.length)))
        why ??= "it has a list of lists, or of values that aren't alike";
      const keys = new Set(objects.flatMap((o) => [...o.entries.keys()]));
      if (objects.some((o) => o.entries.size < keys.size)) gaps = true;
      value.forEach((v) => walk(v, depth));
    }
  };
  walk(body.value, 0);
  if (why) return why;
  if (nulls && gaps) return "it sends null for one field and leaves out another";
  return count > MAX_VALUES ? "it is too long for a builder" : null;
}

const NUMBER = (text: string, kind: "int" | "decimal"): BodyValue => ({ kind, text });

/** The body as the class generator should see it: no decimal loses a digit, and a number set at run time has room. */
function typed(value: BodyValue, holes: ReadonlyMap<string, BodyHole<Val>>, at: string): BodyValue {
  const hole = holes.get(at);
  if (hole?.encoding === "raw") {
    // What an earlier answer gave can be any JSON.
    if (hole.value.some((p) => typeof p !== "string" && p.from?.kind === "capture")) return null;
    return isNumber(value) && value.kind === "int"
      ? NUMBER(String(2n ** 40n), "int")
      : isNumber(value)
        ? NUMBER(value.text, "decimal")
        : null;
  }
  if (isObject(value)) {
    const out = new BodyObject();
    for (const [key, item] of value.entries)
      out.set(key, typed(item, holes, `${at}/${pointerKey(key)}`));
    return out;
  }
  if (Array.isArray(value)) return value.map((v, i) => typed(v, holes, `${at}/${i}`));
  return isNumber(value) && value.kind !== "int" ? NUMBER(value.text, "decimal") : value;
}

export class Models {
  private readonly byShape = new Map<string, PojoResult>();
  private readonly names = new Set<string>();
  readonly notes: string[] = [];

  constructor(
    private readonly pkg: string,
    private readonly write: ModelWriter
  ) {}

  /** The builder of a request's body, or null when a class can't write the same JSON. */
  build(request: { title: string; name: string }, body: JsonBody): string | null {
    const why = reason(body);
    if (why) {
      const note = `${request.title}: its body stays text, because ${why}.`;
      if (!this.notes.includes(note)) this.notes.push(note);
      return null;
    }
    const model = this.model(request.name, typed(body.value, body.holes, "") as BodyObject);
    return this.builder(model.schema, body.value as BodyObject, body.holes, "").join("\n");
  }

  files(): TargetFile[] {
    return [...this.byShape.values()].map((m) => ({
      tab: `model-${m.className}`,
      label: `models/${m.className}.java`,
      name: `${m.className}.java`,
      path: `src/test/java/${this.pkg.replace(/\./g, "/")}/${m.className}.java`,
      language: "java",
      content: `package ${this.pkg};\n\n${m.code
        .replace(/\n{3,}/g, "\n\n")
        .replace(/\{\n\n/g, "{\n")
        .replace(/\n\n(\s*\})/g, "\n$1")}\n`,
    }));
  }

  /** The full names of the classes made so far. */
  get imports(): string[] {
    return [...this.byShape.values()].map((m) => `${this.pkg}.${m.className}`);
  }

  /** One class for every request whose body has the same shape. */
  private model(name: string, value: BodyObject): PojoResult {
    const make = (className: string): PojoResult => {
      const made = generatePojo(value, { format: "json", className, ordered: true });
      let code = made.code;
      // Jackson leaves a null out unless told to send it.
      if (hasNull(value)) code = code.replace(/Include\.NON_NULL/g, "Include.ALWAYS");
      if (code.includes("@JsonPropertyOrder("))
        code = code.replace(/^(import .*)\.JsonInclude;$/m, "$&\n$1.JsonPropertyOrder;");
      return { ...made, code };
    };
    const shape = make("Shape").code;
    const known = this.byShape.get(shape);
    if (known) return known;
    const base = `${name.charAt(0).toUpperCase()}${name.slice(1).replace(/Body$/, "")}Body`;
    let className = base;
    for (let n = 2; this.names.has(className.toLowerCase()); n++) className = `${base}${n}`;
    this.names.add(className.toLowerCase());
    const made = make(className);
    this.byShape.set(shape, made);
    return made;
  }

  private builder(
    node: PojoClassSchema,
    data: BodyObject,
    holes: JsonBody["holes"],
    at: string
  ): string[] {
    const I = "    ";
    const out = [`${node.qualifiedName}.builder()`];
    for (const [key, value] of data.entries) {
      const field = node.fields.get(key)!;
      const here = `${at}/${pointerKey(key)}`;
      const nested = (item: BodyValue, where: string) =>
        this.builder(field.cls!, item as BodyObject, holes, where);
      if (field.isList && Array.isArray(value)) {
        const items = value.map((v, i) =>
          field.cls
            ? nested(v, `${here}/${i}`)
                .flatMap((l) => l.split("\n"))
                .map((l) => `${I}${I}${l}`)
                .join("\n")
            : this.value(v, field.type, holes.get(`${here}/${i}`))
        );
        // A lone null would be read as "no list at all".
        const list = items.length === 1 && items[0] === "null" ? "(Object) null" : null;
        out.push(
          field.cls && items.length
            ? `${I}.${field.fieldName}(Arrays.asList(\n${items.join(",\n")}))`
            : `${I}.${field.fieldName}(Arrays.asList(${list ?? items.join(", ")}))`
        );
      } else if (field.cls)
        out.push(
          `${I}.${field.fieldName}(${nested(value, here)
            .flatMap((l) => l.split("\n"))
            .map((l, i) => (i ? `${I}${l}` : l))
            .join("\n")})`
        );
      else out.push(`${I}.${field.fieldName}(${this.value(value, field.type, holes.get(here))})`);
    }
    out.push(`${I}.build()`);
    return out;
  }

  private value(value: BodyValue, type: string, hole: BodyHole<Val> | undefined): string {
    if (hole && hole.encoding !== "raw") return this.write.hole(hole.value, "text");
    if (hole) {
      const text = this.write.hole(hole.value, "json");
      return type === "Long"
        ? `Long.valueOf(${text})`
        : type === "BigDecimal" || type === "BigInteger"
          ? `new ${type}(${text})`
          : `Json.parse(${text})`;
    }
    if (value === null || typeof value === "boolean") return String(value);
    if (typeof value === "string") return this.write.text(value);
    if (!isNumber(value)) return "Arrays.asList()";
    if (value.kind !== "int" || type === "BigDecimal") return `new BigDecimal("${value.text}")`;
    const n = intValue(value);
    if (type === "BigInteger" || n < -(2n ** 63n) || n >= 2n ** 63n)
      return `new BigInteger("${n}")`;
    return type === "Long" || n < -(2n ** 31n) || n >= 2n ** 31n ? `${n}L` : String(n);
  }
}

const hasNull = (value: BodyValue): boolean =>
  value === null ||
  (isObject(value) && [...value.entries.values()].some(hasNull)) ||
  (Array.isArray(value) && value.some(hasNull));
