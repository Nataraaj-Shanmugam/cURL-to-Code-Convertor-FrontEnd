/**
 * One test class for many requests. Each request becomes a test method that carries its own host, -k and
 * settings, so the class needs no shared setup. The work is split into one step per request
 * (generateBatchItem) and a final step (assembleBatch), so it can run in a web worker or in small slices
 * on the page, and stop between requests.
 */
import type {
  CodeGenerationConfig,
  DataFormat,
  ParsedCurl,
  PomGenerationConfig,
} from "@/types/curl";
import { buildRequestModel, resolveFormat, type SecretPart } from "./model";
import {
  DEFAULT_TARGET,
  type TargetFile,
  type TargetId,
  type TargetModule,
  type TargetOptions,
  type TargetResult,
  type TestCase,
} from "./targets/info";
import { emitRestAssured } from "./emitters/restAssured";
import { hostSettings } from "./hosts";
import { javaHelpers, sanitizeJavaName } from "./java";
import { hostLines } from "./targets/common";
import { generatePom } from "./pom";
import { pomOptions, restAssuredOptions } from "./index";
import { testngSuiteFile } from "./targets/javaProject";

export type BatchPom = "none" | "dependencies" | "full";

/** One file holding every request's test, or one class (module, spec file) per request. */
export type BatchLayout = "single" | "perRequest";

/** Settings shared by every method in the class. */
export interface BatchSettings {
  /** Language and framework of the class. */
  target: TargetId;
  assertionRequired: boolean;
  loggingRequired: boolean;
  testFramework: "testng" | "junit5";
  /** given/when/then instead of a RequestSpecification. */
  useFluentApi: boolean;
  secretsAsEnv: boolean;
  pom: BatchPom;
  javaVersion: PomGenerationConfig["javaVersion"];
  /** Absent means "single", so jobs saved before this setting existed keep their one file. */
  layout?: BatchLayout;
}

export const DEFAULT_BATCH_SETTINGS: BatchSettings = {
  target: DEFAULT_TARGET,
  assertionRequired: true,
  loggingRequired: true,
  testFramework: "testng",
  useFluentApi: false,
  secretsAsEnv: true,
  pom: "dependencies",
  javaVersion: "11",
  layout: "single",
};

const perRequest = (job: BatchJob): boolean => job.settings.layout === "perRequest";

