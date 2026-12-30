/** What is still needed before the tests run, worst first. Each line says where to fix it. */
import type { BatchItem } from "@/types/batch";
import type { CaseValue, SuiteDesign } from "@/types/design";
import { findPlaceholders } from "@/lib/parsers/curlText";
import type { SuiteResult } from "@/lib/codegen/suite";
import { bodyText, filePieces } from "@/lib/codegen/model";
import { REDACTED_PLACEHOLDER } from "@/lib/utils/redaction";
import { expandCases, hasRows } from "./cases";
import { requestCredentials } from "./credentials";
import { flowIssues } from "./flows";
import { bodyKind, listPlaces, placePath } from "./places";
import { suiteSecrets, suiteSettings } from "./settings";
import { brokenRule } from "./suggest";
import { notPlaced } from "./waiting";
import { expectedStatus, rejectedStatus } from "./status";

export type ReadyKind = "stops" | "supply" | "weak" | "data";

export interface ReadyLine {
  kind: ReadyKind;
  text: string;
  /** Where to go: a request and one of its tabs, or a part of the suite. */
  at?: { item: string; tab: "request" | "cases" | "checks" } | { suite: "flows" | "environments" };
}

export const READY_TITLES: Record<ReadyKind, string> = {
  stops: "Will not run yet",
  supply: "You supply",
  weak: "Weaker than it looks",
  data: "Creates data",
};

const several = (names: readonly string[]): string =>
  names.length === 1 ? names[0]! : `${names.length} requests`;

