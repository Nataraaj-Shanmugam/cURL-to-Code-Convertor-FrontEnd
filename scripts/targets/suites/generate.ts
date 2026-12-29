/**
 * Writes each suite of definitions.ts as a project in every language, for scripts/targets/suites/run.mjs.
 * Usage: npx vite-node scripts/targets/suites/generate.ts <out-dir>
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateSuite, type SuiteSettings } from "@/lib/codegen/suite";
import { accounts, orders, type SuiteDefinition } from "./definitions";
import { expectedRequests } from "./expect";

const out = process.argv[2] ?? "suite-projects";

/** Made-up values of the variables the projects read. */
const VALUES: Record<string, string> = {
  API_TOKEN: "LIVE-token-8d2e6f",
  OTHER_USER_TOKEN: "LIVE-other-3b9c1a",
  API_KEY: "LIVE-key-7f&a0",
  SID: "LIVE-sid-55c2d1",
  PASSWORD: 'LIVE-pass"wörd\\1',
  PASSWORD_2: "LIVE-form pw&2",
  SECRET_KEY: "LIVE-xml<key>&3",
};

const SETTINGS: SuiteSettings = {
  target: "java-restassured",
  framework: "testng",
  javaVersion: "17",
  secretsAsEnv: true,
  setup: "shared",
  layout: "single",
  log: "onFailure",
  className: "Api",
  project: { groupId: "com.example.bank", artifactId: "api-tests", version: "1.0" },
  workflow: true,
  allure: false,
  pojos: false,
  assertStatus: true,
  tags: [],
};

const PROJECTS: Array<{ dir: string } & Partial<SuiteSettings>> = [
  { dir: "java-restassured-testng", target: "java-restassured", javaVersion: "8" },
  {
    dir: "java-restassured-junit5",
    target: "java-restassured",
    framework: "junit5",
    layout: "perRequest",
    allure: true,
  },
  { dir: "java-httpclient-testng", target: "java-httpclient", javaVersion: "11" },
  { dir: "java-httpclient-junit5", target: "java-httpclient", framework: "junit5" },
  { dir: "playwright-java-testng", target: "playwright-java", javaVersion: "8" },
  {
    dir: "playwright-java-junit5",
    target: "playwright-java",
    framework: "junit5",
    layout: "perRequest",
  },
  { dir: "playwright-ts", target: "playwright-ts" },
  { dir: "python-pytest", target: "python-pytest" },
];

const SUITES: Array<[string, () => SuiteDefinition]> = [
  ["accounts", accounts],
  ["orders", orders],
];

const only = process.argv[3];
for (const [name, make] of SUITES)
  for (const { dir, ...settings } of PROJECTS) {
    if (only && !`${name}/${dir}`.includes(only)) continue;
    const suite = make();
    const result = await generateSuite({ ...suite, settings: { ...SETTINGS, ...settings } });
    const project = join(out, name, dir);
    rmSync(join(project, "src"), { recursive: true, force: true });
    for (const file of result.files) {
      const path = join(project, file.path ?? file.name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content);
    }
    if (!result.files.length) continue;
    writeFileSync(join(project, "fixture.txt"), "fixture");
    writeFileSync(join(project, "other.txt"), "other");
    const needed = Object.fromEntries(
      result.files
        .find((f) => f.name === ".env.example")!
        .content.split("\n")
        .flatMap((line) => {
          const env = /^([A-Z_0-9]+)=$/.exec(line)?.[1];
          return env ? [[env, VALUES[env] ?? "MISSING"]] : [];
        })
    );
    writeFileSync(
      join(project, "harness.json"),
      JSON.stringify({
        env: needed,
        values: VALUES,
        left: result.left,
        warnings: result.warnings,
        expected: name === "accounts" ? expectedRequests(make(), VALUES) : null,
        json: settings.target !== "java-httpclient",
      })
    );
  }
