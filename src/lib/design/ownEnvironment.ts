/** What this suite knows about the variables of a collection, to read a new version of that collection with. */
import type { SuiteDesign } from "@/types/design";
import type { PostmanCollection, PostmanEnvironment } from "@/types/import";
import { collectionId, variablesFromList } from "@/lib/parsers/postmanParser";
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

/**
 * The collection's own variables stand, unless an environment gave this suite another host for them. The ones it only
 * names, {{email}}, get the value of the setting that goes by that name here.
 */
export function ownEnvironment(
  suite: SuiteDesign,
  collection: PostmanCollection
): PostmanEnvironment {
  const column = suite.environments[0]?.values ?? {};
  const own = variablesFromList(collection.variable);
  const id = collectionId(collection);
  const hosts = new Set(Object.values(suite.hosts).map((h) => h.name));
  const values = new Map<string, string>();
  for (const [, name] of JSON.stringify(collection).matchAll(VARIABLE)) {
    const setting = settingName(name!);
    if (!own[name!] && !hosts.has(setting) && column[setting]) values.set(name!, column[setting]);
  }
  const known = new Set<string>();
  for (const [base, host] of Object.entries(suite.hosts)) {
    if (!host.variable || base.includes("{{") || (host.from && !host.from.includes(id))) continue;
    for (const [name, value] of hostValues(base, host.variable, host.path ?? "")) {
      if (!known.has(name)) values.set(name, value);
      known.add(name);
    }
  }
  return { name: "", values: [...values].map(([key, value]) => ({ key, value })) };
}
