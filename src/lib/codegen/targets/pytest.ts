/**
 * Python API tests with pytest and requests: one test module with a test function per request, and a
 * requirements.txt to install the two libraries.
 */
import type { BodyPiece } from "../bodyText";
import type { RequestModel, Val } from "../model";
import {
  MAX_LITERAL_VALUES,
  baseName,
  countValues,
  envFile,
  fileBodyWarning,
  loggedHeader,
  loggedRequest,
  literal,
  modelWarnings,
  numbersFitPython,
  pathParamValue,
  requestHeaders,
  snakeCase,
  testSecrets,
  urlPieces,
} from "./common";
import type { TargetFile, TargetModule, TargetOptions, TestCase } from "./info";

const REQUIREMENTS = ["requests>=2.32,<3", "pytest>=8", ""].join("\n");

/** A Python string literal. JSON's escapes are all valid in Python. */
export const pyString = (text: string): string => JSON.stringify(text);

export const PY_SYNTAX = {
  string: pyString,
  key: pyString,
  null: "None",
  bool: (b: boolean) => (b ? "True" : "False"),
  step: "    ",
};

/** Whether Python would write this number in another way than it is given: 10.00, 1e5, 0.00001. */
export const exactNumber = (text: string): boolean =>
  text === "-0" ||
  (/[.eE]/.test(text) &&
    (String(Number(text)) !== text ||
      Number.isInteger(Number(text)) ||
      Math.abs(Number(text)) < 1e-4));

/** A Python expression for a value with secrets: "Bearer " + env("API_TOKEN"). */
function pyVal(v: Val): string {
  const parts = v
    .filter((p) => p !== "")
    .map((p) => (typeof p === "string" ? pyString(p) : `env(${pyString(p.env)})`));
  return parts.length ? parts.join(" + ") : '""';
}

/** Milliseconds as seconds, without a trailing .0: 1500 -> 1.5. */
const seconds = (ms: number): string => String(ms / 1000);

export const KEYWORDS = new Set(
  (
    "False None True and as assert async await break class continue def del elif else except finally for " +
    "from global if import in is lambda nonlocal not or pass raise return try while with yield"
  ).split(" ")
);
const RESERVED = new Set([
  "url",
  "response",
  "start",
  "elapsed_ms",
  "env",
  "setting",
  "json",
  "re",
  "escape",
  "send",
  "pytest",
  "requests",
  "session",
  "os",
  "time",
  "quote",
  "urllib3",
  "Path",
]);

function pyName(raw: string, used: Set<string>, prefix: string): string {
  let name = snakeCase(raw) || prefix;
  if (!/^[A-Za-z_]/.test(name) || KEYWORDS.has(name)) name = `${prefix}_${name}`;
  let candidate = name;
  for (let n = 2; used.has(candidate) || RESERVED.has(candidate); n++) candidate = `${name}_${n}`;
  used.add(candidate);
  return candidate;
}

const oneLine = (text: string) => text.replace(/[\r\n\u2028\u2029]+/g, " ");

/** A body's text with a value put in at each hole. */
function pyPieces(pieces: ReadonlyArray<BodyPiece<Val>>, needs: Needs): string {
  return pieces
    .map((p) => {
      if (typeof p === "string") return pyString(p);
      const value = pyVal(p.value);
      if (p.encoding === "raw") return value;
      if (p.encoding === "json") {
        needs.json = true;
        return `json.dumps(${value})[1:-1]`;
      }
      if (p.encoding === "form") {
        needs.quote = true;
        return `quote(${value}, safe="")`;
      }
      needs.xml = true;
      return `escape(${value}, {'"': "&quot;"})`;
    })
    .join(" + ");
}

interface Needs {
  json: boolean;
  xml: boolean;
  time: boolean;
  quote: boolean;
  digest: boolean;
  insecure: boolean;
}

