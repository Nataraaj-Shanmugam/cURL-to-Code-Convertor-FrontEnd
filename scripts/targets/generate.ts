/**
 * Writes one project per target for the cases in cases.ts, for scripts/targets/run.mjs to build and run.
 * Each project is what the Generate All dialog's "Download All" saves for those settings (same files, same
 * layout: Java tests under src/test/java next to pom.xml and build.gradle), so CI runs what users download.
 * Usage: npx vite-node scripts/targets/generate.ts <out-dir>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseCurl } from "@/lib/curl/parser";
import { buildRequestModel, resolveFormat, type SecretPart } from "@/lib/codegen/model";
import { generateResponse } from "@/lib/codegen";
import {
  assembleBatch,
  DEFAULT_BATCH_SETTINGS,
  generateBatchItem,
  needsTargetModule,
  type BatchJob,
  type BatchSettings,
} from "@/lib/codegen/batch";
import { loadTarget } from "@/lib/codegen/targets/load";
import {
  buildGenerateConfig,
  DEFAULT_FORM,
  downloadPlan,
  readGenerateResponse,
  resultFromBatch,
  type GeneratedResult,
} from "@/lib/utils/codeGeneration";
import { CASES } from "./cases";

const out = process.argv[2] ?? "target-projects";

/** Project folders and the Generate All settings each one is made with. */
const PROJECTS: Array<{ dir: string } & Partial<BatchSettings>> = [
  {
    dir: "java-restassured-testng",
    target: "java-restassured",
    testFramework: "testng",
    javaVersion: "17",
    pom: "full",
  },
  // given/when/then, one class per request
  {
    dir: "java-restassured-junit5",
    target: "java-restassured",
    testFramework: "junit5",
    useFluentApi: true,
    javaVersion: "11",
    pom: "full",
    layout: "perRequest",
  },
  {
    dir: "java-httpclient-testng",
    target: "java-httpclient",
    testFramework: "testng",
    javaVersion: "17",
  },
  {
    dir: "java-httpclient-junit5",
    target: "java-httpclient",
    testFramework: "junit5",
    javaVersion: "21",
  },
  {
    dir: "playwright-java-junit5",
    target: "playwright-java",
    testFramework: "junit5",
    javaVersion: "17",
  },
  // Java 8, the oldest version the dialog offers, proves the code avoids newer APIs.
  {
    dir: "playwright-java-testng",
    target: "playwright-java",
    testFramework: "testng",
    javaVersion: "8",
  },
  { dir: "playwright-ts", target: "playwright-ts" },
  { dir: "python-pytest", target: "python-pytest" },
];

for (const { dir, ...settings } of PROJECTS) {
  const job: BatchJob = {
    className: "GeneratedApiTest",
    settings: { ...DEFAULT_BATCH_SETTINGS, ...settings },
    items: CASES.map((c) => ({
      id: c.id,
      name: `${c.id}: ${c.title}`,
      parsed: parseCurl(c.curl),
      methodName: `test${c.id.toUpperCase()}`,
      statusCode: String(c.statusCode),
    })),
  };
  // generateBatch, keeping the secrets registry for env.json
  const registry: SecretPart[] = [];
  const results = job.items.map((_, i) => generateBatchItem(job, i, registry));
  const emitter = needsTargetModule(job) ? await loadTarget(job.settings.target) : undefined;
  const batch = assembleBatch(job, results, registry, emitter);
  if (batch.failures.length) throw new Error(`${dir}: ${JSON.stringify(batch.failures)}`);
  const result = resultFromBatch(batch, job.className, job.settings.testFramework);

  writeProject(join(out, dir), result, registry);
}

writeFileSync(
  join(out, "expectations.json"),
  JSON.stringify(Object.fromEntries(CASES.map((c) => [c.id, c.expect])), null, 2)
);

// The single Generate dialog's full REST Assured class for the POST JSON case: Lombok POJOs, a response-time
// assertion and its own pom.xml and build.gradle, which Generate All never makes. In its own folder, with its
// own expectations.
const single = join(out, "single");
const post = CASES.find((c) => c.id === "c2")!;
const parsed = parseCurl(post.curl);
const config = buildGenerateConfig(
  {
    ...DEFAULT_FORM,
    option: "full",
    className: "PojoApiTest",
    methodName: "testC2",
    needPojo: true,
    assertResponseTime: true,
    maxResponseTimeMs: "10000",
    generatePom: true,
    javaVersion: "17",
    secretsAsEnv: true,
  },
  { dataFormat: resolveFormat(parsed, undefined), pojoDisabled: false }
);
writeProject(
  join(single, "java-restassured-pojo"),
  readGenerateResponse(generateResponse(parsed, config), config),
  buildRequestModel(parsed, { secrets: "env" }).secrets
);
writeFileSync(join(single, "expectations.json"), JSON.stringify({ c2: post.expect }, null, 2));

/** Writes what Download All saves for `result`, plus the run's fixtures (env.json, fixture.txt, warnings.txt). */
function writeProject(projectDir: string, result: GeneratedResult, secrets: SecretPart[]): void {
  const plan = downloadPlan(result);
  for (const file of plan.files) {
    const path = join(projectDir, file.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.content);
  }
  writeFileSync(join(projectDir, "fixture.txt"), "fixture file\n");
  // The values the tests read from the environment (fixture values from cases.ts).
  writeFileSync(
    join(projectDir, "env.json"),
    JSON.stringify(Object.fromEntries(secrets.map((s) => [s.env, s.value])), null, 2)
  );
  writeFileSync(join(projectDir, "warnings.txt"), result.warnings.join("\n") + "\n");
  console.log(
    `${projectDir}${plan.zip ? ` (${plan.zip})` : ""}: ${plan.files.map((f) => f.path).join(", ")}`
  );
}
