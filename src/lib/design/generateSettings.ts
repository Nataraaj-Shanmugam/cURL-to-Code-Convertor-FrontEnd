/** The Generate choices of a suite, what they ask of the generator, and what is wrong with them. */
import type { BatchItem } from "@/types/batch";
import type { ParsedCurl } from "@/types/curl";
import type { SuiteDesign } from "@/types/design";
import type { SuiteItem, SuiteJob, SuiteSettings } from "@/lib/codegen/suite";
import { isTargetId, targetInfo, type TargetId } from "@/lib/codegen/targets/info";
import { deriveMethodName } from "@/lib/hooks/useBatchEditor";
import { defaultStatusForMethod, javaIdentifierError } from "@/lib/utils/codegenValidation";
import { countVisibleRedactions } from "@/lib/utils/redaction";
import { hasRows } from "./cases";

export const DEFAULT_SUITE_SETTINGS: SuiteSettings = {
  target: "java-restassured",
  framework: "testng",
  javaVersion: "11",
  secretsAsEnv: true,
  setup: "shared",
  layout: "single",
  log: "onFailure",
  className: "ApiTest",
  project: { groupId: "com.example", artifactId: "api-tests", version: "1.0-SNAPSHOT" },
  workflow: false,
  allure: false,
  pojos: false,
  assertStatus: true,
  tags: [],
};

const CHOICES: { [K in keyof SuiteSettings]?: readonly SuiteSettings[K][] } = {
  framework: ["testng", "junit5"],
  javaVersion: ["8", "11", "17", "21"],
  setup: ["shared", "single", "framework"],
  layout: ["single", "perRequest"],
  log: ["always", "onFailure", "never"],
};

/** Settings as a file had them: what this version doesn't know falls back to `base`. */
export function readSettings(
  saved: Record<string, unknown> | null,
  base: SuiteSettings
): SuiteSettings {
  if (!saved) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(saved)) {
    const known = base[key as keyof SuiteSettings];
    const choices = CHOICES[key as keyof SuiteSettings] as readonly unknown[] | undefined;
    if (known === undefined) continue;
    if (key === "target") {
      if (isTargetId(value)) out.target = value;
    } else if (choices) {
      if (choices.includes(value)) out[key] = value;
    } else if (key === "tags") {
      if (Array.isArray(value)) out.tags = value.filter((t) => typeof t === "string");
    } else if (key === "project") {
      const given = (value ?? {}) as Record<string, unknown>;
      out.project = Object.fromEntries(
        Object.entries(base.project).map(([k, v]) => [
          k,
          typeof given[k] === "string" ? given[k] : v,
        ])
      );
    } else if (typeof value === typeof known) out[key] = value;
  }
  return out as unknown as SuiteSettings;
}

/** Something about the request that only the suite's generator writes; without it today's code stays as it is. */
export function isDesigned(parsed: ParsedCurl): boolean {
  const design = parsed.test_design;
  const ssl = parsed.ssl_config?.basic as Record<string, unknown> | undefined;
  return !!(
    Object.values(design?.sources ?? {}).some((s) => s.kind !== "fixed") ||
    Object.keys(design?.pathValues ?? {}).length ||
    (design?.cases && hasRows(design.cases)) ||
    design?.checks?.length ||
    design?.tags?.length ||
    design?.notes?.length ||
    (design?.status?.length ?? 0) > 1 ||
    ssl?.cert ||
    ssl?.cacert ||
    // The value is gone and its variable has a name: only a test that reads variables can be written.
    countVisibleRedactions(parsed)
  );
}

export const isSuiteDesigned = (items: readonly BatchItem[], suite: SuiteDesign): boolean =>
  suite.flows.length > 0 ||
  suite.environments.length > 1 ||
  Object.keys(suite.environments[0]?.values ?? {}).length > 0 ||
  Object.keys(suite.hosts).length > 0 ||
  items.some((i) => isDesigned(i.parsed));

/** Requests that are part of the code. */
export const included = (items: readonly BatchItem[]): BatchItem[] =>
  items.filter((i) => !i.parsed.test_design?.off);

/** createAccount from "Create account"; the method and path when the request has no name of its own. */
export function methodNameOf(parsed: ParsedCurl, index: number): string {
  const words = (parsed.test_design?.name ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const name = words
    .map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w.toLowerCase()))
    .join("");
  if (!name) return deriveMethodName(parsed, index);
  return javaIdentifierError(name) ? `test${name[0]!.toUpperCase()}${name.slice(1)}` : name;
}

export const suiteItems = (items: readonly BatchItem[]): SuiteItem[] =>
  items.map((item, i) => ({
    id: item.id,
    name: item.name,
    methodName: methodNameOf(item.parsed, i),
    parsed: item.parsed,
    statusCode: String(
      item.parsed.test_design?.status?.[0] ?? defaultStatusForMethod(item.parsed.method)
    ),
  }));

/** The job for a whole suite, or for one request of it: then its flows stay out, since they need the others. */
export function suiteJob(
  items: readonly BatchItem[],
  suite: SuiteDesign,
  settings: SuiteSettings
): SuiteJob {
  const list = included(items);
  const ids = new Set(list.map((i) => i.id));
  return {
    items: suiteItems(list),
    suite: {
      ...suite,
      flows: suite.flows.filter((f) => f.steps.every((s) => ids.has(s.item))),
    },
    settings: {
      ...settings,
      // A value that is only known by the name of its variable can't be written into the code.
      secretsAsEnv: settings.secretsAsEnv || list.some((i) => countVisibleRedactions(i.parsed) > 0),
    },
  };
}

export const COMMANDS: Record<TargetId, string> = {
  "java-restassured": "mvn test",
  "java-httpclient": "mvn test",
  "playwright-java": "mvn test",
  "playwright-ts": "npx playwright test",
  "python-pytest": "pytest",
};

export type SettingField = "className" | "groupId" | "artifactId" | "version";

export function settingProblems(settings: SuiteSettings): Partial<Record<SettingField, string>> {
  const out: Partial<Record<SettingField, string>> = {};
  const name = javaIdentifierError(settings.className);
  if (name) out.className = name;
  const { language } = targetInfo(settings.target);
  if (language === "java") {
    const { groupId, artifactId, version } = settings.project;
    if (!/^[A-Za-z_][\w-]*(\.[A-Za-z_][\w-]*)*$/.test(groupId))
      out.groupId = "Like com.example: letters, digits and dots";
    if (!/^[\w.-]+$/.test(artifactId)) out.artifactId = "Letters, digits, dots and dashes only";
    if (!/^[\w.-]+$/.test(version)) out.version = "Letters, digits, dots and dashes only";
  }
  return out;
}