export function readyList(
  items: readonly BatchItem[],
  suite: SuiteDesign,
  generated: Pick<SuiteResult, "needs" | "warnings" | "left"> | null
): ReadyLine[] {
  const lines: ReadyLine[] = [];
  const add = (kind: ReadyKind, text: string, at?: ReadyLine["at"]) =>
    lines.push({ kind, text, at });

  for (const item of items) {
    const design = item.parsed.test_design;
    const places = listPlaces(item.parsed);
    for (const p of places)
      if (p.kind === "path" && !(JSON.parse(p.json) as string) && !linked(suite, item.id, p.place))
        add("stops", `${item.name}: the address needs a value for ${p.label}`, {
          item: item.id,
          tab: "request",
        });
    const open = new Set(
      places.flatMap((p) =>
        p.type === "object" ||
        p.type === "list" ||
        design?.sources?.[p.place] ||
        linked(suite, item.id, p.place)
          ? []
          : findPlaceholders(p.json)
      )
    );
    // A body that is only text has no places of its own.
    const kind = bodyKind(item.parsed);
    if (kind === "text")
      findPlaceholders(bodyText(item.parsed.data)).forEach((name) => open.add(name));
    for (const name of open)
      add("stops", `${item.name}: {{${name}}} has no value`, { item: item.id, tab: "request" });
    const lost = caseValues(item).filter(
      (v) => "json" in v && v.json.includes(REDACTED_PLACEHOLDER)
    );
    if (lost.length)
      add(
        "stops",
        `${item.name}: ${lost.length} case ${lost.length === 1 ? "value was" : "values were"} left out when the suite was saved, because ${lost.length === 1 ? "it was" : "they were"} secret`,
        { item: item.id, tab: "cases" }
      );
  }
  for (const flow of suite.flows) {
    for (const issue of flowIssues(flow, items))
      add("stops", `${flow.name}: ${issue.text}`, { suite: "flows" });
    const typed = [
      ...flow.steps.map((s) => s.wait?.value),
      ...flow.links.flatMap((l) => [
        l.source.kind === "body" ? l.source.item?.value : undefined,
        ...l.uses.flatMap((u) => [u.before, u.after]),
      ]),
    ];
    if (typed.some((text) => text?.includes(REDACTED_PLACEHOLDER)))
      add(
        "stops",
        `${flow.name}: a value in it was left out when the suite was saved, because it was secret`,
        { suite: "flows" }
      );
  }

  const signed = items.filter((i) =>
    Object.values(i.parsed.test_design?.sources ?? {}).some((s) => s.kind === "custom")
  );
  if (signed.length)
    add("stops", `${several(signed.map((i) => i.name))}: fill in sign() with your own code`, {
      item: signed[0]!.id,
      tab: "request",
    });

  const readers = new Map(suiteSecrets(items).map((s) => [s.name, s.used.length]));
  for (const name of generated?.needs ?? []) {
    const isSetting = suiteHasSetting(items, suite, name);
    const count = readers.get(name) ?? 0;
    const used =
      count && items.length > 1 ? ` in ${count} ${count === 1 ? "request" : "requests"}` : "";
    add("supply", isSetting ? `${name}, which has no default` : `${name}, a secret${used}`);
  }
  const files = new Map<string, string[]>();
  for (const item of items) {
    const own = [
      ...listPlaces(item.parsed).flatMap((p) =>
        p.type === "file" ? [JSON.parse(p.json) as string] : []
      ),
      ...(filePieces(item.parsed) ?? []).flatMap((p) => (p.file ? [p.text] : [])),
      ...caseFiles(item),
    ];
    for (const file of new Set(own)) files.set(file, [...(files.get(file) ?? []), item.name]);
    const ssl = item.parsed.ssl_config?.basic as Record<string, unknown> | undefined;
    for (const key of ["cert", "key", "cacert"])
      if (typeof ssl?.[key] === "string") {
        const file = (ssl[key] as string).replace(/:[^:\\/]*$/, "");
        files.set(file, [...(files.get(file) ?? []), item.name]);
      }
  }
  for (const [file, names] of files)
    add("supply", `The file ${file} (${several([...new Set(names)])})`);

  const unchecked = items.filter((i) => !i.parsed.test_design?.checks?.length);
  if (unchecked.length)
    add("weak", `${several(unchecked.map((i) => i.name))}: only the status is checked`, {
      item: unchecked[0]!.id,
      tab: "checks",
    });
  const vague = items.filter(
    (i) =>
      rowsOf(i, suite)?.rejected.some((row) => !row.expected) &&
      rejectedStatus(i.parsed.test_design, suite).length > 1
  );
  if (vague.length)
    add("weak", `${several(vague.map((i) => i.name))}: a rejected value may answer 400 or 422`, {
      item: vague[0]!.id,
      tab: "cases",
    });
  const settings = new Set(suiteSettings(items, suite).map((s) => s.name));
  const [main, ...others] = suite.environments;
  const idle = Object.keys(main?.values ?? {}).filter(
    (name) =>
      !settings.has(name) &&
      others.some((e) => e.values[name] !== undefined && e.values[name] !== main!.values[name])
  );
  if (idle.length)
    add(
      "weak",
      `${several(idle)}: the environments differ, but no request reads ${idle.length === 1 ? "it" : "them"}, so each sends the value it was imported with. Press { } beside that value to make it a setting`,
      { suite: "environments" }
    );
  for (const [base, host] of Object.entries(suite.hosts))
    for (const [name, { variable, here, there }] of Object.entries(host.paths ?? {}))
      if (
        suite.environments.some((e) => e.name === name) &&
        items.some((i) => i.parsed.base_url === base)
      )
        add(
          "weak",
          `${host.name}: ${variable} ends in ${there || "no path"} in ${name}, but the requests keep ${here || "no path"} there. To let it differ, write that part as {version} in the address and press { } beside its value`,
          { suite: "environments" }
        );
  for (const item of items) {
    const rules = new Map(item.parsed.test_design?.spec?.fields.map((f) => [f.place, f]));
    if (!rules.size) continue;
    for (const p of listPlaces(item.parsed)) {
      const rule = rules.get(p.place);
      const wrong =
        rule && !p.secret && !linked(suite, item.id, p.place) && brokenRule(rule, p.json);
      if (wrong)
        add("weak", `${item.name}: ${p.label} is ${wrong}, which the API's description refuses`, {
          item: item.id,
          tab: "request",
        });
    }
    for (const field of item.parsed.test_design?.cases?.fields ?? []) {
      const rule = rules.get(field.place);
      const wrong = field.good.flatMap(({ value }) =>
        rule && "json" in value && brokenRule(rule, value.json) ? [value.json] : []
      );
      if (wrong.length)
        add(
          "weak",
          `${item.name}: ${placePath(field.place)} has ${wrong.slice(0, 3).join(", ")} among its accepted values, which the API's description refuses`,
          { item: item.id, tab: "cases" }
        );
    }
  }
  for (const flow of suite.flows) {
    const signIns = new Set(flow.steps.filter((s) => s.kind === "signIn").map((s) => s.id));
    const parsed = (id: string) => items.find((i) => i.id === id);
    const rows = flow.steps.some((s) => {
      const item = s.kind === "step" && parsed(s.item);
      return item && !!rowsOf(item, suite);
    });
    const out = flow.steps.find((s) => {
      const item = s.kind === "cleanUp" && parsed(s.item);
      return (
        item && /(log|sign)[\s_-]?(out|off)|revoke/i.test(`${item.name} ${item.parsed.endpoint}`)
      );
    });
    if (rows && signIns.size && out)
      add(
        "weak",
        `${flow.name}: ${parsed(out.item)!.name} runs after every row, but the sign-in runs once for all. If it ends the session, take it out of this flow`
      );
  }
  for (const item of items) {
    const waiting = notPlaced(item.parsed);
    if (waiting)
      add(
        "weak",
        `${item.name}: ${waiting} suggested ${waiting === 1 ? "value is" : "values are"} in neither group`,
        { item: item.id, tab: "cases" }
      );
  }
  for (const item of items) {
    const parked = item.parsed.test_design?.parked;
    const count = parked ? parked.fields.length + parked.checks.length + parked.pinned.length : 0;
    if (count)
      add(
        "weak",
        `${item.name}: ${count} ${count === 1 ? "entry" : "entries"} of fields no longer in the request`,
        {
          item: item.id,
          tab: "cases",
        }
      );
  }
  for (const text of [...(generated?.left ?? []), ...new Set(generated?.warnings ?? [])])
    add("weak", text);

  const undone = new Set(
    suite.flows.flatMap((f) =>
      f.steps.filter((s) => s.kind === "cleanUp").length ? f.steps.map((s) => s.item) : []
    )
  );
  for (const item of items) {
    if (item.parsed.method.toUpperCase() !== "POST" || undone.has(item.id)) continue;
    const rows = rowsOf(item, suite);
    const good = rows ? Math.max(rows.accepted.length, 1) : 1;
    if (good > 1)
      add("data", `${item.name}: about ${good} are made on each run, and nothing removes them`, {
        item: item.id,
        tab: "cases",
      });
  }
  return lines;
}

