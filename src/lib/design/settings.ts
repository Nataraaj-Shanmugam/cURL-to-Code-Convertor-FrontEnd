/** The settings and secrets of a whole suite: what the environments table lists. */
import { isSystemName } from "@/lib/codegen/model";
import type { BatchItem } from "@/types/batch";
import type { SuiteDesign } from "@/types/design";
import { hostSettings, isOpenHost } from "@/lib/codegen/hosts";
import { nameSecrets } from "./secretNames";
import { listPlaces } from "./places";
import { plainText } from "./sources";

export interface SettingRow {
  name: string;
  /** The value the tests use when nothing sets it; null when it has to be set. */
  value: string | null;
  /** The host it holds, for a host's row. */
  host?: string;
  /** Requests that use it. */
  used: string[];
}

export function suiteSettings(items: readonly BatchItem[], suite: SuiteDesign): SettingRow[] {
  const rows = new Map<string, SettingRow>();
  const used = (name: string, value: string | null, item: BatchItem, host?: string) => {
    const row = rows.get(name);
    if (row) {
      if (!row.used.includes(item.name)) row.used.push(item.name);
    } else rows.set(name, { name, value, used: [item.name], ...(host !== undefined && { host }) });
  };
  const hosts = hostSettings(
    items.map((i) => i.parsed.base_url || ""),
    suite.hosts
  );
  for (const item of items) {
    const host = item.parsed.base_url || "";
    const open = isOpenHost(host) || suite.hosts[host]?.required;
    if (host) used(hosts.get(host)!, open ? null : host, item, host);
  }
  for (const item of items) {
    const sources = Object.entries(item.parsed.test_design?.sources ?? {});
    if (!sources.some(([, s]) => s.kind === "setting")) continue;
    const values = new Map(listPlaces(item.parsed).map((p) => [p.place, plainText(p.json)]));
    for (const [place, source] of sources)
      if (source.kind === "setting" && values.has(place))
        used(source.name, source.required ? null : values.get(place)!, item);
  }
  return [...rows.values()];
}

/** The environment variables of the suite's secrets, with the requests that read them. */
export function suiteSecrets(items: readonly BatchItem[]): Array<{ name: string; used: string[] }> {
  const out = new Map<string, string[]>();
  const add = (name: string, item: BatchItem) => {
    const used = out.get(name) ?? [];
    if (!used.includes(item.name)) used.push(item.name);
    out.set(name, used);
  };
  for (const item of nameSecrets(items)) {
    const design = item.parsed.test_design;
    const places = new Set(listPlaces(item.parsed).map((p) => p.place));
    for (const [place, name] of Object.entries(design?.secretNames ?? {}))
      if (
        (places.has(place) || !/^(\/|header|query|cookie|form|part|path|xml)/.test(place)) &&
        !design?.sources?.[place]
      )
        add(name, item);
    for (const [place, source] of Object.entries(design?.sources ?? {}))
      if (source.kind === "secret" && places.has(place)) add(source.name, item);
  }
  return [...out].map(([name, used]) => ({ name, used }));
}

/** An environment variable's name, or what is wrong with it. */
export const variableProblem = (name: string): string | null =>
  !name.trim()
    ? "Enter a name"
    : /^[A-Za-z_][A-Za-z0-9_]*$/.test(name.trim())
      ? isSystemName(name.trim())
        ? `${name.trim()} is always set by the system, so the tests would read that`
        : null
      : "Letters, digits and _ only, not starting with a digit";

/** Gives a setting another name everywhere: its host or its places, and its row in every environment. */
export function renameSetting(
  doc: { items: BatchItem[]; suite: SuiteDesign },
  row: SettingRow,
  name: string
): { items: BatchItem[]; suite: SuiteDesign } {
  const environments = doc.suite.environments.map((e) => {
    if (!(row.name in e.values)) return e;
    const { [row.name]: value, ...rest } = e.values;
    return { ...e, values: { ...rest, [name]: value! } };
  });
  if (row.host !== undefined)
    return {
      ...doc,
      suite: {
        ...doc.suite,
        environments,
        hosts: { ...doc.suite.hosts, [row.host]: { ...doc.suite.hosts[row.host], name } },
      },
    };
  return {
    items: doc.items.map((item) => {
      const sources = item.parsed.test_design?.sources;
      if (
        !sources ||
        !Object.values(sources).some((s) => s.kind === "setting" && s.name === row.name)
      )
        return item;
      const next = Object.fromEntries(
        Object.entries(sources).map(([place, s]) => [
          place,
          s.kind === "setting" && s.name === row.name ? { ...s, name } : s,
        ])
      );
      return {
        ...item,
        parsed: { ...item.parsed, test_design: { ...item.parsed.test_design, sources: next } },
      };
    }),
    suite: { ...doc.suite, environments },
  };
}