function emitTest(
  test: TestCase,
  name: string,
  opts: TargetOptions,
  needs: Needs,
  warnings: string[]
): string[] {
  const m: RequestModel = test.model;
  const I = "    ";
  const O = "        ";
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);
  const used = new Set<string>();

  if (test.title) add(`# ${oneLine(test.title)}`);
  add(`def ${name}():`);

  // URL with path parameters as variables the user fills in.
  const params: string[] = [];
  let todos = false;
  const pieces = urlPieces(m).map((p) => {
    if ("text" in p) return pyString(p.text);
    const local = pyName(p.param, used, "param");
    const { value, todo } = pathParamValue(m, p.param);
    todos ||= todo;
    params.push(`${I}${local} = ${pyString(value)}${todo ? "  # Replace with actual value" : ""}`);
    return local;
  });
  if (todos) add(`${I}# TODO: Set actual path parameter values`);
  if (params.length) add(...params, "");

  const args: string[] = [`${O}${pyString(m.method)},`, `${O}url,`];

  // Query parameters: a dict, or a list of pairs when a name repeats.
  if (m.query.length) {
    const names = m.query.map(([n]) => n);
    if (new Set(names).size === names.length)
      args.push(
        `${O}params={`,
        ...m.query.map(([n, v]) => `${O}    ${pyString(n)}: ${pyVal(v)},`),
        `${O}},`
      );
    else
      args.push(
        `${O}params=[`,
        ...m.query.map(([n, v]) => `${O}    (${pyString(n)}, ${pyVal(v)}),`),
        `${O}],`
      );
  }

  const headers = requestHeaders(m);
  if (headers.length)
    args.push(
      `${O}headers={`,
      ...headers.map(([n, v]) => `${O}    ${pyString(n)}: ${pyVal(v)},`),
      `${O}},`
    );

  // Body
  const b = m.body;
  if (m.multipart && m.parts.length) {
    const parts = m.parts.map((part) => {
      if (part.kind === "text")
        return `${O}    (${pyString(part.name)}, (None, ${pyVal(part.value)}${part.mime ? `, ${pyString(part.mime)}` : ""})),`;
      return `${O}    (${pyString(part.name)}, (${pyString(baseName(part.path))}, Path(${pyString(part.path)}).read_bytes(), ${pyString(part.mime ?? "application/octet-stream")})),`;
    });
    args.push(`${O}files=[`, ...parts, `${O}],`);
  } else if (b.kind === "files") {
    warnings.push(fileBodyWarning(m, "requests")!);
    if (b.pieces.length === 1)
      args.push(`${O}data=Path(${pyString(b.pieces[0]!.text)}).read_bytes(),`);
    else
      args.push(
        `${O}data=(${b.pieces
          .map((p) =>
            p.file ? `Path(${pyString(p.text)}).read_text(encoding="utf-8")` : pyString(p.text)
          )
          .join(" + ")}).encode("utf-8"),`
      );
  } else if (b.kind === "text") {
    const v = b.value;
    const asObject =
      !m.form &&
      v !== undefined &&
      v !== null &&
      typeof v === "object" &&
      numbersFitPython(v) &&
      countValues(v, MAX_LITERAL_VALUES) <= MAX_LITERAL_VALUES;
    // A str body goes out Latin-1 encoded (and fails past Latin-1); curl sends the bytes as typed, UTF-8.
    const holes = new Map(
      [...(b.holes ?? [])].map(([at, h]) => {
        if (h.encoding !== "raw") return [at, pyVal(h.value)];
        needs.json = true;
        return [at, `json.loads(${pyVal(h.value)})`];
      })
    );
    args.push(
      asObject
        ? `${O}json=${literal(v, O, PY_SYNTAX, holes)},`
        : b.pieces
          ? `${O}data=(${pyPieces(b.pieces, needs)}).encode("utf-8"),`
          : `${O}data=${pyString(b.text)}.encode("utf-8"),`
    );
  }

  const a = m.auth;
  if (a && !headers.some(([n]) => n.toLowerCase() === "authorization")) {
    if (a.type === "basic") args.push(`${O}auth=(${pyVal(a.user)}, ${pyVal(a.password)}),`);
    else if (a.type === "digest") {
      needs.digest = true;
      args.push(`${O}auth=HTTPDigestAuth(${pyVal(a.user)}, ${pyVal(a.password)}),`);
    } else
      warnings.push(
        `--${a.type} authentication is not generated: requests needs a separate package for it (requests-ntlm or requests-kerberos). Install one and pass its auth object as auth=.`
      );
  }

  if (m.proxy) {
    const p = m.proxy;
    const where = `${p.host}:${p.port}`;
    let server = pyString(`${p.scheme}://${where}`);
    if (p.user !== null) {
      needs.quote = true;
      server = `${pyString(`${p.scheme}://`)} + quote(${pyString(p.user)}, safe="") + ":" + quote(${pyVal(p.password ?? [""])}, safe="") + ${pyString(`@${where}`)}`;
    }
    args.push(`${O}proxies={"http": ${server}, "https": ${server}},  # -x`);
  }
  if (m.insecure) {
    needs.insecure = true;
    args.push(`${O}verify=False,  # -k`);
  }
  if (!m.followRedirects)
    args.push(`${O}allow_redirects=False,  # curl follows redirects only with -L`);

  if (m.connectMs || m.maxMs) {
    // --max-time covers connecting too.
    const connectMs = Math.min(m.connectMs || Infinity, m.maxMs || Infinity);
    const connect = seconds(connectMs);
    const read = m.maxMs ? seconds(m.maxMs) : "None";
    args.push(`${O}timeout=(${connect}, ${read}),  # --connect-timeout, --max-time`);
    if (m.maxMs)
      warnings.push(
        "--max-time becomes the read timeout: requests limits each wait for data, not the whole request."
      );
  } else args.push(`${O}timeout=30,  # requests waits forever without a timeout`);

  // A session only when the redirect limit differs from requests' default of 30.
  const limited = m.followRedirects && m.maxRedirects !== null && m.maxRedirects >= 0;
  let caller = "requests";
  if (limited) {
    add(
      `${I}session = requests.Session()`,
      `${I}session.max_redirects = ${m.maxRedirects}  # --max-redirs`
    );
    caller = "session";
  }
  const base = `setting(${pyString(m.baseSetting)}, ${pyString(m.baseUrl)})`;
  add(`${I}url = ${[base, ...pieces].join(" + ")}`, "");
  if (opts.assertResponseTime) {
    needs.time = true;
    add(`${I}start = time.perf_counter()`);
  }
  add(`${I}response = send(`, `${O}${caller}.request,`, ...args, `${I})`);
  if (opts.assertResponseTime) add(`${I}elapsed_ms = (time.perf_counter() - start) * 1000`);
  add("");

  if (opts.logging) {
    add(
      `${I}# Log the request and the response (secret header values are not printed)`,
      `${I}print(${pyString(loggedRequest(m))})`
    );
    for (const [hn, value] of headers) add(`${I}print(${pyString(loggedHeader(hn, value))})`);
    add(`${I}print("Status:", response.status_code)`, `${I}print("Response:", response.text)`, "");
  }
  if (opts.assertStatus)
    add(`${I}assert response.status_code == ${test.statusCode}, "Unexpected status code"`);
  if (opts.assertResponseTime)
    add(
      `${I}assert elapsed_ms < ${opts.maxResponseTimeMs}, f"Response took {elapsed_ms:.0f} ms, more than ${opts.maxResponseTimeMs} ms"`
    );
  while (out[out.length - 1] === "") out.pop();
  if (out[out.length - 1]!.startsWith("def ")) add(`${I}pass`);
  return out;
}

