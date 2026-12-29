/**
 * Java POJO classes (Lombok, with Jackson and/or JAXB annotations) for a request body, one public class
 * with nested static classes. A port of the 3.0 back end's PojoGenerator, so existing users get the same
 * classes; the schema it returns tells the test which builder methods and types to use.
 */
import { fieldIdentifier, sanitizeClassName, toCamelCase, toPascalCase } from "./java";
import {
  BodyObject,
  intValue,
  isObject,
  valueType,
  type BodyValue,
  type ExactNumber,
} from "./values";
import type { DataFormat } from "@/types/curl";

export const MAX_POJO_DEPTH = 10;

export class PojoError extends Error {}

export interface PojoFieldSchema {
  fieldName: string;
  /** Element type: String, Integer, Long, BigInteger, Double, BigDecimal, Boolean, Object, a nested class, or "?" (empty list). */
  type: string;
  isList: boolean;
  cls: PojoClassSchema | null;
}

export interface PojoClassSchema {
  className: string;
  /** Dotted path from the outer class, e.g. RequestBody.Address. */
  qualifiedName: string;
  fields: Map<string, PojoFieldSchema>;
}

export interface PojoResult {
  className: string;
  code: string;
  schema: PojoClassSchema;
}

/** Names an inner class must not take: they would shadow field types or the imported annotations. */
const SHADOWED_TYPES = new Set([
  "String",
  "Integer",
  "Long",
  "Double",
  "Boolean",
  "Object",
  "List",
  "Data",
  "Builder",
  "NoArgsConstructor",
  "AllArgsConstructor",
  "JsonProperty",
  "JsonInclude",
  "XmlRootElement",
  "XmlElement",
  "XmlAttribute",
  "XmlAccessType",
  "XmlAccessorType",
  "XmlSchema",
]);

const INT_MIN = -(2n ** 31n);
const INT_MAX = 2n ** 31n;
const LONG_MIN = -(2n ** 63n);
const LONG_MAX = 2n ** 63n;

/** Integer; Long beyond 32 bits; BigInteger beyond 64 bits. */
function intType(values: readonly BodyValue[]): string {
  const ints = values.map((v) => intValue(v as never));
  if (ints.some((v) => v < LONG_MIN || v >= LONG_MAX)) return "BigInteger";
  return ints.some((v) => v < INT_MIN || v >= INT_MAX) ? "Long" : "Integer";
}

/**
 * One object that stands for every item of a list: the union of their keys, each value widened to fit all
 * items, so a key only later items have still gets a field and `[{"price":10},{"price":9.99}]` gets a Double.
 */
function mergeItems(items: readonly BodyObject[]): BodyObject {
  const values = new Map<string, BodyValue[]>();
  for (const item of items)
    for (const [key, value] of item.entries) {
      const list = values.get(key);
      if (list) list.push(value);
      else values.set(key, [value]);
    }
  const out = new BodyObject();
  for (const [key, list] of values) out.set(key, mergeValues(list));
  return out;
}

/** The value whose type fits all of `values`; null (an Object field) when their kinds differ. */
function mergeValues(values: readonly BodyValue[]): BodyValue {
  const present = values.filter((v) => v !== null);
  if (present.length <= 1) return present[0] ?? null;
  const kinds = new Set(present.map(valueType));
  if (kinds.size === 1) {
    if (kinds.has("dict")) return mergeItems(present as BodyObject[]);
    if (kinds.has("list")) return (present as BodyValue[][]).flat();
    if (kinds.has("int")) {
      const size = (v: BodyValue) => {
        const n = intValue(v as never);
        return n < 0n ? -n : n;
      };
      return present.reduce((a, b) => (size(b) > size(a) ? b : a));
    }
    return present[0]!;
  }
  if ([...kinds].every((k) => k === "int" || k === "float" || k === "decimal")) {
    const decimal = present.find((v) => valueType(v) === "decimal");
    if (decimal) return decimal;
    // A Double would round an integer past 2^53, so such a mix becomes BigDecimal.
    const big = present.some((v) => {
      if (valueType(v) !== "int") return false;
      const n = intValue(v as never);
      return n >= 2n ** 53n || n <= -(2n ** 53n);
    });
    const float = present.find((v) => valueType(v) === "float") as ExactNumber | undefined;
    if (big && float) return { kind: "decimal", text: float.text };
    return float ?? null;
  }
  return null;
}

/** `text` escaped for a Java string literal inside an annotation. */
const annotationString = (text: string) =>
  text
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");

