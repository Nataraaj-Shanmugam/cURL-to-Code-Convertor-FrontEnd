/**
 * A small XML reader for request bodies, so POJO generation works without DOMParser (which a web worker lacks).
 * It reads elements, attributes, text, CDATA and character references, and skips comments, processing
 * instructions and the DOCTYPE. It gives the same tree Python's ElementTree gave the 3.0 back end, in the
 * shape its POJO generator used: attributes as "@name", text beside attributes or children as "_text".
 */
import { BodyObject, exactFloat, type BodyValue } from "./values";

export interface XmlElement {
  tag: string;
  attrs: Array<[string, string]>;
  /** Text before the first child (ElementTree's element.text). */
  text: string;
  children: XmlElement[];
  /** True when the element or one of its attributes is in a namespace. */
  namespaced: boolean;
}

export class XmlSyntaxError extends Error {}

const NAME = /^[A-Za-z_:\u00C0-\uFFFF][\w.:\u00B7\u00C0-\uFFFF-]*/;
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);?/g, (m, ref: string) => {
    if (!m.endsWith(";")) throw new XmlSyntaxError(`Bad entity reference ${m}`);
    if (ref.startsWith("#")) {
      const code = ref[1] === "x" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (!Number.isFinite(code) || code > 0x10ffff)
        throw new XmlSyntaxError(`Bad character reference ${m}`);
      return String.fromCodePoint(code);
    }
    const entity = ENTITIES[ref];
    if (entity === undefined) throw new XmlSyntaxError(`Undefined entity ${m}`);
    return entity;
  });
}

export function parseXml(source: string): XmlElement {
  let i = 0;
  const text = source;
  const fail = (msg: string): never => {
    throw new XmlSyntaxError(`${msg} at position ${i}`);
  };
  const skipMisc = () => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i]!)) i++;
      if (text.startsWith("<?", i)) {
        const end = text.indexOf("?>", i);
        if (end < 0) fail("Unclosed processing instruction");
        i = end + 2;
      } else if (text.startsWith("<!--", i)) {
        const end = text.indexOf("-->", i);
        if (end < 0) fail("Unclosed comment");
        i = end + 3;
      } else if (text.startsWith("<!DOCTYPE", i)) {
        let depth = 0;
        for (; i < text.length; i++) {
          if (text[i] === "[") depth++;
          else if (text[i] === "]") depth--;
          else if (text[i] === ">" && depth === 0) break;
        }
        if (i >= text.length) fail("Unclosed DOCTYPE");
        i++;
      } else return;
    }
  };
  const name = (): string => {
    const m = NAME.exec(text.slice(i, i + 1024));
    if (!m) return fail("Expected a name");
    i += m[0].length;
    return m[0];
  };
  /** defaultNs: whether a non-empty default namespace (xmlns="...") is in scope. */
  const element = (defaultNs: boolean, depth: number): XmlElement => {
    if (depth > 2000) fail("Too deeply nested");
    i++; // <
    const tag = name();
    const attrs: Array<[string, string]> = [];
    let ns = defaultNs;
    let namespaced = tag.includes(":");
    const seen = new Set<string>();
    for (;;) {
      const before = i;
      while (i < text.length && /\s/.test(text[i]!)) i++;
      if (text.startsWith("/>", i) || text[i] === ">") break;
      if (i === before) fail("Expected whitespace");
      const attr = name();
      while (/\s/.test(text[i] ?? "")) i++;
      if (text[i] !== "=") fail("Expected =");
      i++;
      while (/\s/.test(text[i] ?? "")) i++;
      const quote = text[i];
      if (quote !== '"' && quote !== "'") return fail("Expected a quoted value");
      const end = text.indexOf(quote, i + 1);
      if (end < 0) fail("Unclosed attribute value");
      const raw = text.slice(i + 1, end);
      if (raw.includes("<")) fail("< in attribute value");
      i = end + 1;
      if (seen.has(attr)) fail(`Duplicate attribute ${attr}`);
      seen.add(attr);
      const value = decodeEntities(raw).replace(/[\t\n\r]/g, " ");
      if (attr === "xmlns") ns = value !== "";
      else if (attr.startsWith("xmlns:")) continue;
      else {
        if (attr.includes(":")) namespaced = true;
        attrs.push([attr, value]);
      }
    }
    namespaced = namespaced || ns;
    const node: XmlElement = { tag, attrs, text: "", children: [], namespaced };
    if (text.startsWith("/>", i)) {
      i += 2;
      return node;
    }
    i++; // >
    let buffer = "";
    for (;;) {
      if (i >= text.length) fail(`Unclosed element <${tag}>`);
      if (text.startsWith("</", i)) {
        i += 2;
        const closing = name();
        if (closing !== tag) fail(`Mismatched </${closing}> for <${tag}>`);
        while (/\s/.test(text[i] ?? "")) i++;
        if (text[i] !== ">") fail("Expected >");
        i++;
        if (!node.children.length) node.text = buffer;
        return node;
      }
      if (text.startsWith("<!--", i)) {
        const end = text.indexOf("-->", i);
        if (end < 0) fail("Unclosed comment");
        i = end + 3;
      } else if (text.startsWith("<![CDATA[", i)) {
        const end = text.indexOf("]]>", i);
        if (end < 0) fail("Unclosed CDATA");
        if (!node.children.length) buffer += text.slice(i + 9, end);
        i = end + 3;
      } else if (text.startsWith("<?", i)) {
        const end = text.indexOf("?>", i);
        if (end < 0) fail("Unclosed processing instruction");
        i = end + 2;
      } else if (text[i] === "<") {
        if (!node.children.length) node.text = buffer;
        node.children.push(element(ns, depth + 1));
      } else {
        const end = text.indexOf("<", i);
        const chunk = text.slice(i, end < 0 ? text.length : end);
        if (!node.children.length) buffer += decodeEntities(chunk);
        else decodeEntities(chunk);
        i += chunk.length;
      }
    }
  };
  skipMisc();
  if (text[i] !== "<") fail("No root element");
  const root = element(false, 0);
  skipMisc();
  if (i !== text.length) fail("Content after the root element");
  return root;
}