const ENV_HELPER = [
  "def env(name):",
  '    """Reads a secret from an environment variable, or from a .env file in the folder the tests run from',
  '    (copy .env.example to .env and fill it in; keep .env out of version control)."""',
  "    value = os.environ.get(name) or _dot_env().get(name)",
  "    if not value:",
  '        raise RuntimeError(f"Set the {name} environment variable or add it to a .env file")',
  "    # A line break at the end comes from the file or command that set it, and no header can carry one.",
  '    return value.rstrip("\\r\\n")',
  "",
  "",
];

const SETTING_HELPER = [
  "def setting(name, fallback):",
  '    """A setting that changes by environment: an environment variable or a line of .env, or else the default."""',
  "    return (os.environ.get(name) or _dot_env().get(name) or fallback).strip()",
  "",
  "",
  "_DOT_ENV = None",
  "",
  "",
  "def _dot_env():",
  '    """The NAME=value lines of .env, read once; empty when there is no .env file."""',
  "    global _DOT_ENV",
  "    if _DOT_ENV is None:",
  "        _DOT_ENV = {}",
  '        path = Path(".env")',
  "        if path.is_file():",
  '            for line in path.read_text(encoding="utf-8-sig").splitlines():',
  "                entry = line.strip()",
  '                if entry.startswith("export") and entry[6:7].isspace():',
  "                    entry = entry[7:].strip()",
  '                name, sep, value = entry.partition("=")',
  '                if not sep or entry.startswith("#") or not name.strip():',
  "                    continue",
  "                value = value.strip()",
  "                # \"quoted\" or 'quoted' (an optional # comment after it), else up to a # comment",
  '                quoted = re.match(r"^([\\"\'])(.*?)\\1(?:\\s+#.*)?$", value)',
  '                value = quoted.group(2) if quoted else re.sub(r"(^|\\s+)#.*$", "", value)',
  "                _DOT_ENV[name.strip()] = value",
  "    return _DOT_ENV",
];