/** getUsers, testGet_users, test_get_users → GetUsers: a leading "test" goes, the "Test" suffix is added back. */
function classStem(method: string): string {
  const withoutPrefix = method.replace(/^test_?(?=[A-Za-z])/i, "");
  return withoutPrefix
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/**
 * A class name for each test, from its method name: getUsers and testGet_users → GetUsersTest. Names that would
 * clash get a number before the suffix (GetUsersTest, GetUsers2Test), so every class compiles in one package and
 * still matches JUnit 5's default *Test pattern.
 */
export function perRequestClassNames(methodNames: readonly string[]): string[] {
  const used = new Set<string>();
  return methodNames.map((method) => {
    const stem = sanitizeJavaName(classStem(method) || "Request", false);
    // Keep a name that already ends in "Test" after something else (SmokeTest); anything else gets "Test", so
    // JUnit 5's default surefire patterns (*Test) pick it up and a bare "Test" can't clash with the @Test import.
    // Judged after sanitising, so a stem that sanitises to "" or "Test" still gets its suffix.
    const base = /.Test$/.test(stem) ? stem.slice(0, -4) : stem;
    // A clash gets its number before the suffix (GetUsers2Test), so the name still ends in Test.
    let name = `${base}Test`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}${n}Test`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** Tab ids must be unique in a result: the first test file keeps "test", the rest are "test-2", "test-3"… */
const testTab = (index: number) => (index === 0 ? "test" : `test-${index + 1}`);

export interface BatchJobItem {
  id: string;
  name: string;
  parsed: ParsedCurl;
  methodName: string;
  statusCode: string;
}

export interface BatchJob {
  className: string;
  items: BatchJobItem[];
  settings: BatchSettings;
}

export type BatchItemResult =
  | {
      ok: true;
      name: string;
      imports: string[];
      body: string;
      format: DataFormat;
      warnings: string[];
      /** The request as a test, for a target other than REST Assured (imports and body are then empty). */
      test?: TestCase;
    }
  | { ok: false; name: string; message: string };

export interface BatchFailure {
  name: string;
  message: string;
}

export interface BatchResult {
  code: string;
  pomXml: string;
  pomIsFull: boolean;
  envExample: string;
  /** Each request's warnings, prefixed with its name. */
  warnings: string[];
  failures: BatchFailure[];
  /** Every file, for a target other than REST Assured. */
  files?: TargetFile[];
}

/** Whether the job's target has a generator of its own, loaded before the job runs (targets/load.ts). */
export const needsTargetModule = (job: BatchJob): boolean =>
  (job.settings.target ?? DEFAULT_TARGET) !== "java-restassured";

const POM_PROJECT = {
  groupId: "com.example",
  artifactId: "rest-assured-tests",
  version: "1.0-SNAPSHOT",
  name: "REST Assured Test Project",
  description: "Automated REST API tests using REST Assured",
};

/** The setting that holds each host of the job. */
const jobHosts = (job: BatchJob): Map<string, string> =>
  hostSettings(job.items.map((item) => item.parsed?.base_url || ""));

/** The generation config for one request of the batch. */
export function batchItemConfig(job: BatchJob, item: BatchJobItem): CodeGenerationConfig {
  const s = job.settings;
  return {
    option: "method",
    serviceName: job.className,
    methodName: item.methodName,
    assertionRequired: s.assertionRequired,
    statusCode: item.statusCode,
    loggingRequired: s.loggingRequired,
    needPojo: false,
    useFluentApi: s.useFluentApi,
    testGroups: [],
    testFramework: s.testFramework,
    secretsAsEnv: s.secretsAsEnv,
    assertResponseTime: false,
    generatePom: s.pom === "full",
    pomConfig: {
      pomType: s.pom === "full" ? "full" : "dependencies_only",
      projectInfo: POM_PROJECT,
      includeJunit: s.testFramework === "junit5",
      includeAllure: false,
      includeLogging: true,
      includeCommonsIo: false,
      javaVersion: s.javaVersion,
    },
  };
}

/**
 * Generates request `index` of the job. Secrets are named in `registry`, which the caller keeps across the
 * whole job, so two requests never read different values from one environment variable.
 */
export function generateBatchItem(
  job: BatchJob,
  index: number,
  registry: SecretPart[]
): BatchItemResult {
  const item = job.items[index]!;
  try {
    if (needsTargetModule(job)) {
      const model = buildRequestModel(item.parsed, {
        secrets: job.settings.secretsAsEnv ? "env" : "inline",
        registry,
        hosts: jobHosts(job),
      });
      const test: TestCase = {
        model,
        name: item.methodName,
        statusCode: Number(item.statusCode) || 200,
        title: item.name,
      };
      return {
        ok: true,
        name: item.name,
        imports: [],
        body: "",
        format: "json",
        warnings: [],
        test,
      };
    }
    const config = batchItemConfig(job, item);
    const format = resolveFormat(item.parsed, undefined);
    const model = buildRequestModel(item.parsed, {
      secrets: job.settings.secretsAsEnv ? "env" : "inline",
      registry,
      hosts: jobHosts(job),
    });
    const result = emitRestAssured(model, {
      ...restAssuredOptions(item.parsed, config, format),
      // The assembled class declares env() once (environment, then .env).
      envHelper: true,
    });
    return {
      ok: true,
      name: item.name,
      imports: result.imports,
      body: result.body,
      format,
      warnings: result.warnings,
    };
  } catch (e) {
    return { ok: false, name: item.name, message: e instanceof Error ? e.message : String(e) };
  }
}

function combinedFormat(formats: DataFormat[]): DataFormat {
  const xml = formats.some((f) => f === "xml" || f === "both");
  const json = formats.some((f) => f === "json" || f === "both");
  return xml && json ? "both" : xml ? "xml" : "json";
}

/** A target other than REST Assured writes the whole project from the requests' tests. */
function assembleWithTarget(
  job: BatchJob,
  results: BatchItemResult[],
  emitter: TargetModule
): BatchResult {
  const s = job.settings;
  const failures: BatchFailure[] = [];
  const tests: TestCase[] = [];
  const names = new Map<TestCase, string>();
  for (const result of results) {
    if (!result.ok) failures.push({ name: result.name, message: result.message });
    else if (result.test) {
      tests.push(result.test);
      names.set(result.test, result.name);
    }
  }
  const options: TargetOptions = {
    className: job.className || "BatchApiTest",
    assertStatus: s.assertionRequired,
    logging: s.loggingRequired,
    framework: s.testFramework,
    assertResponseTime: false,
    maxResponseTimeMs: 2000,
    javaVersion: s.javaVersion,
    project: {
      groupId: POM_PROJECT.groupId,
      artifactId: "api-tests",
      version: POM_PROJECT.version,
    },
  };
  let out: TargetResult;
  try {
    out = emitter.emit(tests, options);
  } catch {
    // One request the generator cannot write must not cost the others: find it, list it, write the rest.
    const good: TestCase[] = [];
    for (const test of tests) {
      try {
        emitter.emit([test], options);
        good.push(test);
      } catch (e) {
        failures.push({
          name: names.get(test)!,
          message: e instanceof Error ? e.message : String(e),
        });
      }
    }
    if (!good.length)
      return {
        code: "",
        pomXml: "",
        pomIsFull: false,
        envExample: "",
        warnings: [],
        failures,
        files: [],
      };
    out = emitter.emit(good, options);
    tests.splice(0, tests.length, ...good);
  }
  const files = perRequest(job) ? splitTargetFiles(out.files, tests, options, emitter) : out.files;
  return {
    code: files.find((f) => f.tab === "test")?.content ?? "",
    pomXml: "",
    pomIsFull: false,
    envExample: files.find((f) => f.tab === "env")?.content ?? "",
    warnings: out.warnings,
    failures,
    files,
  };
}

/**
 * One test file per request, written by the target's own generator with a class name of its own; the build,
 * suite and environment files still come from the run over every test, so they cover all requests.
 */
function splitTargetFiles(
  all: TargetFile[],
  tests: TestCase[],
  options: TargetOptions,
  emitter: TargetModule
): TargetFile[] {
  const classNames = perRequestClassNames(tests.map((t) => t.name));
  const testFiles = tests.map((test, i) => {
    const file = emitter
      .emit([test], { ...options, className: classNames[i]! })
      .files.find((f) => f.tab === "test")!;
    return { ...file, tab: testTab(i) };
  });
  const shared = all
    .filter((f) => f.tab !== "test")
    .map((f) => (f.tab === "testng" ? { ...testngSuiteFile(classNames), hint: f.hint } : f));
  return [...testFiles, ...shared];
}

/**
 * The class, POM and environment list from every request's result. A target other than REST Assured needs its
 * generator module (`emitter`).
 */
export function assembleBatch(
  job: BatchJob,
  results: BatchItemResult[],
  registry: SecretPart[],
  emitter?: TargetModule
): BatchResult {
  if (needsTargetModule(job)) {
    if (!emitter) throw new Error("The generator for this language was not loaded.");
    return assembleWithTarget(job, results, emitter);
  }
  const className = sanitizeJavaName(job.className || "BatchApiTest", false);
  const imports = new Set<string>();
  const methods: string[] = [];
  const warnings: string[] = [];
  const failures: BatchFailure[] = [];
  const formats: DataFormat[] = [];

  for (const result of results) {
    if (!result.ok) {
      failures.push({ name: result.name, message: result.message });
      const note = result.message.replace(/\s+/g, " ");
      methods.push(
        `    // Code could not be generated for: ${result.name.replace(/\s+/g, " ")}\n    // ${note}`
      );
      continue;
    }
    result.imports.forEach((line) => imports.add(line));
    methods.push(result.body.replace(/^\n+|\n+$/g, ""));
    formats.push(result.format);
    result.warnings.forEach((w) => warnings.push(`${result.name}: ${w}`));
  }

  if (perRequest(job)) return assemblePerRequest(job, results, registry, warnings, failures);

  const code = [
    ...[...imports].sort().map((line) => `${line};`),
    "",
    `public class ${className} {`,
    "",
    methods.join("\n\n"),
    ...javaHelpers(methods.join("\n")),
    "}",
    "",
  ].join("\n");

  const s = job.settings;
  const pomXml = batchPom(job, formats);
  const envExample = envList(registry, jobHosts(job));

  return { code, pomXml, pomIsFull: s.pom === "full" && !!pomXml, envExample, warnings, failures };
}

