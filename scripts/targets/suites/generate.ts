/**
 * Writes each suite of definitions.ts as a project in every language, for scripts/targets/suites/run.mjs.
 * Usage: npx vite-node scripts/targets/suites/generate.ts <out-dir>
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateSuite, type SuiteSettings } from "@/lib/codegen/suite";
import type { TargetId } from "@/lib/codegen/targets/info";
import {
  accounts,
  certificates,
  example,
  framework,
  options,
  orders,
  session,
  wide,
  type SuiteDefinition,
} from "./definitions";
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
  SECRET_CODE: "LIVE-code-6e1d",
  API_PASSWORD: "LIVE-basic-pw:9$1",
  CLIENT_KEY_PASSWORD: "LIVE-cert-pw-4",
  STAGE: "blue",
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

const SUITES: Array<[string, (target: TargetId) => SuiteDefinition]> = [
  ["accounts", accounts],
  ["orders", orders],
  ["wide", wide],
  ["framework", framework],
  ["session", session],
  ["certificates", certificates],
  ["options", options],
  ["example", example],
];

/** What a person would write in the file for their own code: a signature over the method, address and body. */
const SIGN: Array<[RegExp, RegExp, string]> = [
  [
    /Custom\.java$/,
    /throw new Unsupported.*/,
    `return new Signed(java.util.Collections.singletonMap("X-Signature", method + " " + path + " " + body.length()), body);`,
  ],
  [
    /custom\.ts$/,
    /throw new Error.*/,
    'return { headers: { "X-Signature": `${method} ${path} ${body.length}` }, body };',
  ],
  [
    /custom\.py$/,
    /raise NotImplementedError.*/,
    `return {"X-Signature": f"{method} {path} {len(body)}"}, body`,
  ],
];

const only = process.argv[3];
for (const [name, make] of SUITES)
  for (const { dir, ...settings } of PROJECTS) {
    if (only && !`${name}/${dir}`.includes(only)) continue;
    const target = settings.target!;
    const { own = {}, ...suite } = make(target);
    const result = await generateSuite({
      ...suite,
      settings: {
        ...SETTINGS,
        ...settings,
        setup: name === "framework" ? "framework" : "shared",
      },
    });
    const project = join(out, name, dir);
    rmSync(join(project, "src"), { recursive: true, force: true });
    for (const file of result.files) {
      const path = join(project, file.path ?? file.name);
      mkdirSync(dirname(path), { recursive: true });
      const own = SIGN.find(([name]) => name.test(path));
      writeFileSync(path, own ? file.content.replace(own[1], () => own[2]) : file.content);
    }
    for (const [path, content] of Object.entries(own)) {
      mkdirSync(dirname(join(project, path)), { recursive: true });
      writeFileSync(join(project, path), content);
    }
    if (name === "framework" && target.includes("java")) {
      // The build file of the user's project: what the notes ask for, as the accounts suite writes it.
      const pom = join(out, "wide", dir, "pom.xml");
      if (existsSync(pom)) copyFileSync(pom, join(project, "pom.xml"));
    }
    writeFileSync(join(project, "fixture.txt"), "fixture");
    writeFileSync(join(project, "other.txt"), "other");
    const needed = Object.fromEntries(result.needs.map((env) => [env, VALUES[env] ?? "MISSING"]));
    writeFileSync(
      join(project, "harness.json"),
      JSON.stringify({
        env: needed,
        values: VALUES,
        left: result.left,
        warnings: result.warnings,
        expected: ["accounts", "wide"].includes(name)
          ? expectedRequests(make(target), VALUES)
          : null,
        json: settings.target !== "java-httpclient",
        hosts: ["wide", "framework"].includes(name) ? { FILES_URL: "http://127.0.0.1" } : {},
        certificates: name === "certificates",
      })
    );
  }
