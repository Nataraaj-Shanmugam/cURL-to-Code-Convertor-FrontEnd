/**
 * The request every emitter works from: the parsed cURL command, normalised once (headers deduplicated,
 * -A/-e added, path placeholders as {param}, auth split, multipart parts read, the body classified) and,
 * when asked, with secret values replaced by environment variables.
 */
import type { DataFormat, ParsedCurl } from "@/types/curl";
import { FORM_MODIFIERS } from "@/lib/curl/formField";
import {
  atPointer,
  cutHoles,
  formPairs,
  locateJson,
  secretPlaces,
  secretXmlPlaces,
  type BodyHole,
  type BodyPiece,
  type Span,
} from "./bodyText";
import { hostSettings } from "./hosts";
import { isInsecureCurl } from "@/lib/utils/insecureFlag";
import {
  holdsSecret,
  isSecretCookie,
  isSecretHeaderName,
  isSecretName,
  redactAuthorizationValue,
} from "@/lib/utils/redaction";
import { fromJs, parseJsonExact, pyFloatRepr, pyJsonDumps, type BodyValue } from "./values";

/** A secret part of a value, read from an environment variable when the test runs. */
export interface SecretPart {
  env: string;
  /** The value from the cURL command (for .env.example it stays out; only the name is written). */
  value: string;
}

/** A value made of literal text and secrets: "Bearer " + API_TOKEN. */
export type Val = ReadonlyArray<string | SecretPart>;

export const valText = (v: Val): string =>
  v.map((p) => (typeof p === "string" ? p : p.value)).join("");
export const hasSecret = (v: Val): boolean => v.some((p) => typeof p !== "string");

export type AuthType = "basic" | "digest" | "ntlm" | "negotiate";

export interface Auth {
  type: AuthType;
  user: Val;
  password: Val;
  /** NTLM: the DOMAIN of DOMAIN\user. */
  domain: string;
}

export type Part =
  /** A secret-named text part (password, api_key) is read from an environment variable in env mode. */
  | { kind: "text"; name: string; value: Val; mime: string | null }
  | { kind: "file"; name: string; path: string; mime: string | null };

export type Body =
  | { kind: "none" }
  /** `-d @file`: text pieces and file names, in order. */
  | { kind: "files"; pieces: Array<{ file: boolean; text: string }> }
  /**
   * `text` is what is sent; `value` is the parsed JSON (exact numbers) when it is JSON. With secrets in it,
   * `pieces` is the text with a hole at each, and `holes` names them by JSON Pointer.
   */
  | {
      kind: "text";
      text: string;
      value: BodyValue | undefined;
      pieces?: Array<BodyPiece<Val>>;
      holes?: Map<string, BodyHole<Val>>;
    };

export interface Proxy {
  scheme: string;
  host: string;
  port: number;
  user: string | null;
  password: Val | null;
}

export interface RequestModel {
  method: string;
  baseUrl: string;
  /** The setting (environment variable) that holds the host; `baseUrl` is its default. */
  baseSetting: string;
  /** The path with path parameters written as {name}. */
  endpoint: string;
  pathParams: string[];
  /** The Content-Type header as given, or null. */
  contentType: string | null;
  headers: Array<[string, Val]>;
  query: Array<[string, Val]>;
  cookies: Array<[string, Val]>;
  auth: Auth | null;
  bearer: Val | null;
  body: Body;
  /** application/x-www-form-urlencoded body. */
  form: boolean;
  multipart: boolean;
  parts: Part[];
  insecure: boolean;
  connectMs: number | null;
  maxMs: number | null;
  proxy: Proxy | null;
  followRedirects: boolean;
  maxRedirects: number | null;
  /** Format seen in the request (Content-Type, then the body's first character). */
  detectedFormat: "json" | "xml";
  /** Values of path parameters that the request came with (/users/123 with 123 as userId). */
  pathValues: Record<string, string>;
  /** Environment variables the test reads, in first-use order. */
  secrets: SecretPart[];
  warnings: string[];
}