const linked = (suite: SuiteDesign, item: string, place: string): boolean =>
  suite.flows.some((flow) => {
    const steps = new Set(flow.steps.filter((s) => s.item === item).map((s) => s.id));
    return flow.links.some((l) => l.uses.some((u) => steps.has(u.step) && u.place === place));
  });

const suiteHasSetting = (items: readonly BatchItem[], suite: SuiteDesign, name: string): boolean =>
  suiteSettings(items, suite).some((s) => s.name === name);

function rowsOf(item: BatchItem, suite: SuiteDesign) {
  const table = item.parsed.test_design?.cases;
  if (!table || !hasRows(table)) return null;
  return expandCases(table, {
    places: listPlaces(item.parsed),
    status: expectedStatus(item.parsed),
    badValueStatus: rejectedStatus(item.parsed.test_design, suite),
    credentials: requestCredentials(item.parsed).places,
  });
}

const caseValues = (item: BatchItem): CaseValue[] => {
  const table = item.parsed.test_design?.cases;
  if (!table) return [];
  return [
    ...table.fields.flatMap((f) => [...f.good, ...f.bad].map((v) => v.value)),
    ...table.pinned.flatMap((r) => r.set.map((s) => s.value)),
  ];
};

const caseFiles = (item: BatchItem): string[] =>
  caseValues(item).flatMap((v) => ("file" in v ? [v.file] : []));

/** "Ready: set 2 variables and run mvn test". */
export function readySummary(lines: readonly ReadyLine[], needs: number, command: string): string {
  const stops = lines.filter((l) => l.kind === "stops").length;
  if (stops)
    return `${stops} ${stops === 1 ? "thing keeps" : "things keep"} the tests from running.`;
  return needs
    ? `Ready: set ${needs} ${needs === 1 ? "variable" : "variables"} and run ${command}`
    : `Ready: run ${command}`;
}
