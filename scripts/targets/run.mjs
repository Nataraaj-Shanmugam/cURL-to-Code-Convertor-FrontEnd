/**
 * Runs a generated project against a local mock server and checks what the server received against
 * expectations.json (written by generate.ts from cases.ts).
 *
 * Usage: node scripts/targets/run.mjs <out-dir> <project-dir-name> [--dotenv] -- <command> [args...]
 * The command runs in the project folder, with the values of the project's env.json in its environment; with
 * --dotenv they go in a .env file in the project folder instead (copied from .env.example and filled in, as a
 * user would), and the environment has none of them.
 * PORT picks the mock server's port (8787 by default); the tests are then pointed at it with BASE_URL, so
 * several projects can run at the same time.
 * Exit code 1 when the command fails or any case was not received as expected.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const dotenv = argv[2] === "--dotenv";
if (dotenv) argv.splice(2, 1);
const [outDir, projectName, sep, command, ...args] = argv;
if (!outDir || !projectName || sep !== "--" || !command) {
  console.error("Usage: node scripts/targets/run.mjs <out-dir> <project> [--dotenv] -- <command> [args...]");
  process.exit(2);
}
const port = Number(process.env.PORT ?? 8787);
const projectDir = resolve(outDir, projectName);
const expectations = JSON.parse(readFileSync(join(outDir, "expectations.json"), "utf8"));
const values = JSON.parse(readFileSync(join(projectDir, "env.json"), "utf8"));
let env = values;
if (dotenv) {
  // .env.example with each NAME= filled in, the way its comment tells users to make .env
  const example = readFileSync(join(projectDir, ".env.example"), "utf8");
  const filled = example.replace(/^([A-Za-z_][A-Za-z0-9_]*)=$/gm, (line, name) =>
    name in values ? `${name}=${values[name]}` : line
  );
  writeFileSync(join(projectDir, ".env"), filled);
  // None of the values in the environment, so the tests can only find them in .env
  env = Object.fromEntries(Object.keys(values).map((name) => [name, ""]));
}

const received = [];
const server = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const url = new URL(req.url, "http://localhost");
    received.push({
      method: req.method,
      path: url.pathname,
      query: [...url.searchParams.entries()],
      headers: req.headers,
      body: Buffer.concat(chunks),
    });
    const redirect = /^\/(c\d+)\/redirect$/.exec(url.pathname);
    if (redirect) {
      res.writeHead(302, { Location: `/${redirect[1]}/target` });
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, path: url.pathname }));
  });
});
await new Promise((done) => server.listen(port, "127.0.0.1", done));

const code = await new Promise((done) => {
  const child = spawn(command, args, {
    cwd: projectDir,
    stdio: "inherit",
    env: { ...process.env, ...(port === 8787 ? {} : { BASE_URL: `http://localhost:${port}` }), ...env },
    shell: process.platform === "win32",
  });
  child.on("exit", (c) => done(c ?? 1));
  child.on("error", (e) => {
    console.error(e);
    done(1);
  });
});
server.close();

/** JSON text without the whitespace between tokens (strings are left as they are). */
function compactJson(text) {
  return text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (m) => (m.startsWith('"') ? m : ""));
}

function multipartParts(body, contentType) {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? "");
  if (!boundary) return null;
  const marker = `--${boundary[1] ?? boundary[2]}`;
  const text = body.toString("latin1");
  return text
    .split(marker)
    .slice(1, -1)
    .map((raw) => {
      const part = raw.replace(/^\r\n/, "").replace(/\r\n$/, "");
      const split = part.indexOf("\r\n\r\n");
      const head = part.slice(0, split);
      const content = Buffer.from(part.slice(split + 4), "latin1").toString("utf8");
      const name = /name="([^"]*)"/.exec(head)?.[1];
      const filename = /filename="([^"]*)"/.exec(head)?.[1];
      return filename === undefined ? { name, content } : { name, filename, content };
    });
}

const failures = [];
for (const [id, want] of Object.entries(expectations)) {
  const got = received.find((r) => r.path === want.path && r.method === want.method);
  const fail = (what) => failures.push(`${id}: ${what}`);
  if (!got) {
    fail(
      `no ${want.method} ${want.path} received (got: ${
        received
          .filter((r) => r.path.startsWith(`/${id}/`))
          .map((r) => `${r.method} ${r.path}`)
          .join(", ") || "nothing"
      })`
    );
    continue;
  }
  if (want.query && !isDeepStrictEqual(got.query, want.query))
    fail(`query ${JSON.stringify(got.query)} != ${JSON.stringify(want.query)}`);
  for (const [name, value] of Object.entries(want.headers ?? {}))
    if (got.headers[name] !== value)
      fail(`header ${name}: ${JSON.stringify(got.headers[name])} != ${JSON.stringify(value)}`);
  for (const name of want.absentHeaders ?? [])
    if (name in got.headers) fail(`header ${name} should not be sent`);
  if (want.json !== undefined) {
    let parsed;
    try {
      parsed = JSON.parse(got.body.toString("utf8"));
    } catch {
      parsed = Symbol("not JSON");
    }
    if (!isDeepStrictEqual(parsed, want.json))
      fail(`body ${got.body.toString("utf8")} != ${JSON.stringify(want.json)}`);
  }
  if (want.text !== undefined && got.body.toString("utf8") !== want.text)
    fail(`body ${JSON.stringify(got.body.toString("utf8"))} != ${JSON.stringify(want.text)}`);
  if (want.form) {
    const pairs = [...new URLSearchParams(got.body.toString("utf8")).entries()];
    if (!isDeepStrictEqual(pairs, want.form)) fail(`form ${JSON.stringify(pairs)} != ${JSON.stringify(want.form)}`);
  }
  // JSON whose numbers must arrive digit for digit; spacing between tokens may differ.
  if (want.jsonText !== undefined && compactJson(got.body.toString("utf8")) !== want.jsonText)
    fail(`body ${JSON.stringify(got.body.toString("utf8"))} != ${JSON.stringify(want.jsonText)}`);
  if (want.parts) {
    const parts = multipartParts(got.body, got.headers["content-type"]);
    if (!isDeepStrictEqual(parts, want.parts))
      fail(`parts ${JSON.stringify(parts)} != ${JSON.stringify(want.parts)}`);
  }
}

console.log(`\n${projectName}: command exited with ${code}; ${received.length} requests received.`);
if (failures.length) {
  console.error(
    `${failures.length} case(s) were not received as expected:\n${failures.map((f) => `  - ${f}`).join("\n")}`
  );
  process.exit(1);
}
if (code !== 0) process.exit(code);
console.log(`${projectName}: all ${Object.keys(expectations).length} cases received as expected.`);