export interface ModelOptions {
  /** "env": secret headers, cookies, query parameters, passwords and tokens come from environment variables. */
  secrets: "env" | "inline";
  /**
   * Secrets already named for other requests that share one class (a batch). The same value reuses its
   * variable and a different value gets a suffix, across all of them. New secrets are added to it.
   */
  registry?: SecretPart[];
  /** Setting names of the hosts of a batch (hosts.ts); the request's own host is BASE_URL without it. */
  hosts?: ReadonlyMap<string, string>;
}

const FILE_MARKER = /\[File contents: ([^\]\n]+)\]/;

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Python truthiness of a parsed value ("" / {} / [] / 0 / null are false). */
export function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === "") return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v).length > 0;
  return true;
}

/** Python's str() of a parsed value, as the 3.0 generator wrote it. */
export function pyText(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number")
    return Number.isInteger(v) && Math.abs(v) < 1e16 ? String(v) : pyFloatRepr(v);
  if (typeof v === "string") return v;
  return pyJsonDumps(fromJs(v)).replace(/"/g, "'");
}

/** Python's round(): halves go to the even neighbour. */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export function millis(seconds: unknown): number | null {
  const value = typeof seconds === "number" ? seconds : Number(String(seconds ?? "").trim() || NaN);
  return Number.isFinite(value) && value > 0 ? roundHalfEven(value * 1000) : null;
}

export function headerValue(parsed: ParsedCurl, name: string): string | null {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(parsed.headers ?? {})) {
    if (key.toLowerCase() === lower)
      return value === null || value === undefined ? "" : String(value);
  }
  return null;
}

export function detectFormat(parsed: ParsedCurl): "json" | "xml" {
  const contentType = headerValue(parsed, "content-type")?.toLowerCase();
  if (contentType) {
    if (contentType.includes("xml")) return "xml";
    if (contentType.includes("json")) return "json";
  }
  const dataType = parsed.data_type as string | undefined;
  if (dataType === "xml") return "xml";
  if (dataType === "json") return "json";
  if (typeof parsed.data === "string" && parsed.data) {
    const s = parsed.data.trim();
    if (s.startsWith("<?xml") || (s.startsWith("<") && s.endsWith(">"))) return "xml";
    if (s.startsWith("{") || s.startsWith("[")) return "json";
  }
  return "json";
}

/** The data format the generated code uses: an XML body always wins, then the configured format. */
export function resolveFormat(parsed: ParsedCurl, configured: DataFormat | undefined): DataFormat {
  const detected = detectFormat(parsed);
  if (detected === "xml") return "xml";
  return configured === "xml" || configured === "both" ? configured : detected;
}

export function bodyText(data: unknown): string {
  if (data === null || data === undefined) return "";
  if (typeof data === "object") return pyJsonDumps(fromJs(data));
  return pyText(data);
}

export function filePieces(parsed: ParsedCurl): Array<{ file: boolean; text: string }> | null {
  if (!parsed.data_file || typeof parsed.data !== "string") return null;
  const parts = parsed.data.split(new RegExp(FILE_MARKER.source, "g"));
  if (parts.length === 1) return null;
  return parts.map((text, i) => ({ file: i % 2 === 1, text })).filter((p) => p.file || p.text);
}

export function isMultipart(parsed: ParsedCurl): boolean {
  const ct = (headerValue(parsed, "content-type") ?? "").toLowerCase();
  return (
    truthy(parsed.form_files) ||
    truthy(parsed.form_data) ||
    parsed.data_type === "multipart" ||
    ct.startsWith("multipart/")
  );
}

