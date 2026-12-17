/**
 * Writes one project per target for the cases in cases.ts, for scripts/targets/run.mjs to build and run.
 * Usage: npx vite-node scripts/targets/generate.ts <out-dir>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseCurl } from "@/lib/curl/parser";
import { buildRequestModel, type SecretPart } from "@/lib/codegen/model";
import { loadTarget } from "@/lib/codegen/targets/load";
import type { TargetId, TargetOptions, TestCase } from "@/lib/codegen/targets/info";
import { CASES } from "./cases";

const out = process.argv[2] ?? "target-projects";

/** Project folders: a target, and the Java test framework and version where the target has them. */
const PROJECTS: Array<{
  dir: string;
  target: TargetId;
  framework: "testng" | "junit5";
  java?: TargetOptions["javaVersion"];
}> = [
  { dir: "java-httpclient-testng", target: "java-httpclient", framework: "testng" },
  { dir: "java-httpclient-junit5", target: "java-httpclient", framework: "junit5" },
  { dir: "playwright-ts", target: "playwright-ts", framework: "testng" },
  { dir: "playwright-java-junit5", target: "playwright-java", framework: "junit5" },
  // Java 8, the oldest version the dialog offers, proves the code avoids newer APIs.
  { dir: "playwright-java-testng", target: "playwright-java", framework: "testng", java: "8" },
  { dir: "python-pytest", target: "python-pytest", framework: "testng" },
];

for (const project of PROJECTS) {
  const registry: SecretPart[] = [];
  const tests: TestCase[] = CASES.map((c) => ({
    model: buildRequestModel(parseCurl(c.curl), { secrets: "env", registry }),
    name: `test${c.id.toUpperCase()}`,
    statusCode: c.statusCode,
    title: `${c.id}: ${c.title}`,
  }));
  const opts: TargetOptions = {
    className: "GeneratedApiTest",
    assertStatus: true,
    logging: true,
    framework: project.framework,
    assertResponseTime: true,
    maxResponseTimeMs: 10_000,
    javaVersion: project.java ?? "17",
    project: { groupId: "com.example", artifactId: project.dir, version: "1.0-SNAPSHOT" },
  };
  const target = await loadTarget(project.target);
  const result = target.emit(tests, opts);
  const dir = join(out, project.dir);
  mkdirSync(dir, { recursive: true });
  for (const file of result.files) {
    const javaTest = file.tab === "test" && file.name.endsWith(".java");
    const path = javaTest ? join(dir, "src/test/java", file.name) : join(dir, file.name);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, file.content);
  }
  writeFileSync(join(dir, "fixture.txt"), "fixture file\n");
  // The values the tests read from the environment (fixture values from cases.ts).
  writeFileSync(
    join(dir, "env.json"),
    JSON.stringify(Object.fromEntries(registry.map((s) => [s.env, s.value])), null, 2)
  );
  writeFileSync(join(dir, "warnings.txt"), result.warnings.join("\n") + "\n");
  console.log(`${dir}: ${result.files.map((f) => f.name).join(", ")}`);
}

writeFileSync(
  join(out, "expectations.json"),
  JSON.stringify(Object.fromEntries(CASES.map((c) => [c.id, c.expect])), null, 2)
);
