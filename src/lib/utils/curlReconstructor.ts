import type { ParsedCurl } from "@/types/curl";
import { fileFieldText, FORM_MODIFIERS, textField } from "@/lib/curl/formField";
import { buildFullUrl } from "@/lib/utils/urlBuilder";
import { isInsecureCurl } from "@/lib/utils/insecureFlag";

function shellEscape(s: string): string {
  // Use single-quote wrapping; escape embedded single quotes as '\''
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/** A number as it is; anything else quoted. */
const plainOrQuoted = (text: string) => (/^\d+(?:\.\d+)?$/.test(text) ? text : shellEscape(text));

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const normalizeKey = (key: string) => key.trim().toLowerCase().replace(/^-+/, "").replace(/-/g, "_");

/**
 * The backend groups cURL options into config sections and the exact section a flag lands in is not
 * fixed, so look in every section that can carry transfer options (as insecureFlag.ts does for -k).
 */
const OPTION_SECTIONS = [
  "transfer_config",
  "network_config",
  "protocol_config",
  "misc_flags",
  "flags",
  "proxy_config",
  "auth_config",
] as const;

function findOption(parsed: ParsedCurl, names: readonly string[]): unknown {
  const wanted = new Set(names);
  const record = parsed as unknown as Rec;
  const scan = (source: unknown): unknown => {
    if (!isRec(source)) return undefined;
    for (const [key, value] of Object.entries(source)) {
      if (wanted.has(normalizeKey(key)) && value !== undefined && value !== null) return value;
    }
    return undefined;
  };
  const top = scan(record);
  if (top !== undefined) return top;
  for (const section of OPTION_SECTIONS) {
    const found = scan(record[section]);
    if (found !== undefined) return found;
  }
  return undefined;
}

const isTrue = (value: unknown) => value === true || value === "true";

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

/** Body text exactly as it is sent; `0`, `false` and `{}` are bodies, only absent/empty is not. */
export function bodyToString(data: ParsedCurl["data"]): string {
  if (data === undefined || data === null || data === "") return "";
  return typeof data === "object" ? JSON.stringify(data, null, 2) : String(data);
}

function credentialsOf(parsed: ParsedCurl): { user: string; mode?: string } | null {
  const record = parsed as unknown as Rec;
  const auth = record.auth_config ?? record.auth;
  if (typeof auth === "string") return auth ? { user: auth } : null;
  if (!isRec(auth)) return null;
  const type = String(auth.type ?? auth.auth_type ?? auth.scheme ?? "").toLowerCase();
  const username = auth.username ?? auth.user ?? auth.login;
  const password = auth.password ?? auth.pass ?? auth.pwd;
  // `-u :TOKEN` has no user name and still carries a password.
  // `--negotiate -u :` signs in as the user of the machine.
  if (isBlank(username) && isBlank(password)) return type === "negotiate" ? { user: ":", mode: type } : null;
  const user = isBlank(username) ? "" : String(username);
  // `KEY:` keeps its colon: without one, curl asks for a password.
  const full = user.includes(":") || password === undefined || password === null ? user : `${user}:${String(password)}`;
  return { user: full, mode: type };
}

function bearerOf(parsed: ParsedCurl): string | null {
  const auth = (parsed as unknown as Rec).auth_config;
  if (!isRec(auth)) return null;
  const type = String(auth.type ?? auth.auth_type ?? "").toLowerCase();
  const token = auth.token ?? auth.bearer_token ?? auth.access_token;
  return (type === "bearer" || type === "oauth2") && !isBlank(token) ? String(token) : null;
}

/** A config section with the parser's nested group (`proxy_config.basic.proxy`) folded into it. */
function flatSection(parsed: ParsedCurl, name: string): Rec {
  const section = (parsed as unknown as Rec)[name];
  if (!isRec(section)) return {};
  return isRec(section.basic) ? { ...section, ...section.basic } : section;
}

function proxyOf(parsed: ParsedCurl): { url?: string; user?: string; noproxy?: string } {
  const record = parsed as unknown as Rec;
  const section = flatSection(parsed, "proxy_config");
  const pick = (source: Rec, names: readonly string[]) => {
    for (const [key, value] of Object.entries(source)) {
      if (names.includes(normalizeKey(key)) && typeof value === "string" && value) return value;
    }
    return undefined;
  };
  // Top level only knows `proxy`: its `url` is the request URL, not the proxy's.
  const url = pick(section, ["proxy", "proxy_url", "url", "x"]) ?? pick(record, ["proxy"]);
  const user = pick(section, ["proxy_user", "proxy_userpwd", "proxy_credentials", "u"]);
  return { url, user, noproxy: pick(section, ["noproxy"]) };
}

/** A limit (a number, or text once edited); undefined when it is absent or blank. */
function limitOf(parsed: ParsedCurl, names: readonly string[]): string | undefined {
  const value = findOption(parsed, names);
  return (typeof value === "string" || typeof value === "number") && value !== ""
    ? String(value)
    : undefined;
}

const FILE_MARKER = /^\[File contents: ([^\]\n]+)\]$/;