export function isFormUrlencoded(parsed: ParsedCurl): boolean {
  if (!truthy(parsed.data) || typeof parsed.data === "object") return false;
  const ct = headerValue(parsed, "content-type");
  if (ct !== null) return ct.toLowerCase().includes("x-www-form-urlencoded");
  return parsed.data_type === "form-urlencoded";
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

function endpointOf(parsed: ParsedCurl): string {
  let endpoint = parsed.path_template || parsed.endpoint || "/";
  for (const param of parsed.path_parameters ?? []) {
    const p = escapeRegExp(pyText(param));
    const replacement = `{${pyText(param)}}`;
    endpoint = endpoint.replace(new RegExp(`(?<=/):${p}(?=/|$)|<${p}>`, "g"), () => replacement);
  }
  return endpoint;
}

/** UPPER_SNAKE environment variable name for a header, cookie or parameter name. */
export function envName(name: string): string {
  const snake = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  if (!snake) return "SECRET";
  return /^\d/.test(snake) ? `SECRET_${snake}` : snake;
}

function fileSpec(spec: unknown): { path: string; mime: string | null } {
  let path: string;
  let mime: string | null = null;
  if (spec && typeof spec === "object" && !Array.isArray(spec)) {
    const s = spec as Record<string, unknown>;
    path = pyText(s.path || s.file || s.filename || "");
    const m = s.type || s.content_type || s.mime_type;
    mime = m ? pyText(m) : null;
  } else {
    const [first = "", ...modifiers] = pyText(spec).split(FORM_MODIFIERS);
    path = first;
    for (const modifier of modifiers) {
      const eq = modifier.indexOf("=");
      const k = eq >= 0 ? modifier.slice(0, eq) : modifier;
      const v = eq >= 0 ? modifier.slice(eq + 1) : "";
      if (k.trim().toLowerCase() === "type" && v.trim()) mime = v.trim();
    }
  }
  return { path: path.trim().replace(/^"+|"+$/g, ""), mime };
}

function parseProxy(
  parsed: ParsedCurl,
  secret: (name: string, value: string) => Val,
  warnings: string[]
): Proxy | null {
  const basic = rec(rec(parsed.proxy_config).basic);
  const raw = typeof basic.proxy === "string" ? basic.proxy.trim() : "";
  if (truthy(basic.noproxy))
    warnings.push(
      `--noproxy ${pyText(basic.noproxy)} is not applied: the generated test sends this request through the proxy whatever its host.`
    );
  if (!raw) return null;
  // Warnings are shown on screen and copied, so they name the proxy without its sign-in.
  const shown = raw.replace(/^((?:[A-Za-z][\w+.-]*:\/\/)?)[^@/\s]*@/, "$1");
  const m = /^(?:([A-Za-z][\w+.-]*):\/\/)?(?:([^@/]*)@)?(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?/.exec(raw);
  if (!m) {
    warnings.push(
      `The proxy '${shown}' could not be read; the generated test sends the request directly.`
    );
    return null;
  }
  const scheme = (m[1] ?? "http").toLowerCase();
  if (scheme.startsWith("socks")) {
    warnings.push(
      `The SOCKS proxy '${shown}' is not set in the generated test, which supports HTTP proxies only. Configure the SOCKS proxy where the test runs instead (for Java, the socksProxyHost system property).`
    );
    return null;
  }
  let userinfo = m[2] ?? null;
  if (typeof basic.proxy_user === "string" && basic.proxy_user) userinfo = basic.proxy_user;
  let user: string | null = null;
  let password: Val | null = null;
  if (userinfo) {
    const colon = userinfo.indexOf(":");
    const decode = (s: string) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    };
    user = decode(colon >= 0 ? userinfo.slice(0, colon) : userinfo);
    password = secret("PROXY_PASSWORD", decode(colon >= 0 ? userinfo.slice(colon + 1) : ""));
  }
  return {
    scheme,
    host: m[3]!.replace(/^\[|\]$/g, ""),
    port: m[4] ? Number(m[4]) : 1080,
    user,
    password,
  };
}

/**
 * No target sets certificate files, so say which options were left out and what that breaks. The values stay out
 * of the text: --cert can hold a password (client.pem:password).
 */
function certificateWarnings(ssl: Record<string, unknown>, insecure: boolean): string[] {
  const out: string[] = [];
  const given = (names: string[]) => names.filter((n) => truthy(ssl[n])).map((n) => `--${n}`);
  const client = given(["cert", "key"]);
  if (client.length)
    out.push(
      `The client certificate (${client.join(", ")}) is not in the generated test, so a server that asks for one will refuse the request. Add it to the test yourself.`
    );
  const ca = given(["cacert", "capath"]);
  if (ca.length && !insecure)
    out.push(
      `The CA certificate (${ca.join(", ")}) is not in the generated test, which trusts only the CAs known where it runs. If the server's certificate comes from a private CA, add that CA there or in the test.`
    );
  return out;
}

/** Whether a form pair is a secret: by its name, or by what its value holds. */
const isSecretFormPair = (name: string, value: string): boolean =>
  isSecretName(name) || holdsSecret(value);

const SENTINEL = "\u0000SECRET\u0000";

export function buildRequestModel(parsed: ParsedCurl, opts: ModelOptions): RequestModel {
  // What the parser could not keep of a form is missing from the test too.
  const warnings: string[] = (parsed.warnings ?? []).filter((w) => / form field '/.test(w));
  const secrets: SecretPart[] = [];
  const named = opts.registry ?? secrets;
  const env = opts.secrets === "env";

  /** A secret value as an environment variable: the same value reuses its variable; a clash gets a suffix. */
  const secret = (name: string, value: string): Val => {
    if (!env || value === "") return [value];
    const base = envName(name);
    let candidate = base;
    for (let n = 2; ; n++) {
      const existing = named.find((s) => s.env === candidate);
      if (!existing) break;
      if (existing.value === value) {
        if (!secrets.includes(existing)) secrets.push(existing);
        return [existing];
      }
      candidate = `${base}_${n}`;
    }
    const part = { env: candidate, value };
    secrets.push(part);
    if (named !== secrets) named.push(part);
    return [part];
  };

  const headerVal = (name: string, value: string): Val => {
    if (!env || !isSecretHeaderName(name)) return [value];
    const lower = name.toLowerCase();
    if (lower === "authorization" || lower === "proxy-authorization") {
      const masked = redactAuthorizationValue(value, { placeholder: SENTINEL });
      if (masked.endsWith(SENTINEL) && masked !== SENTINEL) {
        const prefix = masked.slice(0, -SENTINEL.length);
        const scheme = prefix.trim().toLowerCase();
        const varName =
          scheme === "basic"
            ? "API_BASIC_CREDENTIALS"
            : lower === "authorization"
              ? "API_TOKEN"
              : "PROXY_TOKEN";
        return [
          prefix,
          ...secret(varName, value.slice(value.indexOf(prefix) + prefix.length).trim()),
        ];
      }
      return secret(lower === "authorization" ? "API_TOKEN" : "PROXY_TOKEN", value);
    }
    if (lower === "cookie") {
      // Only the secret cookies' values move to the environment: "sid=" + SID + "; theme=dark"
      const out: Array<string | SecretPart> = [];
      value.split(/(;\s*)/).forEach((piece, i) => {
        if (i % 2 === 1) return void out.push(piece);
        const eq = piece.indexOf("=");
        const cname = eq >= 0 ? piece.slice(0, eq).trim() : "";
        const cvalue = eq >= 0 ? piece.slice(eq + 1) : "";
        if (cname && cvalue && isSecretCookie(cname, cvalue))
          out.push(piece.slice(0, eq + 1), ...secret(cname, cvalue));
        else out.push(piece);
      });
      return out.reduce<Array<string | SecretPart>>((acc, p) => {
        const last = acc[acc.length - 1];
        if (typeof p === "string" && typeof last === "string") acc[acc.length - 1] = last + p;
        else if (p !== "") acc.push(p);
        return acc;
      }, []);
    }
    return secret(name, value);
  };

  // Headers: Content-Type is set separately; X-A and x-a are one header (the last wins, as in curl).
  const headers = new Map<string, [string, string]>();
  for (const [key, value] of Object.entries(parsed.headers ?? {})) {
    const lower = key.toLowerCase();
    if (lower === "content-type") continue;
    if (headers.has(lower)) {
      warnings.push(
        `Header '${key}' appears more than once with different letter case; the last value is used.`
      );
      headers.delete(lower);
    }
    headers.set(lower, [key, value === null || value === undefined ? "" : pyText(value)]);
  }
  const transfer = rec(parsed.transfer_config);
  for (const [name, key] of [
    ["User-Agent", "user_agent"],
    ["Referer", "referer"],
  ] as const) {
    const top = (parsed as unknown as Record<string, unknown>)[key];
    const value = truthy(top) ? top : transfer[key];
    if (truthy(value) && headerValue(parsed, name) === null)
      headers.set(name.toLowerCase(), [name, pyText(value)]);
  }
  const headerList: Array<[string, Val]> = [...headers.values()].map(([name, value]) => [
    name,
    headerVal(name, value),
  ]);

  const query: Array<[string, Val]> = [];
  for (const [key, value] of Object.entries(parsed.query_params ?? {})) {
    for (const v of Array.isArray(value) ? value : [value]) {
      const text = pyText(v);
      query.push([key, env && isSecretName(key) ? secret(key, text) : [text]]);
    }
  }

  const cookies: Array<[string, Val]> = Object.entries(parsed.cookies ?? {}).map(([key, value]) => {
    const text = pyText(value);
    return [key, env && isSecretCookie(key, value) ? secret(key, text) : [text]];
  });

  const authConfig = rec(parsed.auth_config);
  const authType = String(authConfig.type || "basic").toLowerCase();
  let auth: Auth | null = null;
  // `-u :TOKEN` (Azure DevOps, GitHub) has an empty user name and still sends Basic auth.
  if (
    (truthy(authConfig.user) || truthy(authConfig.password)) &&
    ["basic", "digest", "ntlm", "negotiate"].includes(authType)
  ) {
    let user = pyText(authConfig.user);
    let password = authConfig.password ? pyText(authConfig.password) : "";
    if (user.includes(":") && !password) {
      const colon = user.indexOf(":");
      password = user.slice(colon + 1);
      user = user.slice(0, colon);
    }
    let domain = "";
    if (authType === "ntlm") {
      const slash = user.lastIndexOf("\\");
      domain = slash >= 0 ? user.slice(0, slash) : "";
      user = slash >= 0 ? user.slice(slash + 1) : user;
    }
    // `-u KEY:` signs in with a key as the user name (Stripe); a token can stand there without the colon too.
    const isKey =
      password === "" &&
      user !== "" &&
      (authConfig.password === "" || pyText(authConfig.user).includes(":") || holdsSecret(user));
    auth = {
      type: authType as AuthType,
      user: isKey ? secret("API_KEY", user) : [user],
      password: secret("API_PASSWORD", password),
      domain,
    };
  }
  const bearer = truthy(authConfig.bearer_token)
    ? secret("API_TOKEN", pyText(authConfig.bearer_token))
    : null;
  if (truthy(authConfig.aws_sigv4))
    warnings.push(
      "AWS Signature Version 4 signing (--aws-sigv4) is not generated: sign the request in the test, for example with the AWS SDK's signer."
    );

  const multipart = isMultipart(parsed);
  const parts: Part[] = [];
  const literal = new Set(parsed.form_data_literal ?? []);
  const formTypes = (parsed.form_data_types ?? {}) as Record<string, string>;
  for (const [name, value] of Object.entries(parsed.form_data ?? {})) {
    if (typeof value === "string" && value.startsWith("@") && !literal.has(name))
      parts.push({ kind: "file", name, ...fileSpec(value.slice(1)) });
    else {
      const text = value === null || value === undefined ? "" : pyText(value);
      parts.push({
        kind: "text",
        name,
        value: isSecretName(name) ? secret(name, text) : [text],
        mime: formTypes[name] ?? null,
      });
    }
  }
  const fileTypes = (parsed.form_file_types ?? {}) as Record<string, string>;
  for (const [name, value] of Object.entries(parsed.form_files ?? {})) {
    const mime = fileTypes[name];
    const spec =
      mime && typeof value === "string" && !value.includes(";type=")
        ? `${value};type=${mime}`
        : value;
    parts.push({ kind: "file", name, ...fileSpec(spec) });
  }

  let body: Body = { kind: "none" };
  if (truthy(parsed.data)) {
    const pieces = filePieces(parsed);
    if (pieces) body = { kind: "files", pieces };
    else {
      let value: BodyValue | undefined;
      if (typeof parsed.data === "object") value = fromJs(parsed.data);
      else {
        try {
          value = parseJsonExact(String(parsed.data));
        } catch {
          value = undefined;
        }
      }
      body = { kind: "text", text: bodyText(parsed.data), value };
    }
  }
  const form = isFormUrlencoded(parsed);
  if (env && body.kind === "text") {
    const cuts: Array<{ span: Span; hole: BodyHole<Val> }> = [];
    if (form) {
      for (const pair of formPairs(body.text))
        if (pair.value && isSecretFormPair(pair.name, pair.value))
          cuts.push({
            span: pair.span,
            hole: { value: secret(pair.name, pair.value), encoding: "form" },
          });
    } else if (body.value !== undefined) {
      const holes = new Map<string, BodyHole<Val>>();
      const places = secretPlaces(body.value);
      const spans = places.length ? locateJson(body.text) : new Map<string, Span>();
      for (const { pointer, name } of places) {
        const span = spans.get(pointer);
        const given = atPointer(body.value, pointer);
        if (!span || given === undefined || given === null) continue;
        const text = typeof given === "string";
        const hole: BodyHole<Val> = {
          value: secret(name, text ? given : body.text.slice(span.start, span.end)),
          encoding: text ? "json" : "raw",
        };
        holes.set(pointer, hole);
        cuts.push({ span: text ? { start: span.start + 1, end: span.end - 1 } : span, hole });
      }
      if (holes.size) body.holes = holes;
    } else if (detectFormat(parsed) === "xml") {
      for (const { spot, name } of secretXmlPlaces(body.text))
        cuts.push({
          span: spot.inner,
          hole: { value: secret(name, spot.value!), encoding: "xml" },
        });
    }
    if (cuts.length) body.pieces = cutHoles(body.text, cuts);
  }
  if (env) {
    // What stays as given: text of a kind whose values can't be told apart, and what surrounds a file.
    const texts =
      body.kind === "files"
        ? body.pieces.filter((p) => !p.file).map((p) => p.text)
        : body.kind === "text" && !body.pieces && body.value === undefined
          ? [body.text]
          : [];
    for (const p of parts)
      if (p.kind === "text" && !hasSecret(p.value)) texts.push(valText(p.value));
    if (texts.some(holdsSecret))
      warnings.push(
        "The request body holds a secret, written into the test as given. Move it to test data or an environment variable before you commit the test or share its reports, which can quote it."
      );
  }

  const network = rec(parsed.network_config);
  const insecure =
    // The parser records -k as ssl_config.basic.insecure; the editor's "Add flag" can record it elsewhere.
    truthy(rec(rec(parsed.ssl_config).basic).insecure) || isInsecureCurl(parsed);
  warnings.push(...certificateWarnings(rec(rec(parsed.ssl_config).basic), insecure));
  const proxy = parseProxy(parsed, secret, warnings);
  // The editor shows one "Follow redirects" switch (follow_redirects); curl's own name, location, counts only
  // when that switch is absent, so turning it off in the editor takes effect.
  const followRedirects =
    transfer.follow_redirects !== undefined && transfer.follow_redirects !== null
      ? truthy(transfer.follow_redirects)
      : truthy(transfer.location);
  const maxRedirs = typeof transfer.max_redirs === "number" ? transfer.max_redirs : null;

  const baseUrl = parsed.base_url || "";
  return {
    method: String(parsed.method || "GET").toUpperCase(),
    baseUrl,
    baseSetting: (opts.hosts ?? hostSettings([baseUrl])).get(baseUrl) ?? "BASE_URL",
    endpoint: endpointOf(parsed),
    pathParams: (parsed.path_parameters ?? []).map(pyText),
    pathValues: parsed.test_design?.pathValues ?? {},
    contentType: headerValue(parsed, "content-type"),
    headers: headerList,
    query,
    cookies,
    auth,
    bearer,
    body,
    form,
    multipart,
    parts,
    insecure,
    connectMs: millis(network.connect_timeout),
    maxMs: millis(network.max_time),
    proxy,
    followRedirects,
    maxRedirects: maxRedirs,
    detectedFormat: detectFormat(parsed),
    secrets,
    warnings,
  };
}
