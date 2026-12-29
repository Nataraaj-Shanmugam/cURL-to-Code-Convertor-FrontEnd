/**
 * Parses a curl command (bash, zsh, Windows cmd, PowerShell's curl.exe, or PowerShell's
 * Invoke-WebRequest) into the request model the code generators use. It runs in the browser and
 * replaces the 3.0 back end's /api/parse, keeping its output shape, with these fixes:
 *
 * - A Cookie header is moved into `cookies` instead of being kept twice (B5).
 * - Blank query values are kept: `?a=&b` gives a: "" and b: "" (B6).
 * - Headers match case-insensitively. Repeated list headers such as Accept are combined; for other
 *   headers the last value wins (B7). `-H 'X:'` removes header X and `-H 'X;'` sends it empty, as curl does.
 * - `--form-string f=v` is a text field, whatever its value starts with (3.0 dropped it).
 * - `-F 'f=v;type=...'` keeps the type for text fields, `-F 'f=<file'` and `-d @-` give placeholders (B8).
 * - A URL with no scheme defaults to http:// with a warning; a second URL and `-H @file` are warned about;
 *   unsupported-flag warnings keep their order.
 */
import { powershellWebRequestArgs } from "@/lib/curl/powershell";
import { tokenizeCurl } from "@/lib/curl/tokenizer";
import { FORM_MODIFIERS, readFormWord } from "@/lib/curl/formField";
import { parseQuery, putKey, quote, splitUrl, splitUserinfo, unquote } from "@/lib/curl/url";
import type { ParsedCurl } from "@/types/curl";

export type CurlParseErrorCode = "EMPTY_COMMAND" | "TOKENIZATION_ERROR" | "MISSING_URL" | "INVALID_URL" | "PARSER_ERROR";

export class CurlParseError extends Error {
  readonly code: CurlParseErrorCode;
  readonly details: string[];

  constructor(code: CurlParseErrorCode, message: string, details: string[] = []) {
    super(message);
    this.name = "CurlParseError";
    this.code = code;
    this.details = details;
  }
}

type Section = Record<string, unknown>;