/** One multipart field as curl's own option. */
function formField(parsed: ParsedCurl, name: string, value: unknown): string {
  const text = isBlank(value) ? "" : String(value);
  const literal = Array.isArray(parsed.form_data_literal) && parsed.form_data_literal.includes(name);
  const type = parsed.form_data_types?.[name];
  const file = literal ? null : FILE_MARKER.exec(text);
  if (file) return `-F ${shellEscape(fileFieldText(name, file[1]!, type, "<"))}`;
  // Unless marked as literal, a value that starts with @ is a file, as in the generated tests.
  if (!literal && text.startsWith("@")) return fileField(parsed, name, text.slice(1));
  const { field, literal: asTyped } = textField(name, text, type);
  return `${asTyped ? "--form-string" : "-F"} ${shellEscape(field)}`;
}

function fileField(parsed: ParsedCurl, name: string, value: unknown): string {
  // The path can carry its type (`photo.png;type=image/png`), typed in the editor.
  const [path = "", ...modifiers] = String(value ?? "").split(FORM_MODIFIERS);
  const field = fileFieldText(name, path, modifiers.length ? undefined : parsed.form_file_types?.[name]);
  return `-F ${shellEscape([field, ...modifiers].join(";"))}`;
}

/**
 * The body as -d options (--data-raw for text that -d would read as a file name). `-d @file` is kept as given: the
 * parser holds its place with "[File contents: name]".
 */
function dataOptions(parsed: ParsedCurl, body: string): string[] {
  const asText = (text: string) => `${text.startsWith("@") ? "--data-raw" : "-d"} ${shellEscape(text)}`;
  if (!parsed.data_file) return [asText(body)];
  // The parser joins the parts of several -d with "&".
  return body
    .split(/(?:^|&)(\[File contents: [^\]\n]+\])(?=&|$)/)
    .filter((piece) => piece !== "")
    .map((piece) => {
      const file = FILE_MARKER.exec(piece);
      const option = file && parsed.data_binary_files?.includes(file[1]!) ? "--data-binary" : "-d";
      return file ? `${option} ${shellEscape(`@${file[1]}`)}` : asText(piece.replace(/^&/, ""));
    });
}

/** Client certificate, CA and key files (`ssl_config`), which decide whether the server answers at all. */
function certificateOptions(parsed: ParsedCurl): string[] {
  const ssl = flatSection(parsed, "ssl_config");
  return (
    [
      ["cert", "--cert"],
      ["cert_type", "--cert-type"],
      ["key", "--key"],
      ["cacert", "--cacert"],
      ["capath", "--capath"],
    ] as const
  ).flatMap(([key, flag]) =>
    typeof ssl[key] === "string" && ssl[key] ? [`${flag} ${shellEscape(ssl[key])}`] : []
  );
}

function hasHeader(headers: Record<string, string> | undefined, name: string): boolean {
  return !!headers && Object.keys(headers).some((h) => h.toLowerCase() === name.toLowerCase());
}

/** Multipart fields for display: text as it is, a file as `@path`. Undefined when the request has none. */
export function formFields(parsed: ParsedCurl): Rec | undefined {
  const files = Object.entries(parsed.form_files ?? {}).map(([k, v]) => [k, `@${v}`]);
  const all = { ...(parsed.form_data ?? {}), ...(Object.fromEntries(files) as Rec) };
  return Object.keys(all).length > 0 ? all : undefined;
}

