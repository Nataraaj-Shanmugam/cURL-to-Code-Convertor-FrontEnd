/**
 * Writes one project per target whose requests get no answer, for scripts/targets/leaks.mjs to run and search for
 * secrets in what the tests print and in their report files. Every request carries made-up secrets of each kind.
 * Usage: npx vite-node scripts/targets/leaks.ts <out-dir>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseCurl } from "@/lib/curl/parser";
import type { SecretPart } from "@/lib/codegen/model";
import {
  assembleBatch,
  DEFAULT_BATCH_SETTINGS,
  generateBatchItem,
  needsTargetModule,
  type BatchJob,
  type BatchSettings,
} from "@/lib/codegen/batch";
import { loadTarget } from "@/lib/codegen/targets/load";
import { downloadPlan, resultFromBatch } from "@/lib/utils/codeGeneration";

const out = process.argv[2] ?? "leak-projects";

/** Where nothing answers. The ports are the ones leaks.mjs listens on, and 9, which nothing listens on. */
const FAILURES: Record<string, string> = {
  refused: "http://localhost:9",
  unknownHost: "http://no-such-host.invalid",
  badCertificate: "https://localhost:8943",
  timeout: "http://localhost:8788",
  // An answer with the wrong status fails the test too, in the assertion.
  wrongStatus: "http://localhost:8787",
};

const secrets: string[] = [];
const atob64 = (text: string): string => Buffer.from(text, "base64").toString("latin1");
/** A made-up secret, built here so no credential-shaped literal sits in the repository. */
const made = (kind: string, failure: string): string => {
  const value = ["MADEUP", kind, failure].join("-");
  secrets.push(value);
  return value;
};

const curls: Array<[string, string]> = Object.entries(FAILURES).flatMap(([failure, base]) => {
  // The user name is written in the test, so only the password and the encoded pair are secrets.
  const user = `user-${failure}`;
  const password = made("password", failure);
  secrets.push(Buffer.from(`${user}:${password}`).toString("base64"));
  return [
    [
      `${failure}Token`,
      `curl --max-time 3 '${base}/orders?api_key=${made("query", failure)}' -H 'Authorization: Bearer ${made("bearer", failure)}' -H 'X-Api-Key: ${made("apikey", failure)}' -b 'session_id=${made("cookie", failure)}' -d '{"item":"book"}'`,
    ],
    [`${failure}Login`, `curl --max-time 3 -u ${user}:${password} '${base}/me'`],
    [
      `${failure}Form`,
      `curl --max-time 3 --oauth2-bearer ${made("oauth", failure)} '${base}/upload' -F 'password=${made("form", failure)}' -F 'note=hello'`,
    ],
  ] as Array<[string, string]>;
});
// Secrets in the body, which are written into the test.
const written = new Set<string>();
const inTest = (kind: string): string => {
  const value = made(kind, "body");
  written.add(value);
  return value;
};
curls.push(
  [
    "bodyForm",
    `curl 'http://localhost:9/token' -d 'grant_type=password&username=bob&password=${inTest("formlogin")}&client_secret=${inTest("client")}'`,
  ],
  [
    "bodyJson",
    `curl 'http://localhost:9/login' -H 'Content-Type: application/json' -d '{"user":"bob","password":"${inTest("jsonlogin")}"}'`,
  ],
  [
    "bodyPart",
    `curl 'http://localhost:9/up' -F 'data={"password":"${inTest("part")}"};type=application/json'`,
  ],
  ["userKey", `curl 'http://localhost:9/charges' -u '${made("userkey", "refused")}:' -d amount=5`],
  [
    "bodyPayload",
    `curl 'http://localhost:9/hook' --data-urlencode 'payload={"password":"${inTest("payload")}"}'`,
  ],
  [
    "bodyLines",
    `curl 'http://localhost:9/_bulk' -H 'Content-Type: application/x-ndjson' -d '{"password":"${inTest("lines")}"}'`,
  ],
  ["oddPath", `curl 'http://localhost:9/a|b?api_key=${made("query", "path")}'`],
  [
    "refererUrl",
    `curl 'http://localhost:8787/orders' -H 'Referer: https://r.example/?token=${inTest("referer")}'`,
  ],
  // The server sends it back to the same address, for ever.
  [
    "redirectLoop",
    `curl -L --max-time 20 'http://localhost:8787/redirect?api_key=${made("query", "redirect")}'`,
  ],
  [
    "brokenToken",
    `curl 'http://localhost:9/orders' -H 'Authorization: Bearer ${made("bearer", "broken")}'`,
  ],
  ["newlineToken", `curl 'http://localhost:9/orders' -H 'X-Api-Key: ${made("apikey", "newline")}'`]
);
// A proxy that is down, with a sign-in of its own.
curls.push([
  "proxyRefused",
  `curl --max-time 3 -x 'http://proxyuser:${made("proxy", "refused")}@localhost:9' 'http://localhost:8787/orders' -H 'Authorization: Bearer ${made("bearer", "proxy")}'`,
]);

