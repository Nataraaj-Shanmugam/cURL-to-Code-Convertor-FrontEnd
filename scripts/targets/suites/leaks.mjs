/**
 * Runs a generated suite so that every test fails, in the ways that make libraries print what they sent, and looks
 * for the made-up secrets in the console output and in every report file.
 * Usage: node scripts/targets/suites/leaks.mjs <project-dir> -- <command> [args...]
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { makeCertificates } from "./certificates.mjs";
import { escaped, startApi, startEcho } from "./server.mjs";

const [dir, sep, command, ...args] = process.argv.slice(2);
if (!dir || sep !== "--" || !command) {
  console.error(
    "Usage: node scripts/targets/suites/leaks.mjs <project-dir> -- <command> [args...]"
  );
  process.exit(2);
}
const port = Number(process.env.PORT ?? 8887);
const project = resolve(dir);
const { env, values, hosts, certificates } = JSON.parse(
  readFileSync(join(project, "harness.json"), "utf8")
);
if (certificates) makeCertificates(project, values.CLIENT_KEY_PASSWORD);

/** Every way a secret can be written in a report. */
const forms = Object.entries(values)
  .filter(([, value]) => value.startsWith("LIVE"))
  .flatMap(([name, value]) =>
    [
      ...new Set([
        value,
        JSON.stringify(value).slice(1, -1),
        encodeURIComponent(value),
        escaped(value),
        escaped(value).replace(/"/g, "&quot;"),
        Buffer.from(value).toString("base64").replace(/=+$/, ""),
        Buffer.from(`asha:${value}`).toString("base64").replace(/=+$/, ""),
      ]),
    ].map((form) => [name, form])
  );
const TOKENS = /(tok|sid|csrf)-MADEUP-\d+-live/;

const found = [];
function look(where, text) {
  for (const [name, form] of forms) if (text.includes(form)) found.push(`${name} in ${where}`);
  const token = TOKENS.exec(text);
  if (token) found.push(`the token ${token[0]} in ${where}`);
}

/** Playwright's HTML report keeps its data as a .zip inside the page. */
function unzipped(page) {
  const data = /data:application\/zip;base64,([A-Za-z0-9+/=]+)/.exec(page)?.[1];
  if (!data) return "";
  const zip = Buffer.from(data, "base64");
  let out = "";
  // Each entry of the central directory: signature, sizes, name, and where the entry's data starts.
  for (let at = zip.indexOf("PK\x01\x02"); at >= 0; at = zip.indexOf("PK\x01\x02", at + 46)) {
    const size = zip.readUInt32LE(at + 20);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const content = zip.subarray(start, start + size);
    out += zip.readUInt16LE(at + 10)
      ? inflateRawSync(content).toString("utf8")
      : content.toString();
  }
  if (!out) throw new Error("The HTML report could not be read");
  return out;
}

const OURS = /^(node_modules|harness\.json|certs|\.env.*|\.git)$/;
function* files(folder, since) {
  for (const name of readdirSync(folder)) {
    if (OURS.test(name)) continue;
    const path = join(folder, name);
    const stat = statSync(path);
    if (stat.isDirectory()) yield* files(path, since);
    else if (stat.mtimeMs >= since) yield path;
  }
}

const MODES = {
  "no answer": async () => ({ stop() {} }),
  "an error that repeats the request": () => startEcho(port),
  "a clean-up that fails": () => startApi(port, values, { failDeletes: true }),
};
let quiet = 0;
for (const [mode, start] of Object.entries(MODES)) {
  const api = await start();
  const since = Date.now() - 1000;
  let output = "";
  const code = await new Promise((done) => {
    const child = spawn(command, args, {
      cwd: project,
      env: {
        ...process.env,
        LC_ALL: "C.UTF-8",
        ...env,
        BASE_URL: `${certificates ? "https" : "http"}://localhost:${port}`,
        ...Object.fromEntries(
          Object.entries(hosts).map(([name, host]) => [name, `${host}:${port}`])
        ),
      },
    });
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("exit", (c) => done(c ?? 1));
    child.on("error", () => done(1));
  });
  api.stop();
  look(`the console (${mode})`, output);
  let count = 0;
  for (const path of files(project, since)) {
    count++;
    const text = readFileSync(path, "utf8");
    look(
      `${path.slice(project.length + 1)} (${mode})`,
      text + readFileSync(path, "latin1") + unzipped(text)
    );
  }
  if (code === 0) quiet++;
  console.log(`${dir}, ${mode}: exit ${code}, ${output.length} characters and ${count} files read`);
  if (process.env.SHOW) console.log(output);
}
if (quiet > 1) found.push(`${quiet} runs passed that had to fail`);
if (found.length) {
  console.error(`Secrets found:\n${[...new Set(found)].map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}