const SHORT_WITH_VALUE = new Set("AbcCdDeEFHKmoPQrtTuUwxXyYz");
const SHORT_BOOLEAN = new Set("0123456aBfgGiIjJklLMnNOpqRsSvVZ#:");
const UNSUPPORTED_WITH_VALUE = new Set([
  "-C", "--continue-at", "-P", "--ftp-port",
  "-Q", "--quote", "-t", "--telnet-option", "-y", "--speed-time", "-Y", "--speed-limit", "-z", "--time-cond",
  "--connect-to", "--resolve", "--doh-url", "--interface", "--unix-socket", "--abstract-unix-socket",
  "--proxy-header", "--limit-rate", "--local-port", "--max-filesize", "--retry-delay",
  "--retry-max-time", "--keepalive-time", "--expect100-timeout", "--request-target",
  "--ciphers", "--pinnedpubkey", 
  "--proxy-cacert", "--proxy-cert", "--proxy-key", "--hostpubmd5", "--pubkey", "--krb",
  "--variable", "--happy-eyeballs-timeout-ms",
]);
/** Options about what curl prints and where it saves: the request is the same with or without them. */
const OUTPUT_WITH_VALUE = new Set([
  "-D", "--dump-header", "-w", "--write-out", "--output-dir", "--trace", "--trace-ascii", "--trace-config",
  "--stderr", "--etag-save", "--key-type", "--libcurl",
]);
const OUTPUT_ONLY = new Set([
  "-S", "--show-error", "-#", "--progress-bar", "--no-progress-meter", "-N", "--no-buffer", "-O", "--remote-name",
  "-J", "--remote-header-name", "--remote-name-all", "--create-dirs", "--trace-time", "--trace-ids",
  "--styled-output", "--no-styled-output", "--fail-with-body", "--fail-early", "--remove-on-error", "--xattr",
  "-q", "--disable", "-M", "--manual",
]);
/** Headers whose repeated values combine into one comma-separated list (RFC 9110 5.3). */
const LIST_HEADERS = new Set([
  "accept", "accept-charset", "accept-encoding", "accept-language", "cache-control", "pragma", "via",
  "warning", "te", "x-forwarded-for", "forwarded", "link", "prefer", "if-match", "if-none-match", "vary",
  "allow", "connection", "upgrade", "trailer", "content-encoding", "content-language",
]);
const ALLOWED_SCHEMES = new Set(["http", "https", "ftp", "ftps", "file"]);
const INT_TEXT = /^\s*[+-]?\d+\s*$/;
const FLOAT_TEXT = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*$/;
/** A bare host such as `example.com/x`, `localhost:3000` or `10.0.0.1`. */
const BARE_HOST = /^(?:[\w-]+(?:\.[\w-]+)+|localhost|\[[0-9a-fA-F:.]+\])(?::\d+)?(?:[/?#]|$)/;

function expandShortFlags(arg: string): string[] | null {
  const out: string[] = [];
  for (let k = 1; k < arg.length; k++) {
    const c = arg[k]!;
    if (SHORT_WITH_VALUE.has(c)) {
      out.push(`-${c}`);
      if (k + 1 < arg.length) out.push(arg.slice(k + 1));
      return out;
    }
    if (!SHORT_BOOLEAN.has(c)) return null;
    out.push(`-${c}`);
  }
  return out;
}

function parseInteger(value: string): number | null {
  return INT_TEXT.test(value) ? parseInt(value, 10) : null;
}

/** curl timeouts accept fractional seconds: "3" gives 3, "1.5" gives 1.5. */
function parseSeconds(value: string): number | null {
  if (INT_TEXT.test(value)) return parseInt(value, 10);
  if (!FLOAT_TEXT.test(value)) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? seconds : null;
}

/** --data-urlencode: `name=value` encodes the value, `=value` and `value` encode it all. */
function urlEncodeData(data: string): string {
  const eq = data.indexOf("=");
  if (eq === 0) return quote(data.slice(1));
  if (eq > 0) return `${data.slice(0, eq)}=${quote(data.slice(eq + 1))}`;
  return quote(data);
}

function hasContentType(headers: Record<string, string>): boolean {
  return Object.keys(headers).some((k) => k.toLowerCase() === "content-type");
}

export function detectContentType(data: string, headers: Record<string, string>): string | null {
  if (hasContentType(headers)) return null;
  const stripped = data.trim();
  if (stripped.startsWith("{") || stripped.startsWith("[")) return "application/json";
  if (data.includes("=") && data.includes("&")) return "application/x-www-form-urlencoded";
  return null;
}

// A :param fills a whole segment; a colon inside one (/models/gemini:generateContent, urn:li:person) is literal.
const PATH_PARAM_PATTERNS = [/\{([^}]+)\}/g, /(?<=\/):([a-zA-Z_][a-zA-Z0-9_]*)(?=\/|$)/g, /<([^>]+)>/g];

/** Finds {param}, :param and <param> path parameters; the template writes them all as {param}. */
export function extractPathParameters(given: string): { template: string; params: string[] } {
  const params = new Set<string>();
  // Postman writes {{userId}}, and {{$guid}} for its own values.
  const path = given.replace(/\{\{\s*\$?([^{}]+?)\s*\}\}/g, "{$1}");
  let template = path;
  for (const pattern of PATH_PARAM_PATTERNS) {
    for (const m of path.matchAll(pattern)) params.add(m[1]!);
    template = template.replace(pattern, (_m, name: string) => `{${name}}`);
  }
  return { template, params: [...params] };
}

/** Case-insensitive header list that keeps the first spelling of each name. */
class HeaderMap {
  private readonly entries = new Map<string, { key: string; value: string; count: number }>();

  set(key: string, value: string, combine: boolean): void {
    const lower = key.toLowerCase();
    const prev = this.entries.get(lower);
    if (!prev) {
      this.entries.set(lower, { key, value, count: 1 });
      return;
    }
    prev.count++;
    if (!combine) prev.value = value;
    else if (lower === "cookie") prev.value = prev.value ? `${prev.value}; ${value}` : value;
    else prev.value = prev.value ? `${prev.value}, ${value}` : value;
  }

  delete(key: string): void {
    this.entries.delete(key.toLowerCase());
  }

  get(key: string): string | undefined {
    return this.entries.get(key.toLowerCase())?.value;
  }

  has(key: string): boolean {
    return this.entries.has(key.toLowerCase());
  }

  duplicates(): { key: string; count: number; combined: boolean }[] {
    return [...this.entries.entries()]
      .filter(([, e]) => e.count > 1)
      .map(([lower, e]) => ({ key: e.key, count: e.count, combined: lower === "cookie" || LIST_HEADERS.has(lower) }));
  }

  toRecord(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const e of this.entries.values()) putKey(out, e.key, e.value);
    return out;
  }
}

