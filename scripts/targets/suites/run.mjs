/**
 * Runs a generated suite against the API of server.mjs and compares what it received with what the pasted
 * requests and their rows say it should.
 * Usage: node scripts/targets/suites/run.mjs <project-dir> [--dotenv | --environment=<name>] -- <command> [args...]
 * With --dotenv the values are in a .env file only, copied from .env.example and filled in as a person would;
 * with --environment=qa they are in .env.qa, and TEST_ENV=qa is all the tests are told. PORT picks the API's port.
 */
import { spawn } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { makeCertificates } from "./certificates.mjs";
import { startApi, startPartnerApi } from "./server.mjs";

const argv = process.argv.slice(2);
const mode = /^--(dotenv|environment=(\w+))$/.exec(argv[1] ?? "");
if (mode) argv.splice(1, 1);
const [dir, sep, command, ...args] = argv;
if (!dir || sep !== "--" || !command) {
  console.error(
    "Usage: node scripts/targets/suites/run.mjs <project-dir> [--dotenv | --environment=<name>] -- <command>"
  );
  process.exit(2);
}
const port = Number(process.env.PORT ?? 8787);
const project = resolve(dir);
const { env, values, expected, json, hosts, certificates } = JSON.parse(
  readFileSync(join(project, "harness.json"), "utf8")
);
const api = certificates
  ? await startPartnerApi(port, makeCertificates(project, values.CLIENT_KEY_PASSWORD))
  : await startApi(port, values);
const settings = {
  BASE_URL: `${certificates ? "https" : "http"}://localhost:${port}`,
  ...Object.fromEntries(Object.entries(hosts).map(([name, host]) => [name, `${host}:${port}`])),
  ...(certificates && { NODE_EXTRA_CA_CERTS: join(project, "certs/ca.pem") }),
};

/** The values as the environment of the tests, or as one of the project's own files with the environment empty. */
let given = { ...env, ...settings };
let file;
if (mode) {
  const suffix = mode[2] ? `.${mode[2]}` : "";
  file = join(project, `.env${suffix}`);
  const example = readFileSync(join(project, `.env${suffix}.example`), "utf8");
  writeFileSync(
    file,
    example.replace(/^(?:# )?([A-Za-z_]\w*)=.*$/gm, (line, name) =>
      name in given ? `${name}=${given[name]}` : line
    )
  );
  const inFile = new Set(
    example.match(/^(?:# )?[A-Za-z_]\w*(?==)/gm)?.map((n) => n.replace("# ", ""))
  );
  given = Object.fromEntries(Object.entries(given).filter(([name]) => !inFile.has(name)));
  if (mode[2]) given.TEST_ENV = mode[2];
}

const code = await new Promise((done) => {
  const child = spawn(command, args, {
    cwd: project,
    stdio: "inherit",
    env: { ...process.env, LC_ALL: "C.UTF-8", ...given },
  });
  child.on("exit", (c) => done(c ?? 1));
  child.on("error", (e) => {
    console.error(e);
    done(1);
  });
});
api.stop();
if (file) rmSync(file, { force: true });

function normal(line) {
  const r = JSON.parse(line);
  const [path, query] = r.url.split("?");
  const headers = Object.fromEntries(
    Object.entries(r.headers).sort(([a], [b]) => (a < b ? -1 : 1))
  );
  if (headers.cookie) headers.cookie = headers.cookie.split("; ").sort().join("; ");
  return JSON.stringify({
    ...r,
    url: query ? `${path}?${query.split("&").sort().join("&")}` : path,
    headers,
  });
}

const failures = [];
if (certificates) {
  if (api.received.join() !== "asha") failures.push(`the certificate of ${api.received}`);
} else if (expected) {
  const left = api.received.map(normal);
  // Without a JSON library the rows that change a JSON body are not generated.
  for (const line of expected) {
    const at = left.indexOf(line);
    if (at >= 0) left.splice(at, 1);
    else if (json || !/^[{[]/.test(JSON.parse(line).body)) failures.push(`not received: ${line}`);
  }
  left.forEach((line) => failures.push(`not expected: ${line}`));
} else if (api.openOrders()) failures.push(`${api.openOrders()} orders were not cleaned up`);

console.log(`\n${dir}: command exited with ${code}; ${api.received.length} requests received.`);
if (failures.length) {
  console.error(`${failures.length} differences:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}
process.exit(code);