const PROJECTS: Array<{ dir: string } & Partial<BatchSettings>> = [
  { dir: "java-restassured", target: "java-restassured", javaVersion: "17", pom: "full" },
  {
    dir: "java-restassured-junit5",
    target: "java-restassured",
    javaVersion: "17",
    pom: "full",
    testFramework: "junit5",
    useFluentApi: true,
  },
  { dir: "java-httpclient", target: "java-httpclient", javaVersion: "17" },
  { dir: "playwright-java", target: "playwright-java", javaVersion: "17" },
  {
    dir: "playwright-java-junit5",
    target: "playwright-java",
    javaVersion: "17",
    testFramework: "junit5",
  },
  { dir: "playwright-ts", target: "playwright-ts" },
  { dir: "python-pytest", target: "python-pytest" },
  // "Secrets as environment variables" off: they are all written into the tests, and still not printed. Playwright
  // TypeScript is left out, since its reports quote the lines of the test that failed.
  {
    dir: "java-restassured-inline",
    target: "java-restassured",
    javaVersion: "17",
    pom: "full",
    secretsAsEnv: false,
  },
  {
    dir: "java-httpclient-inline",
    target: "java-httpclient",
    javaVersion: "17",
    secretsAsEnv: false,
  },
  {
    dir: "playwright-java-inline",
    target: "playwright-java",
    javaVersion: "17",
    secretsAsEnv: false,
  },
  { dir: "python-pytest-inline", target: "python-pytest", secretsAsEnv: false },
];

/** Secrets of the requests that get an answer, with the wrong status: the test's own assertion fails. */
const answered = new Set(
  secrets.filter((s) => /wrongStatus|referer/.test(s) || /wrongStatus/.test(atob64(s)))
);
/**
 * Secrets that a report shows because it quotes the lines of the test that failed, as every pytest and Playwright
 * TypeScript report does. The generator warns about secrets written in a test.
 */
const quoted = (dir: string, secret: string): boolean => {
  // python-pytest also runs with --full-trace, which quotes every line; python-pytest-inline covers the plain run.
  if (dir === "playwright-ts" || dir === "python-pytest") return written.has(secret);
  return dir === "python-pytest-inline" && answered.has(secret);
};

/** What a variable set from a file or by a broken copy holds: a line break at the end, or inside. */
const damaged = (value: string): string =>
  value.endsWith("newline") ? `${value}\n` : value.endsWith("broken") ? `${value}\nrest` : value;

for (const { dir, ...settings } of PROJECTS) {
  const job: BatchJob = {
    className: "LeakTest",
    settings: { ...DEFAULT_BATCH_SETTINGS, ...settings },
    items: curls.map(([name, curl]) => ({
      id: name,
      name,
      parsed: parseCurl(curl),
      methodName: name,
      statusCode: "200",
    })),
  };
  const registry: SecretPart[] = [];
  const results = job.items.map((_, i) => generateBatchItem(job, i, registry));
  const emitter = needsTargetModule(job) ? await loadTarget(job.settings.target) : undefined;
  const batch = assembleBatch(job, results, registry, emitter);
  if (batch.failures.length) throw new Error(`${dir}: ${JSON.stringify(batch.failures)}`);
  const plan = downloadPlan(resultFromBatch(batch, job.className, job.settings.testFramework));
  for (const file of plan.files) {
    const path = join(out, dir, file.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.content);
  }
  writeFileSync(
    join(out, dir, "env.json"),
    JSON.stringify(Object.fromEntries(registry.map((s) => [s.env, damaged(s.value)])), null, 2)
  );
  writeFileSync(
    join(out, dir, "leaks.json"),
    JSON.stringify(
      {
        secrets: secrets.filter((s) => !quoted(dir, s)),
        tests: curls.map(([name]) => name),
      },
      null,
      2
    )
  );
  // Playwright writes the reports a CI service would keep, after the project's own reporters.
  if (dir === "playwright-ts")
    writeFileSync(
      join(out, dir, "all-reports.config.ts"),
      `import base from "./playwright.config.ts";
export default {
  ...base,
  reporter: [
    ...(base.reporter as []),
    ["json", { outputFile: "reports/report.json" }],
    ["junit", { outputFile: "reports/junit.xml" }],
    ["blob", { outputDir: "reports/blob" }],
  ],
};
`
    );
}