function splitCookies(text: string, into: Record<string, string>): boolean {
  let complete = true;
  for (const pair of text.split(";")) {
    const eq = pair.indexOf("=");
    if (eq < 0) {
      if (pair.trim()) complete = false;
      continue;
    }
    putKey(into, pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
  return complete;
}

function section(result: Section, name: string): Section {
  if (!result[name]) result[name] = {};
  return result[name] as Section;
}

function basicSection(result: Section, name: string): Section {
  const outer = section(result, name);
  if (!outer.basic) outer.basic = {};
  return outer.basic as Section;
}

/** Python's `username or password`: `@host` and `:@host` carry no credentials. */
function hasCredentials(userinfo: string): boolean {
  const { user, password } = splitUserinfo(userinfo);
  return Boolean(user || password);
}

interface UrlCheck {
  errors: string[];
  warnings: string[];
}

function validateUrl(url: string): UrlCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const parts = splitUrl(url.trim());
  if (!parts || !ALLOWED_SCHEMES.has(parts.scheme)) {
    errors.push("Missing protocol scheme (http://, https://, ftp://, etc.)");
  }
  if (!parts || (!parts.host && parts.scheme !== "file")) errors.push("Invalid domain/host in URL");
  if (parts?.userinfo && hasCredentials(parts.userinfo)) warnings.push("Warning: Credentials detected in URL. Consider using -u flag instead.");
  return { errors, warnings };
}

/** Parses one curl command. Throws CurlParseError. */
export function parseCurl(command: string): ParsedCurl {
  try {
    return parse(command);
  } catch (error) {
    if (error instanceof CurlParseError) throw error;
    throw new CurlParseError("PARSER_ERROR", "An unexpected error occurred while parsing the cURL command", [
      error instanceof Error ? error.message : String(error),
      "Please check your cURL command syntax and try again",
    ]);
  }
}

function tokenize(cmd: string): { args: string[]; ignored: string[] } {
  try {
    const ps = powershellWebRequestArgs(cmd);
    if (ps) return ps;
    return { args: tokenizeCurl(cmd), ignored: [] };
  } catch (error) {
    throw new CurlParseError("TOKENIZATION_ERROR", "Failed to tokenize cURL command", [
      `Error: ${error instanceof Error ? error.message : String(error)}`,
      "Check for unmatched quotes or invalid escape sequences",
    ]);
  }
}

function parse(command: string): ParsedCurl {
  const cmd = command.trim();
  if (!cmd) {
    throw new CurlParseError("EMPTY_COMMAND", "The cURL command is empty", ["Please provide a valid cURL command"]);
  }
  const { args, ignored } = tokenize(cmd);

  const result: Section = { method: "GET", url: null };
  const headers = new HeaderMap();
  const formData: Record<string, string> = {};
  const formDataTypes: Record<string, string> = {};
  const formLiterals = new Set<string>();
  const formFiles: Record<string, string> = {};
  const formFileTypes: Record<string, string> = {};
  const cookies: Record<string, string> = {};
  const warnings: string[] = [];
  const lateWarnings: string[] = [];
  const ignoredFlags: string[] = [...ignored];
  const dataParts: string[] = [];
  const dataFiles: string[] = [];
  /** Files sent byte for byte (--data-binary, --json); -d leaves out their line breaks. */
  const binaryFiles: string[] = [];
  const urlEncodedParts: string[] = [];
  const positionals: string[] = [];
  const extraUrls: string[] = [];
  let url: string | null = null;
  let explicitMethod: string | null = null;
  let verbFlag: "GET" | "HEAD" | null = null;
  let getFlag = false;
  let upload: string | null = null;
  const queryParts: string[] = [];
  let jsonFlag = false;

  const missingValue = (flag: string) => warnings.push(`Flag ${flag} provided without value`);
  const takeUrl = (candidate: string) => {
    if (url === null) url = candidate;
    else extraUrls.push(candidate);
  };

  let i = 0;
  while (i < args.length) {
    const arg = args[i]!;
    const value = i + 1 < args.length ? args[i + 1]! : null;
    if (!arg || arg === "\n") {
      i++;
      continue;
    }
    // Bundled short options: -sSL is -s -S -L, -XPOST is -X POST, -H'A: b' is -H 'A: b'.
    if (arg.length > 2 && arg[0] === "-" && arg[1] !== "-") {
      const expanded = expandShortFlags(arg);
      if (expanded) {
        args.splice(i, 1, ...expanded);
        continue;
      }
    }

    // Flags that read a value and warn when it is missing.
    const valued = (handle: (v: string) => void, warn = true): void => {
      if (value === null) {
        if (warn) missingValue(arg);
        i++;
      } else {
        handle(value);
        i += 2;
      }
    };
    const flag = (handle: () => void): void => {
      handle();
      i++;
    };

    switch (arg) {
      case "-X":
      case "--request":
        valued((v) => (explicitMethod = v.toUpperCase()));
        continue;
      case "-H":
      case "--header":
        valued((header) => addHeader(header));
        continue;
      case "-d":
      case "--data":
      case "--data-raw":
      case "--data-binary":
      case "--data-ascii":
        valued((data) => {
          if (data.startsWith("@") && arg !== "--data-raw") {
            const filename = data.slice(1);
            if (filename === "-") {
              dataParts.push("(standard input)");
              return;
            }
            result.data_file = filename;
            dataFiles.push(filename);
            if (arg === "--data-binary") binaryFiles.push(filename);
            dataParts.push(`[File contents: ${filename}]`);
          } else dataParts.push(data);
        });
        continue;
      case "--data-urlencode":
        valued((data) => urlEncodedParts.push(urlEncodeData(data)));
        continue;
      case "-F":
      case "--form":
        valued((entry) => addFormEntry(entry));
        continue;
      case "--form-string":
        // The value is sent as typed: a leading @ or < and a ;type= mean nothing here.
        valued((entry) => {
          const eq = entry.indexOf("=");
          if (eq < 0) {
            warnings.push(`Invalid form entry format: ${entry}`);
            return;
          }
          const key = entry.slice(0, eq);
          warnRepeated(formData, key);
          putKey(formData, key, entry.slice(eq + 1));
          delete formDataTypes[key];
          formLiterals.add(key);
        });
        continue;
      case "-b":
      case "--cookie":
        valued((text) => {
          if (text.startsWith("@")) result.cookie_file = text.slice(1);
          else if (!text.includes("=")) result.cookie_file = text; // curl reads a cookie file when there is no '='
          else for (const pair of text.split(";")) splitCookies(pair.trim(), cookies);
        });
        continue;
      case "-c":
      case "--cookie-jar":
        valued((v) => (section(result, "transfer_config").cookie_jar = v), false);
        continue;
      case "--json":
        valued((data) => {
          if (data.startsWith("@")) {
            result.data_file = data.slice(1);
            binaryFiles.push(data.slice(1));
            dataParts.push(`[File contents: ${data.slice(1)}]`);
          } else dataParts.push(data);
          jsonFlag = true;
        });
        continue;
      case "-G":
      case "--get":
        flag(() => {
          getFlag = true;
          verbFlag = "GET";
        });
        continue;
      case "-I":
      case "--head":
        flag(() => (verbFlag = "HEAD"));
        continue;
      case "-L":
      case "--location":
        flag(() => {
          const t = section(result, "transfer_config");
          t.location = true;
          t.follow_redirects = true;
        });
        continue;
      case "--max-redirs":
        valued((v) => {
          const t = section(result, "transfer_config");
          const n = parseInteger(v);
          if (n === null) warnings.push(`Invalid value for --max-redirs: ${v}`);
          else t.max_redirs = n;
        }, false);
        continue;
      case "-u":
      case "--user":
        valued((v) => {
          const auth = section(result, "auth_config");
          const colon = v.indexOf(":");
          if (colon >= 0) {
            auth.user = v.slice(0, colon);
            auth.password = v.slice(colon + 1);
          } else auth.user = v;
        }, false);
        continue;
      case "--basic":
      case "--digest":
      case "--ntlm":
      case "--negotiate":
        flag(() => (section(result, "auth_config").type = arg.slice(2)));
        continue;
      case "--oauth2-bearer":
        valued((v) => {
          const auth = section(result, "auth_config");
          auth.bearer_token = v;
          auth.type = "oauth2";
        }, false);
        continue;
      case "--aws-sigv4":
        valued((v) => {
          const auth = section(result, "auth_config");
          auth.aws_sigv4 = v;
          auth.type = "aws-sigv4";
        }, false);
        continue;
      case "-k":
      case "--insecure":
        flag(() => {
          const ssl = basicSection(result, "ssl_config");
          ssl.insecure = true;
          ssl.verify = false;
        });
        continue;
      case "-E":
      case "--cert":
        valued((v) => (basicSection(result, "ssl_config").cert = v), false);
        continue;
      case "--cert-type":
        valued((v) => (basicSection(result, "ssl_config").cert_type = v), false);
        continue;
      case "--key":
        valued((v) => (basicSection(result, "ssl_config").key = v), false);
        continue;
      case "--cacert":
        valued((v) => (basicSection(result, "ssl_config").cacert = v), false);
        continue;
      case "--capath":
        valued((v) => (basicSection(result, "ssl_config").capath = v), false);
        continue;
      case "--http1.0":
      case "--http1.1":
        flag(() => (section(result, "protocol_config").http_version = arg.slice(6)));
        continue;
      case "--http2":
      case "--http3": {
        const version = arg.slice(6);
        flag(() => {
          const p = section(result, "protocol_config");
          p.http_version = version;
          p[`http${version}`] = true;
        });
        continue;
      }
      case "--connect-timeout":
      case "-m":
      case "--max-time": {
        const key = arg === "--connect-timeout" ? "connect_timeout" : "max_time";
        const label = arg === "--connect-timeout" ? "--connect-timeout" : "--max-time";
        valued((v) => {
          const net = section(result, "network_config");
          const seconds = parseSeconds(v);
          if (seconds === null) warnings.push(`Invalid value for ${label}: ${v}`);
          else net[key] = seconds;
        }, false);
        continue;
      }
      case "--retry":
        valued((v) => {
          const net = section(result, "network_config");
          const n = parseInteger(v);
          if (n === null) warnings.push(`Invalid value for --retry: ${v}`);
          else net.retry = n;
        }, false);
        continue;
      case "-x":
      case "--proxy":
        valued((v) => (basicSection(result, "proxy_config").proxy = v), false);
        continue;
      case "-U":
      case "--proxy-user":
        valued((v) => (basicSection(result, "proxy_config").proxy_user = v), false);
        continue;
      case "--noproxy":
        valued((v) => (basicSection(result, "proxy_config").noproxy = v), false);
        continue;
      case "-A":
      case "--user-agent":
        valued((v) => (section(result, "transfer_config").user_agent = v), false);
        continue;
      case "-e":
      case "--referer":
        valued((v) => (section(result, "transfer_config").referer = v), false);
        continue;
      case "--compressed":
        flag(() => (section(result, "transfer_config").compressed = true));
        continue;
      case "-o":
      case "--output":
        valued((v) => (section(result, "output_config").output = v), false);
        continue;
      case "-i":
      case "--include":
        flag(() => (section(result, "output_config").include = true));
        continue;
      case "-v":
      case "--verbose":
        flag(() => (section(result, "output_config").verbose = true));
        continue;
      case "-s":
      case "--silent":
        flag(() => (section(result, "output_config").silent = true));
        continue;
      case "-f":
      case "--fail":
        flag(() => (section(result, "output_config").fail = true));
        continue;
      case "--url":
        valued(takeUrl);
        continue;
      case "--pass":
        valued((v) => (basicSection(result, "ssl_config").pass = v), false);
        continue;
      case "--url-query":
        // +text goes in as it is; name=value is encoded as --data-urlencode does.
        valued((v) => queryParts.push(v.startsWith("+") ? v.slice(1) : urlEncodeData(v)));
        continue;
      case "-r":
      case "--range":
        valued((v) => headers.set("Range", `bytes=${v}`, false));
        continue;
      case "-T":
      case "--upload-file":
        valued((file) => (upload = file));
        continue;
      case "-K":
      case "--config":
        valued((file) =>
          warnings.push(
            `The options in ${file} (${arg}) can't be read from here. Paste the content of that file into the command.`
          )
        );
        continue;
      default:
        break;
    }

    if (!arg.startsWith("-") && (arg.includes("://") || arg.startsWith("http"))) {
      takeUrl(arg);
      i++;
    } else if (OUTPUT_WITH_VALUE.has(arg)) i += 2;
    else if (OUTPUT_ONLY.has(arg)) i++;
    else if (UNSUPPORTED_WITH_VALUE.has(arg)) {
      // Unsupported, but its value must not be read as the URL or as a flag.
      ignoredFlags.push(arg);
      i += 2;
    } else {
      if (arg.startsWith("-")) ignoredFlags.push(arg);
      else positionals.push(arg);
      i++;
    }
  }

  function addHeader(header: string): void {
    if (header.startsWith("@")) {
      warnings.push(`Headers in file ${header.slice(1)} were not read - add them with -H`);
      return;
    }
    const colon = header.indexOf(":");
    if (colon < 0) {
      // curl sends `-H 'X;'` as an empty header X.
      const name = header.endsWith(";") ? header.slice(0, -1).trim() : "";
      if (name) headers.set(name, "", false);
      else warnings.push(`Invalid header format (missing colon): ${header}`);
      return;
    }
    const key = header.slice(0, colon).trim();
    const value = header.slice(colon + 1).trim();
    if (!value) {
      // curl removes a header given with no value, such as `-H 'Accept:'`.
      headers.delete(key);
      return;
    }
    const lower = key.toLowerCase();
    headers.set(key, value, lower === "cookie" || LIST_HEADERS.has(lower));
  }

  /** One value is kept per name (a list of files under one name is not supported), so say what is lost. */
  function warnRepeated(fields: object, key: string, several = false): void {
    if (!several && !Object.prototype.hasOwnProperty.call(fields, key)) return;
    const text = `The form field '${key}' is given more than once: only the last one is kept. Add the others to the test yourself.`;
    if (!warnings.includes(text)) warnings.push(text);
  }

  function addFormEntry(entry: string): void {
    const eq = entry.indexOf("=");
    if (eq < 0) {
      warnings.push(`Invalid form entry format: ${entry}`);
      return;
    }
    const key = entry.slice(0, eq).trim();
    const val = entry.slice(eq + 1).trim();
    const isFile = val.startsWith("@");
    const fromFile = val.startsWith("<");
    const { word, rest, quoted } = readFormWord(isFile || fromFile ? val.slice(1).trimStart() : val);
    // `@a.png,b.png` is two files under one name; a name with a comma in it is quoted.
    const files = isFile && !quoted ? word.split(",").map((f) => f.trim()) : [word];
    const first = files[files.length - 1]!;
    const [ignored = "", ...modifiers] = rest.split(FORM_MODIFIERS);
    if (ignored.replace(/;/g, "").trim())
      warnings.push(
        `The form field '${key}' ends at its first ";", as in curl. Use --form-string to send the whole text.`
      );
    let type: string | null = null;
    for (const mod of modifiers) {
      const at = mod.indexOf("=");
      const name = (at < 0 ? mod : mod.slice(0, at)).trim().toLowerCase();
      const modValue = at < 0 ? "" : mod.slice(at + 1).trim();
      if (name === "type" && modValue) type = modValue;
      else if (modValue) warnings.push(`;${name}= on the form field '${key}' is not kept.`);
    }
    if (isFile) {
      warnRepeated(formFiles, key, files.length > 1);
      putKey(formFiles, key, first);
      if (type) putKey(formFileTypes, key, type);
      else delete formFileTypes[key];
      return;
    }
    // `-F 'f=<file'` sends the file's text as a plain field.
    warnRepeated(formData, key);
    putKey(formData, key, fromFile ? `[File contents: ${first}]` : first);
    if (type) putKey(formDataTypes, key, type);
    else delete formDataTypes[key];
    // -F 'f="@me"' is the text @me.
    if (quoted && /^[@<]/.test(first) && !fromFile) formLiterals.add(key);
    else formLiterals.delete(key);
  }

  // ============ URL ============
  if (url === null) {
    const bare = positionals.find((p) => BARE_HOST.test(p));
    if (bare !== undefined) url = bare;
  }
  if (!url) {
    throw new CurlParseError("MISSING_URL", "No URL found in cURL command", [
      "The cURL command must include a valid URL with protocol (http://, https://, etc.)",
    ]);
  }
  const noSchemeWarnings: string[] = [];
  if (!(url as string).includes("://")) {
    noSchemeWarnings.push(`No scheme in URL ${url as string} - using http:// as curl does`);
    url = `http://${url as string}`;
  }
  if (upload !== null) {
    // -T sends the file's bytes with PUT; to a folder's address curl adds the file's name.
    const file = upload as string;
    const base = file.split(/[\\/]/).pop()!;
    if (file !== "-" && file !== "." && /^[^?#]*\/$/.test(url as string) && /:\/\/[^/]+\//.test(url as string))
      url = `${url as string}${quote(base)}`;
    dataParts.length = 0;
    if (file === "-" || file === ".") dataParts.push("(standard input)");
    else {
      result.data_file = file;
      dataFiles.push(file);
      binaryFiles.push(file);
      dataParts.push(`[File contents: ${file}]`);
    }
  }
  if (queryParts.length) {
    const [address = "", ...fragment] = (url as string).split("#");
    const joined = `${address}${address.includes("?") ? (address.endsWith("?") ? "" : "&") : "?"}${queryParts.join("&")}`;
    url = [joined, ...fragment].join("#");
  }
  const check = validateUrl(url);
  if (check.errors.length) {
    throw new CurlParseError("INVALID_URL", "The provided URL is not valid", check.errors);
  }
  result.url = url;
  warnings.unshift(...check.warnings, ...noSchemeWarnings);
  if (extraUrls.length) lateWarnings.push(`Only the first URL is used; ignored: ${extraUrls.join(", ")}`);

  // ============ BODY AND METHOD ============
  let data: string | null = null;
  if (dataParts.length) {
    data = dataParts.join("&");
    result.data_raw = data;
  }
  if (urlEncodedParts.length) {
    const encoded = urlEncodedParts.join("&");
    data = data ? `${data}&${encoded}` : encoded;
  }
  const hasForm = Object.keys(formData).length > 0 || Object.keys(formFiles).length > 0;
  const hasBody = data !== null || hasForm;
  if (explicitMethod) result.method = explicitMethod;
  else if (verbFlag) result.method = verbFlag;
  else if (upload !== null) result.method = "PUT";
  else if (hasBody) result.method = "POST";

  // -G/--get: the -d/--data-urlencode data is sent as the URL query string.
  if (getFlag && data !== null) {
    if (data) result.url = `${result.url as string}${(result.url as string).includes("?") ? "&" : "?"}${data}`;
    data = null;
    delete result.data_raw;
  }

  if (jsonFlag) {
    if (!headers.has("content-type")) headers.set("Content-Type", "application/json", false);
    if (!headers.has("accept")) headers.set("Accept", "application/json", false);
  }

  // A body read only from @file(s) is a placeholder: type it by file extension.
  const fileOnlyBody = dataFiles.length > 0 && urlEncodedParts.length === 0 && dataFiles.length === dataParts.length;
  const fileBodyType = fileOnlyBody ? (dataFiles.every((f) => f.toLowerCase().endsWith(".json")) ? "json" : "raw") : null;

  // B5: a Cookie header goes into `cookies` so the request sends it once.
  const cookieHeader = headers.get("cookie");
  if (cookieHeader !== undefined && splitCookies(cookieHeader, cookies)) headers.delete("cookie");

  const headerRecord = headers.toRecord();
  // The "[File contents: x]" that holds a file's place is not a JSON list.
  const typedData = dataFiles.length ? (data ?? "").replace(/\[File contents: [^\]\n]+\]/g, "x") : (data ?? "");
  if (data) {
    let detected: string | null;
    if (fileOnlyBody) detected = fileBodyType === "json" && !hasContentType(headerRecord) ? "application/json" : null;
    else detected = detectContentType(typedData, headerRecord);
    if (detected) headers.set("Content-Type", detected, false);
  }
  if (hasForm && !headers.has("content-type")) headers.set("Content-Type", "multipart/form-data", false);

  if (result.method === "GET" && data) {
    lateWarnings.push("GET request with body data - this is unusual and may not work with all servers");
  }
  if (result.method === "HEAD" && data) {
    lateWarnings.push("HEAD request cannot have a body - body will be ignored");
    data = null;
  }
  const uniqueIgnored = [...new Set(ignoredFlags)];
  if (uniqueIgnored.length) lateWarnings.push(`Unsupported/unknown flags ignored: ${uniqueIgnored.join(", ")}`);
  for (const dup of headers.duplicates()) {
    const how = dup.combined ? "values combined" : "last value used";
    lateWarnings.push(`Duplicate header '${dup.key}' found (appeared ${dup.count} times) - ${how}`);
  }

  // ============ URL PARTS ============
  const parts = splitUrl(result.url as string)!;
  result.base_url = `${parts.scheme}://${parts.host}`;
  const auth = result.auth_config as Section | undefined;
  if (parts.userinfo && hasCredentials(parts.userinfo) && !auth?.user) {
    // curl sends URL credentials as basic auth.
    const { user, password } = splitUserinfo(parts.userinfo);
    const target = section(result, "auth_config");
    target.user = unquote(user);
    if (password !== null) target.password = unquote(password);
  }
  const endpoint = parts.path || "/";
  result.endpoint = endpoint;
  const { template, params } = extractPathParameters(endpoint);
  if (params.length) {
    result.path_template = template;
    result.path_parameters = params;
  }
  const query = parts.query ? parseQuery(parts.query) : {};

  if (data && fileOnlyBody) result.data_type = fileBodyType;
  else if (data) {
    const stripped = typedData.trim();
    if (stripped.startsWith("{") || stripped.startsWith("[")) result.data_type = "json";
    else if (stripped.includes("&") || stripped.includes("=")) result.data_type = "form-urlencoded";
    else result.data_type = "raw";
  } else if (hasForm) result.data_type = "multipart";

  // Same key order as the 3.0 back end; empty collections are left out.
  const out: Section = { method: result.method, url: result.url };
  const finalHeaders = headers.toRecord();
  const allWarnings = [...warnings, ...lateWarnings];
  if (Object.keys(finalHeaders).length) out.headers = finalHeaders;
  if (data !== null) out.data = data;
  for (const [key, value] of [
    ["data_raw", result.data_raw],
    ["data_binary_files", binaryFiles],
    ["form_data", formData],
    ["form_data_types", formDataTypes],
    ["form_data_literal", [...formLiterals]],
    ["form_files", formFiles],
    ["form_file_types", formFileTypes],
    ["cookies", cookies],
    ["query_params", query],
  ] as const) {
    if (value === undefined || value === null) continue;
    if (typeof value === "object" && !Object.keys(value).length) continue;
    out[key] = value;
  }
  if (allWarnings.length) out.warnings = allWarnings;
  for (const [key, value] of Object.entries(result)) {
    if (!(key in out) && key !== "data_raw") out[key] = value;
  }
  return out as unknown as ParsedCurl;
}