function batchPom(job: BatchJob, formats: DataFormat[]): string {
  const s = job.settings;
  if (s.pom === "none" || formats.length === 0) return "";
  const config = batchItemConfig(job, job.items[0]!);
  return generatePom(pomOptions(config, false, combinedFormat(formats), s.pom === "dependencies"));
}

function envList(registry: SecretPart[], hosts: ReadonlyMap<string, string>): string {
  return registry.length
    ? [
        "# Secrets the generated tests read. Set each one as an environment variable, or copy this file",
        "# to .env in the folder you run the tests from and fill in the values. Never commit real values.",
        ...registry.map((secret) => `${secret.env}=`),
        ...hostLines([...hosts].map(([url, name]) => [name, url])),
        "",
      ].join("\n")
    : "";
}

/** REST Assured, one class per request: each class has only the imports its own method uses. */
function assemblePerRequest(
  job: BatchJob,
  results: BatchItemResult[],
  registry: SecretPart[],
  warnings: string[],
  failures: BatchFailure[]
): BatchResult {
  // results line up with job.items, so each class is named after its own request's method.
  const okIndexes = results.flatMap((r, i) => (r.ok ? [i] : []));
  const ok = okIndexes.map((i) => results[i] as Extract<BatchItemResult, { ok: true }>);
  const methodNames = okIndexes.map((i) => job.items[i]?.methodName || results[i]!.name);
  const classNames = perRequestClassNames(methodNames);
  const files: TargetFile[] = ok.map((result, i) => {
    const className = classNames[i]!;
    const content = [
      ...[...new Set(result.imports)].sort().map((line) => `${line};`),
      "",
      `public class ${className} {`,
      "",
      result.body.replace(/^\n+|\n+$/g, ""),
      ...javaHelpers(result.body),
      "}",
      "",
    ].join("\n");
    return {
      tab: testTab(i),
      label: `${className}.java`,
      name: `${className}.java`,
      content,
      language: "java",
    };
  });

  const s = job.settings;
  const pomXml = batchPom(
    job,
    ok.map((r) => r.format)
  );
  const pomIsFull = s.pom === "full" && !!pomXml;
  if (pomXml)
    files.push({
      tab: "pom",
      label: pomIsFull ? "pom.xml" : "Dependencies (pom.xml)",
      name: pomIsFull ? "pom.xml" : "pom-dependencies.xml",
      content: pomXml,
      language: "xml",
    });
  if (pomIsFull && s.testFramework === "testng") files.push(testngSuiteFile(classNames));
  const envExample = envList(registry, jobHosts(job));
  if (envExample)
    files.push({ tab: "env", label: ".env.example", name: ".env.example", content: envExample });

  return {
    code: files[0]?.content ?? "",
    pomXml,
    pomIsFull,
    envExample,
    warnings,
    failures,
    files,
  };
}

/** The whole job at once, for a web worker or a test. `onProgress` is told after each request. */
export function generateBatch(
  job: BatchJob,
  onProgress?: (done: number) => void,
  emitter?: TargetModule
): BatchResult {
  const registry: SecretPart[] = [];
  const results: BatchItemResult[] = [];
  job.items.forEach((_, index) => {
    results.push(generateBatchItem(job, index, registry));
    onProgress?.(index + 1);
  });
  return assembleBatch(job, results, registry, emitter);
}