/** True when any element or attribute of the tree is in a namespace (a JAXB POJO would drop it). */
export function usesNamespaces(root: XmlElement): boolean {
  const stack = [root];
  while (stack.length) {
    const el = stack.pop()!;
    if (el.namespaced) return true;
    stack.push(...el.children);
  }
  return false;
}

const DIGITS = /^\d+$/;

/** A text value as the 3.0 back end typed it: boolean, integer, float/decimal, else the string. */
export function parseXmlValue(text: string): BodyValue {
  const lower = text.toLowerCase();
  if (lower === "true" || lower === "false") return lower === "true";
  if (DIGITS.test(text) || (text.startsWith("-") && DIGITS.test(text.slice(1))))
    return { kind: "int", text };
  if (text.includes(".") || lower.includes("e")) {
    const n = exactFloat(text);
    if (n) return n;
  }
  return text;
}

/** ElementTree element -> the POJO generator's dict (a leaf with only text becomes its value). */
export function xmlToValue(el: XmlElement): BodyValue {
  const text = el.text.trim();
  if (!el.children.length && !el.attrs.length) return text ? parseXmlValue(text) : null;
  const obj = new BodyObject();
  for (const [name, value] of el.attrs) obj.set(`@${name}`, value);
  if (text) obj.set("_text", parseXmlValue(text));
  const byTag = new Map<string, BodyValue[]>();
  for (const child of el.children) {
    const list = byTag.get(child.tag) ?? [];
    list.push(xmlToValue(child));
    byTag.set(child.tag, list);
  }
  for (const [tag, list] of byTag) obj.set(tag, list.length === 1 ? list[0]! : list);
  return obj;
}