// requests' error holds the address with its query, and pytest's traceback prints the headers of every call on
// the way down. pytrace=False leaves the traceback out, whatever
// --tb or --showlocals says; --full-trace still prints it, so the options are emptied first.
const SEND_HELPER = [
  "def send(request, method, url, **options):",
  '    """Sends the request. When no answer comes (connection refused, unknown host, bad certificate, timeout), the',
  "    test fails with the reason only: the error from requests and pytest's traceback also show the headers,",
  '    secrets included."""',
  "    try:",
  "        return request(method, url, **options)",
  "    except Exception as error:",
  "        reason = type(error).__name__",
  "        cause = error",
  "        while cause:  # the system's own words for it, such as Connection refused",
  '            if getattr(cause, "strerror", None):',
  '                reason = f"{type(error).__name__}: {cause.strerror}"',
  "            cause = cause.__cause__ or cause.__context__",
  "    options.clear()  # --full-trace prints this function's variables",
  '    pytest.fail(f"Request failed: {reason}", pytrace=False)',
];

export function emit(
  tests: readonly TestCase[],
  opts: TargetOptions
): ReturnType<TargetModule["emit"]> {
  const needs: Needs = {
    json: false,
    xml: false,
    time: false,
    quote: false,
    digest: false,
    insecure: false,
  };
  const names = new Set<string>();
  const perTest: string[][] = [];
  const bodies = tests.map((t) => {
    const w: string[] = [];
    let name = snakeCase(t.name);
    if (!name.startsWith("test")) name = `test_${name}`;
    name = pyName(name, names, "test");
    const lines = emitTest(t, name, opts, needs, w);
    perTest.push(w);
    return lines.join("\n");
  });
  const warnings = modelWarnings(tests, (t) => perTest[tests.indexOf(t)]!);
  const secrets = testSecrets(tests).length > 0;

  const std = [
    ...(needs.json ? ["import json"] : []),
    "import os",
    "import re",
    ...(needs.time ? ["import time"] : []),
    "from pathlib import Path",
    ...(needs.quote ? ["from urllib.parse import quote"] : []),
    ...(needs.xml ? ["from xml.sax.saxutils import escape"] : []),
  ];
  const third = [
    "import pytest",
    "import requests",
    ...(needs.insecure ? ["import urllib3"] : []),
    ...(needs.digest ? ["from requests.auth import HTTPDigestAuth"] : []),
  ];
  const header = [...std, "", ...third];
  if (needs.insecure)
    header.push(
      "",
      "# -k: the tests skip certificate checks, so hide the warning requests prints for each request.",
      "urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)"
    );

  const base = snakeCase(opts.className || "ApiTest") || "api_test";
  const fileName = `${base.startsWith("test_") ? base : `test_${base}`}.py`;
  const code = [
    ...header,
    "",
    "",
    ...(secrets ? ENV_HELPER : []),
    ...SETTING_HELPER,
    "",
    "",
    ...SEND_HELPER,
    "",
    "",
    bodies.join("\n\n\n"),
    "",
  ].join("\n");

  const files: TargetFile[] = [
    { tab: "test", label: fileName, name: fileName, content: code, language: "python" },
    {
      tab: "build",
      label: "requirements.txt",
      name: "requirements.txt",
      content: REQUIREMENTS,
      hint: "Download All saves the project as a .zip: run pip install -r requirements.txt in its folder, then pytest.",
    },
  ];
  const env = envFile(tests);
  if (env) files.push(env);
  return { files, warnings };
}

const target: TargetModule = { emit };
export default target;
