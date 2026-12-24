/**
 * Runs a project written by leaks.ts, whose requests get no answer (connection refused, unknown host, bad
 * certificate, timeout, proxy down) or the wrong status, and searches everything the run printed and every file it
 * wrote (Surefire and JUnit XML, Playwright's HTML, JSON and blob reports, error-context.md) for the made-up secrets.
 *
 * Usage: node scripts/targets/leaks.mjs <out-dir> <project-dir-name> -- <command> [args...]
 * Exit code 1 when a secret is found, or when a test that should have failed did not run.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";

const [outDir, projectName, sep, command, ...args] = process.argv.slice(2);
if (!outDir || !projectName || sep !== "--" || !command) {
  console.error("Usage: node scripts/targets/leaks.mjs <out-dir> <project> -- <command> [args...]");
  process.exit(2);
}
const projectDir = resolve(outDir, projectName);
const { secrets, tests } = JSON.parse(readFileSync(join(projectDir, "leaks.json"), "utf8"));
const env = JSON.parse(readFileSync(join(projectDir, "env.json"), "utf8"));

/** Installed packages, and the compiled copies of the tests. */
const SKIPPED = new Set(["node_modules", "__pycache__", "test-classes"]);
/** Every file under `dir` but those. */
function filesIn(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : filesIn(path);
    return entry.isFile() ? [path] : [];
  });
}
// The generated files, which may hold secrets; the run's own files are searched afterwards.
const before = new Map(filesIn(projectDir).map((path) => [path, statSync(path).mtimeMs]));

// A certificate nothing trusts, made for this run.
const certDir = mkdtempSync(join(tmpdir(), "leaks-"));
const made = spawnSync(
  "openssl",
  ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost"].concat([
    "-keyout",
    join(certDir, "key.pem"),
    "-out",
    join(certDir, "cert.pem"),
  ])
);
if (made.status !== 0) throw new Error(`openssl failed: ${made.stderr}`);
const tls = {
  key: readFileSync(join(certDir, "key.pem")),
  cert: readFileSync(join(certDir, "cert.pem")),
};
rmSync(certDir, { recursive: true });

const sockets = new Set();
const servers = [
  [
    createServer((req, res) =>
      req.url.startsWith("/redirect")
        ? res.writeHead(302, { Location: `http://${req.headers.host}${req.url}` }).end()
        : res.writeHead(500).end("{}")
    ),
    8787,
  ],
  [createTcpServer((s) => void sockets.add(s.on("error", () => {}))), 8788], // accepts and never answers
  [createTlsServer(tls, (_req, res) => res.end("{}")).on("tlsClientError", () => {}), 8943],
];
await Promise.all(
  servers.map(([server, port]) => new Promise((done) => server.listen(port, "localhost", done)))
);

let output = "";
const code = await new Promise((done) => {
  const child = spawn(command, args, { cwd: projectDir, env: { ...process.env, ...env } });
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => {
      output += chunk;
    });
  child.on("exit", (c) => done(c ?? 1));
  child.on("error", (e) => {
    output += String(e);
    done(-1);
  });
});
sockets.forEach((s) => s.destroy());
servers.forEach(([server]) => server.close());

/** The files inside a .zip, by the central directory: [name, content]. */
function unzip(zip) {
  const end = zip.lastIndexOf("PK\x05\x06", undefined, "latin1");
  const out = [];
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const [method, size] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20)];
    const [name, extra, comment] = [28, 30, 32].map((o) => zip.readUInt16LE(at + o));
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    out.push([
      zip.toString("utf8", at + 46, at + 46 + name),
      method === 8 ? inflateRawSync(data) : data,
    ]);
    at += 46 + name + extra + comment;
  }
  return out;
}

/** What to search in a file: its text, and the text of the zips it is or holds (Playwright packs its reports). */
function contents(path) {
  const data = readFileSync(path);
  const label = relative(projectDir, path);
  const zips = data.subarray(0, 4).equals(Buffer.from("PK\x03\x04", "latin1")) ? [data] : [];
  for (const m of data
    .toString("latin1")
    .matchAll(/data:application\/zip;base64,([A-Za-z0-9+/=]+)/g))
    zips.push(Buffer.from(m[1], "base64"));
  const inner = zips.flatMap((zip) => unzip(zip).map(([name, d]) => [`${label} > ${name}`, d]));
  return [[label, data], ...inner];
}

const written = filesIn(projectDir).filter((path) => before.get(path) !== statSync(path).mtimeMs);
const searched = [["console", Buffer.from(output)], ...written.flatMap(contents)];
const found = [];
for (const [label, data] of searched) {
  const text = data.toString("utf8");
  const hits = secrets.filter((s) => text.includes(s) || text.includes(encodeURIComponent(s)));
  if (hits.length) found.push(`${label}: ${hits.join(", ")}`);
}
const reports = searched.map(([, data]) => data.toString("utf8")).join("\n");
const missing = tests.filter(
  (name) =>
    !reports.includes(name) && !reports.includes(name.replace(/([A-Z])/g, "_$1").toLowerCase())
);

if (process.env.LEAKS_VERBOSE) console.log(output);
console.log(
  `${projectName}: command exited with ${code}; searched the console and ${searched.length - 1} files for ${secrets.length} secrets.`
);
if (code === 0 || missing.length) {
  console.error(output);
  console.error(`The tests should have run and failed. Not seen: ${missing.join(", ") || "none"}`);
  process.exit(1);
}
if (found.length) {
  console.error(`Secrets found:\n${found.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}
console.log(`${projectName}: no secret in the output or the reports.`);