interface FieldInfo {
  key: string;
  fieldName: string;
  type: string;
  isList: boolean;
  innerCode: string | null;
  schema: PojoClassSchema | null;
  isAttribute: boolean;
  isText: boolean;
}

const SIMPLE_TYPES: Record<string, string> = {
  bool: "Boolean",
  float: "Double",
  decimal: "BigDecimal",
  str: "String",
};

export interface PojoOptions {
  format: DataFormat;
  className: string;
  /** XML root element name (the parsed root tag); empty means the class name in camelCase. */
  xmlRoot?: string;
  /** "javax" for Java 8, else "jakarta". */
  jaxbPackage?: "javax" | "jakarta";
  maxDepth?: number;
  /** Keep the body's order of fields: Jackson puts renamed ones last otherwise. */
  ordered?: boolean;
}

export function generatePojo(data: BodyValue, opts: PojoOptions): PojoResult {
  if (!isObject(data)) throw new PojoError("Data must be a JSON/XML object (dictionary)");
  const format = opts.format;
  const jaxb = opts.jaxbPackage === "javax" ? "javax" : "jakarta";
  const maxDepth = opts.maxDepth ?? MAX_POJO_DEPTH;
  const json = format === "json" || format === "both";
  const xml = format === "xml" || format === "both";

  function uniqueClassName(
    base: string,
    enclosing: readonly string[],
    siblings: Set<string>
  ): string {
    const name = sanitizeClassName(base || "Item");
    const taken = new Set([...enclosing, ...siblings, ...SHADOWED_TYPES]);
    let candidate = name;
    for (let n = 2; taken.has(candidate); n++) candidate = `${name}${n}`;
    siblings.add(candidate);
    return candidate;
  }

  function analyzeField(
    key: string,
    value: BodyValue,
    depth: number,
    indent: string,
    enclosing: readonly string[],
    usedFields: Set<string>,
    usedClasses: Set<string>
  ): FieldInfo {
    const isAttribute = key.startsWith("@");
    const isText = key === "_text";
    const cleanKey = isText ? "value" : isAttribute ? key.slice(1) : key;
    const info: FieldInfo = {
      key,
      fieldName: fieldIdentifier(cleanKey, usedFields),
      type: "Object",
      isList: false,
      innerCode: null,
      schema: null,
      isAttribute,
      isText,
    };
    const nested = (item: BodyObject, base: string) => {
      const name = uniqueClassName(base, enclosing, usedClasses);
      const built = generateClass(item, name, depth, false, indent, enclosing);
      info.type = name;
      info.innerCode = built.code;
      info.schema = built.schema;
    };
    if (Array.isArray(value)) {
      info.isList = true;
      const first = value[0];
      if (first === undefined) info.type = "?";
      else {
        const kind = valueType(first);
        if (!value.every((item) => valueType(item) === kind)) info.type = "Object";
        else if (kind === "dict") {
          let base = toPascalCase(info.fieldName);
          if (base.endsWith("s")) base = base.slice(0, -1);
          nested(mergeItems(value as BodyObject[]), base);
        } else if (kind === "int") info.type = intType(value);
        else info.type = SIMPLE_TYPES[kind] ?? "Object";
      }
    } else if (isObject(value)) nested(value, toPascalCase(info.fieldName));
    else if (value !== null) {
      const kind = valueType(value);
      info.type = kind === "int" ? intType([value]) : (SIMPLE_TYPES[kind] ?? "Object");
    }
    return info;
  }

  function fieldAnnotations(field: FieldInfo, indent: string): string[] {
    const out: string[] = [];
    if (json) {
      const jsonKey = field.isText ? "value" : field.isAttribute ? field.key.slice(1) : field.key;
      if (field.fieldName !== jsonKey || field.key.includes("@") || field.key.includes("_text"))
        out.push(`${indent}@JsonProperty("${annotationString(jsonKey)}")`);
      else out.push(`${indent}@JsonProperty`);
    }
    if (xml) {
      if (field.isAttribute)
        out.push(`${indent}@XmlAttribute(name = "${annotationString(field.key.slice(1))}")`);
      else if (field.isText) out.push(`${indent}@XmlElement(name = "value")`);
      else out.push(`${indent}@XmlElement(name = "${annotationString(field.key)}")`);
    }
    return out;
  }

  function imports(fields: FieldInfo[], inner: string[]): string[] {
    const out = [
      "import lombok.Data;",
      "import lombok.Builder;",
      "import lombok.NoArgsConstructor;",
      "import lombok.AllArgsConstructor;",
    ];
    if (fields.some((f) => f.isList) || inner.length) out.push("import java.util.List;");
    const all = `${inner.join("\n")}\n${fields.map((f) => f.type).join("\n")}`;
    for (const big of ["BigInteger", "BigDecimal"])
      if (new RegExp(`\\b${big}\\b`).test(all)) out.push(`import java.math.${big};`);
    if (json)
      out.push(
        "import com.fasterxml.jackson.annotation.JsonProperty;",
        "import com.fasterxml.jackson.annotation.JsonInclude;"
      );
    if (xml) {
      const pkg = `${jaxb}.xml.bind.annotation`;
      out.push(
        `import ${pkg}.XmlRootElement;`,
        `import ${pkg}.XmlElement;`,
        `import ${pkg}.XmlAttribute;`,
        `import ${pkg}.XmlAccessType;`,
        `import ${pkg}.XmlAccessorType;`
      );
    }
    return out;
  }

  function generateClass(
    data: BodyObject,
    rawName: string,
    depth: number,
    isMain: boolean,
    indent: string,
    enclosing: readonly string[]
  ): { code: string; schema: PojoClassSchema } {
    if (depth > maxDepth) throw new PojoError(`Maximum nesting depth (${maxDepth}) exceeded`);
    const className = sanitizeClassName(rawName);
    const path = [...enclosing, className];
    const schema: PojoClassSchema = { className, qualifiedName: path.join("."), fields: new Map() };
    const fields: FieldInfo[] = [];
    const inner: string[] = [];
    const usedFields = new Set<string>();
    const usedClasses = new Set<string>();
    for (const [key, value] of data.entries) {
      const info = analyzeField(
        key,
        value,
        depth + 1,
        `${indent}    `,
        path,
        usedFields,
        usedClasses
      );
      fields.push(info);
      schema.fields.set(key, {
        fieldName: info.fieldName,
        type: info.type,
        isList: info.isList,
        cls: info.schema,
      });
      if (info.innerCode) inner.push(info.innerCode);
    }

    const lines: string[] = [];
    if (isMain) lines.push(...imports(fields, inner), "");
    lines.push(`${indent}@Data`, `${indent}@Builder`, `${indent}@NoArgsConstructor`);
    // With no fields both annotations would declare the same no-argument constructor ({"variables": {}}).
    if (fields.length) lines.push(`${indent}@AllArgsConstructor`);
    if (json) lines.push(`${indent}@JsonInclude(JsonInclude.Include.NON_NULL)`);
    const keys = [...schema.fields.keys()];
    if (opts.ordered && keys.some((key) => schema.fields.get(key)!.fieldName !== key))
      lines.push(
        `${indent}@JsonPropertyOrder({${keys.map((key) => `"${annotationString(key)}"`).join(", ")}})`
      );
    if (xml) {
      if (isMain)
        lines.push(
          `${indent}@XmlRootElement(name = "${annotationString(opts.xmlRoot || toCamelCase(className))}")`
        );
      lines.push(`${indent}@XmlAccessorType(XmlAccessType.FIELD)`);
    }
    lines.push(`${indent}public ${isMain ? "" : "static "}class ${className} {`, "");
    const fieldIndent = `${indent}    `;
    for (const field of fields) {
      const type = field.isList ? `List<${field.type}>` : field.type;
      lines.push(
        ...fieldAnnotations(field, fieldIndent),
        `${fieldIndent}private ${type} ${field.fieldName};`,
        ""
      );
    }
    for (const code of inner) lines.push("", code, "");
    lines.push(`${indent}}`);
    return { code: lines.join("\n"), schema };
  }

  const { code, schema } = generateClass(data, opts.className, 0, true, "", []);
  return { className: schema.className, code, schema };
}

const FORMAT_LABEL: Record<DataFormat, string> = { json: "JSON", xml: "XML", both: "JSON + XML" };

/** The POJO file as shown in the result panel and downloaded, with the 3.0 header. */
export function formatPojoOutput(classes: Record<string, string>, format: DataFormat): string {
  const names = Object.keys(classes);
  if (!names.length) return "";
  const lines = [
    "// ============================================",
    `// Generated POJO Class with Inner Classes (${FORMAT_LABEL[format]})`,
    "// ============================================",
    "",
  ];
  for (const name of names) lines.push(`// ========== ${name}.java ==========`, classes[name]!, "");
  return lines.join("\n");
}
