/** What this suite knows about the variables of a collection, to read a new version of that collection with. */
import type { BatchItem } from "@/types/batch";
import type { Environment, SuiteDesign } from "@/types/design";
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
 * The values this suite can have read the collection with, the likeliest first: those of an environment that came with
 * it, which win over the collection's own; none but the collection's own; those that came with another one, since a copy
 * of a collection has an id of its own. Which it was shows in how well the requests fit.
 */
export function ownEnvironments(
  { items, suite }: { items: readonly BatchItem[]; suite: SuiteDesign },
  collection: PostmanCollection
): PostmanEnvironment[] {
  const own = variablesFromList(collection.variable);
  const id = collectionId(collection);
  const bases = new Set(items.map((i) => i.parsed.base_url));
  // Those that requests still go to come first.
  const hosts = Object.entries(suite.hosts).sort(
    ([a], [b]) => Number(bases.has(b)) - Number(bases.has(a))
  );
  const settings = new Set(hosts.map(([, host]) => host.name));
  const names = [
    ...new Set([...JSON.stringify(collection).matchAll(VARIABLE)].map(([, name]) => name!)),
  ];
  const made = (from: string | null, over: boolean, at?: Environment): PostmanEnvironment => {
    const theirs = hosts.filter(
      ([base, host]) =>
        from !== null &&
        host.variable &&
        !base.includes("{{") &&
        (!host.from || host.from.includes(from))
    );
    const column =
      at ??
      suite.environments.find((e) => theirs.some(([base, host]) => e.values[host.name] === base)) ??
      suite.environments[0];
    const values = new Map<string, string>();
    for (const name of names) {
      const setting = settingName(name);
      const value = column?.values[setting];
      if (value && !settings.has(setting) && (over || !own[name])) values.set(name, value);
    }
    const known = new Set<string>();
    for (const [base, host] of theirs.filter(([, h]) => !h.ownValue))
      for (const [name, value] of hostValues(base, host.variable!, host.path ?? "")) {
        if (!known.has(name)) values.set(name, value);
        known.add(name);
      }
    return { name: "", values: [...values].map(([key, value]) => ({ key, value })) };
  };
  const ids = [...new Set(hosts.flatMap(([, host]) => host.from ?? []))];
  // Which column is this collection's shows in how well it fits, too.
  if (ids.includes(id))
    return [
      made(id, true),
      ...suite.environments.slice(0, 5).map((at) => made(id, true, at)),
      made(null, false),
    ];
  return [made(null, false), made(null, true), ...ids.map((other) => made(other, true))];
}
