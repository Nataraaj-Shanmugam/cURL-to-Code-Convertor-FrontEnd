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
import { sanitizeJavaName } from "./java";
import { generatePom } from "./pom";
import { pomOptions, restAssuredOptions } from "./index";

export type BatchPom = "none" | "dependencies" | "full";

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
}

export const DEFAULT_BATCH_SETTINGS: BatchSettings = {
  target: DEFAULT_TARGET,
  assertionRequired: true,
  loggingRequired: true,
  testFramework: "testng",
  useFluentApi: false,
  secretsAsEnv: false,
  pom: "dependencies",
  javaVersion: "11",
};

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
    includeRetry: false,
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
      includeExtent: false,
      includeExcel: false,
      includeFaker: false,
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
    });
    const result = emitRestAssured(model, restAssuredOptions(item.parsed, config, format));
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
  }
  return {
    code: out.files.find((f) => f.tab === "test")?.content ?? "",
    pomXml: "",
    pomIsFull: false,
    envExample: out.files.find((f) => f.tab === "env")?.content ?? "",
    warnings: out.warnings,
    failures,
    files: out.files,
  };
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

  const code = [
    ...[...imports].sort().map((line) => `${line};`),
    "",
    `public class ${className} {`,
    "",
    methods.join("\n\n"),
    "}",
    "",
  ].join("\n");

  let pomXml = "";
  const s = job.settings;
  if (s.pom !== "none" && formats.length > 0) {
    const config = batchItemConfig(job, job.items[0]!);
    pomXml = generatePom(
      pomOptions(config, false, combinedFormat(formats), s.pom === "dependencies")
    );
  }

  const envExample = registry.length
    ? [
        "# Environment variables the generated tests read. Set them before running them;",
        "# never commit real values.",
        ...registry.map((secret) => `${secret.env}=`),
        "",
      ].join("\n")
    : "";

  return { code, pomXml, pomIsFull: s.pom === "full" && !!pomXml, envExample, warnings, failures };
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