export function reconstructCurl(parsed: ParsedCurl): string {
  const parts: string[] = ["curl"];
  const method = (parsed.method || "GET").toUpperCase();
  const body = bodyToString(parsed.data);
  const form =
    isRec(parsed.form_data) && Object.keys(parsed.form_data).length > 0 ? parsed.form_data : undefined;
  const files =
    isRec(parsed.form_files) && Object.keys(parsed.form_files).length > 0 ? parsed.form_files : undefined;
  const hasBody = body !== "" || !!form || !!files;

  // `-d`/`-F` make cURL switch to POST on their own, so any other method has to be said out loud.
  // A GET that carries a body must stay a GET.
  if (method === "HEAD" && !hasBody) parts.push("-I");
  else if (method !== "GET" || hasBody) parts.push(`-X ${/^[A-Z]+$/.test(method) ? method : shellEscape(method)}`);

  // Transfer options that change what is sent / how it is followed
  if (isInsecureCurl(parsed)) parts.push("-k");
  if (isTrue(findOption(parsed, ["compressed"]))) parts.push("--compressed");
  const follow = findOption(parsed, ["location", "l", "follow_redirects", "follow", "follow_location"]);
  if (isTrue(follow)) parts.push("-L");
  const maxRedirs = findOption(parsed, ["max_redirs"]);
  if (typeof maxRedirs === "number" && isTrue(follow)) parts.push(`--max-redirs ${maxRedirs}`);
  const connectTimeout = limitOf(parsed, ["connect_timeout"]);
  if (connectTimeout) parts.push(`--connect-timeout ${plainOrQuoted(connectTimeout)}`);
  const maxTime = limitOf(parsed, ["max_time"]);
  if (maxTime) parts.push(`--max-time ${plainOrQuoted(maxTime)}`);
  const retry = limitOf(parsed, ["retry"]);
  if (retry) parts.push(`--retry ${plainOrQuoted(retry)}`);
  parts.push(...certificateOptions(parsed));

  // URL
  parts.push(shellEscape(buildFullUrl(parsed)));

  // Proxy
  const proxy = proxyOf(parsed);
  if (proxy.url) parts.push(`-x ${shellEscape(proxy.url)}`);
  if (proxy.user) parts.push(`-U ${shellEscape(proxy.user)}`);
  if (proxy.noproxy) parts.push(`--noproxy ${shellEscape(proxy.noproxy)}`);

  // Credentials
  const credentials = credentialsOf(parsed);
  if (credentials) {
    if (credentials.mode === "digest") parts.push("--digest");
    else if (credentials.mode === "ntlm") parts.push("--ntlm");
    else if (credentials.mode === "negotiate") parts.push("--negotiate");
    parts.push(`-u ${shellEscape(credentials.user)}`);
  }
  const awsSigv4 = flatSection(parsed, "auth_config").aws_sigv4;
  if (typeof awsSigv4 === "string" && awsSigv4) parts.push(`--aws-sigv4 ${shellEscape(awsSigv4)}`);

  // Headers
  const headers = isRec(parsed.headers) ? (parsed.headers as Record<string, string>) : undefined;
  if (headers) {
    Object.entries(headers).forEach(([k, v]) => {
      // curl sends an empty header for "Name;" and removes the header for "Name:".
      parts.push(`-H ${shellEscape(v === "" ? `${k};` : `${k}: ${v}`)}`);
    });
  }
  const bearer = bearerOf(parsed);
  if (bearer && !hasHeader(headers, "authorization")) {
    parts.push(`-H ${shellEscape(`Authorization: Bearer ${bearer}`)}`);
  }
  const userAgent = findOption(parsed, ["user_agent"]);
  if (typeof userAgent === "string" && userAgent && !hasHeader(headers, "user-agent")) parts.push(`-A ${shellEscape(userAgent)}`);
  const referer = findOption(parsed, ["referer"]);
  if (typeof referer === "string" && referer && !hasHeader(headers, "referer")) parts.push(`-e ${shellEscape(referer)}`);

  // Cookies
  if (isRec(parsed.cookies)) {
    const cookieStr = Object.entries(parsed.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    if (cookieStr) parts.push(`-b ${shellEscape(cookieStr)}`);
  }
  if (typeof parsed.cookie_file === "string" && parsed.cookie_file) {
    parts.push(`-b ${shellEscape(parsed.cookie_file)}`);
  }

  // Body
  if (body !== "") {
    parts.push(...dataOptions(parsed, body));
  } else {
    Object.entries(form ?? {}).forEach(([k, v]) => parts.push(formField(parsed, k, v)));
    Object.entries(files ?? {}).forEach(([k, v]) => parts.push(fileField(parsed, k, v)));
  }

  return parts.join(" \\\n  ");
}
