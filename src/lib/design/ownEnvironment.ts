/** What this suite knows about the variables of a collection, to read a new version of that collection with. */
import type { SuiteDesign } from "@/types/design";
import type { PostmanEnvironment } from "@/types/import";
import { settingName } from "./importDesign";

const VARIABLE = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** The values that "http://{{host}}:{{port}}" has for this host. What path the last one held goes with it. */
function hostValues(base: string, template: string, path: string): Array<[string, string]> {
  const names: string[] = [];
  const pattern = template
    .split(/(\{\{[^{}]+\}\})/)
    .map((part) => {
      const name = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(part)?.[1];
      if (name) names.push(name);
      return name ? "(.+?)" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  const found = new RegExp(`^${pattern}$`, "i").exec(base);
  if (!found) return [];
  const last = names.length - 1;
  return names.map((name, i) => [
    name,
    found[i + 1]! + (i === last && /\}\}$/.test(template) ? path : ""),
  ]);
}

/** `text` is the collection: it says how the variables are spelled that are settings here. */
export function ownEnvironment(suite: SuiteDesign, text: string): PostmanEnvironment {
  const column = suite.environments[0]?.values ?? {};
  const values = new Map<string, string>();
  for (const [, name] of text.matchAll(VARIABLE)) {
    const value = column[settingName(name!)];
    if (value) values.set(name!, value);
  }
  for (const [base, host] of Object.entries(suite.hosts))
    if (host.variable && !base.includes("{{"))
      for (const [name, value] of hostValues(base, host.variable, host.path ?? ""))
        if (!values.has(name) || column[settingName(name)] === values.get(name))
          values.set(name, value);
  return { name: "", values: [...values].map(([key, value]) => ({ key, value })) };
}
