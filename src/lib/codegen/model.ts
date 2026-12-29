/**
 * The request every emitter works from: the parsed cURL command, normalised once (headers deduplicated,
 * -A/-e added, path placeholders as {param}, auth split, multipart parts read, the body classified) and,
 * when asked, with secret values replaced by environment variables.
 */
import type { DataFormat, ParsedCurl } from "@/types/curl";
import type { Place, Source } from "@/types/design";
import { FORM_MODIFIERS } from "@/lib/curl/formField";
import {
  atPointer,
  cutHoles,
  formPairs,
  locateJson,
  locateXml,
  secretPlaces,
  secretXmlPlaces,
  type BodyHole,
  type BodyPiece,
  type Span,
} from "./bodyText";
import { hostSettings } from "./hosts";
import { numbered } from "./places";
import { isInsecureCurl } from "@/lib/utils/insecureFlag";
import {
  REDACTED_PLACEHOLDER,
  holdsSecret,
  isSecretCookie,
  isSecretHeaderName,
  isSecretName,
  redactAuthorizationValue,
} from "@/lib/utils/redaction";
import { fromJs, parseJsonExact, pyFloatRepr, pyJsonDumps, type BodyValue } from "./values";

/** A value taken from an earlier answer of a flow, by the name of its variable. */
export interface Capture {
  kind: "capture";
  name: string;
  /** Text already (a header, a cookie), not a JSON value. */
  text: boolean;
}

/** A secret part of a value, read from an environment variable when the test runs. */
export interface SecretPart {
  env: string;
  /** The value from the cURL command (for .env.example it stays out; only the name is written). */
  value: string;
  /** Where else the test gets the value: a setting, one made during the run, an earlier answer. */
  from?: Extract<Source, { kind: "setting" | "unique" }> | Capture | { kind: "file"; path: string };
}

/** A value made of literal text and secrets: "Bearer " + API_TOKEN. */
export type Val = ReadonlyArray<string | SecretPart>;

export const valText = (v: Val): string =>
  v.map((p) => (typeof p === "string" ? p : p.value)).join("");
export const hasSecret = (v: Val): boolean => v.some((p) => typeof p !== "string" && !p.from);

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
      /** Where the holes stand in `text`. */
      cuts?: Array<{ span: Span; hole: BodyHole<Val> }>;
    };

/** --cert, --key, --cacert and their options. */
export interface Certificate {
  cert: string | null;
  key: string | null;
  /** The certificate file is PKCS#12 (.p12, .pfx) rather than PEM. */
  p12: boolean;
  /** Null when the key has none. */
  password: Val | null;
  /** The certificate authority's file. */
  ca: string | null;
}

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
  /** The same values where the test gets them from somewhere else, by parameter name. */
  pathVals: Record<string, Val>;
  certificate: Certificate | null;
  /** The request goes through the user's own code (a signature, an encrypted field) before it is sent. */
  signed: boolean;
  /** Headers left to that code. */
  signedHeaders: string[];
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
  /** The emitter sets client certificates, so the model doesn't warn that they are missing. */
  certificates?: boolean;
  /** Values that come from an earlier answer of a flow, by place, with the text around them. */
  captures?: ReadonlyMap<Place, Val>;
  /** The emitter can read a text field from a file, as -F 'data=<meta.json' does. */
  readsFiles?: boolean;
  /** Told the variable of each secret and where it stands. */
  onSecret?: (place: Place, env: string, value: string) => void;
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
  return /^\d/.test(snake) ? `SECRET_${snake}` : notTheSystems(snake);
}

/** Names the shell or the system always sets: $PWD is the current folder, whatever a .env file says. */
const SYSTEM_NAMES =
  /^(PWD|OLDPWD|USER|USERNAME|LOGNAME|HOME|PATH|PATHEXT|HOST|HOSTNAME|COMPUTERNAME|USERDOMAIN|LANG|LANGUAGE|SHELL|TERM|TEMP|TMP|TMPDIR|OS|MAIL|EDITOR|DISPLAY|CI)$/;

export const isSystemName = (name: string): boolean => SYSTEM_NAMES.test(name);

/** The variable for a value called that: API_PWD for PWD. */
export const notTheSystems = (name: string): string => (isSystemName(name) ? `API_${name}` : name);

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
  secret: (name: string, value: string, place?: Place) => Val,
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
    password = secret(
      "PROXY_PASSWORD",
      decode(colon >= 0 ? userinfo.slice(colon + 1) : ""),
      "proxy password"
    );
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

/** The client certificate and private CA of --cert, --key, --cacert, --pass and --cert-type. */
function readCertificate(
  ssl: Record<string, unknown>,
  secret: (name: string, value: string, place?: Place) => Val
): Certificate | null {
  const text = (name: string) => (truthy(ssl[name]) ? pyText(ssl[name]) : null);
  // client.pem:password; a Windows path (C:\\certs\\a.pem) has a colon of its own.
  const [, cert = null, inline = null] =
    /^((?:[A-Za-z]:[\\/])?[^:]*)(?::([\s\S]*))?$/.exec(text("cert") ?? "") ?? [];
  const ca = text("cacert");
  if (!cert && !ca) return null;
  const password = text("pass") ?? inline;
  return {
    cert: cert || null,
    key: text("key"),
    p12: /p12/i.test(text("cert_type") ?? "") || /\.(p12|pfx)$/i.test(cert ?? ""),
    password: password ? secret("CLIENT_KEY_PASSWORD", password, "certificate password") : null,
    ca,
  };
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

  const design = parsed.test_design;
  const sources = design?.sources ?? {};
  let signed = false;
  const signedHeaders: string[] = [];

  /** The variable the user named for this value: used as it is, whatever other values share the name. */
  const namedSecret = (name: string, value: string): Val => {
    let part = named.find((s) => s.env === name);
    if (!part) named.push((part = { env: name, value }));
    if (!secrets.includes(part)) secrets.push(part);
    return [part];
  };

  /** What the user chose as the value's source, or null for the usual rules. */
  const chosen = (place: Place, value: string): Val | null => {
    const captured = opts.captures?.get(place);
    if (captured) return captured;
    const source = sources[place];
    if (source?.kind === "fixed") return [value];
    if (source?.kind === "setting") return [{ env: source.name, value, from: source }];
    if (source?.kind === "unique") return [{ env: "", value, from: source }];
    if (source?.kind === "custom") {
      signed = true;
      return [value];
    }
    if (!env) return null;
    const name = source?.kind === "secret" ? source.name : design?.secretNames?.[place];
    return name ? namedSecret(name, value) : null;
  };

  /** A secret value as an environment variable: the same value reuses its variable; a clash gets a suffix. */
  const secret = (name: string, value: string, place?: Place): Val => {
    const out = secretVal(name, value, place);
    const [part] = out;
    if (place !== undefined && out.length === 1 && typeof part !== "string" && part && !part.from)
      opts.onSecret?.(place, part.env, value);
    return out;
  };
  const secretVal = (name: string, value: string, place?: Place): Val => {
    const given = place === undefined ? null : chosen(place, value);
    if (given) return given;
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
    const place = `header ${name}`;
    const source = sources[place];
    if (opts.captures?.has(place) || (source && source.kind !== "secret"))
      return chosen(place, value)!;
    const lower = name.toLowerCase();
    if (lower === "cookie" && !source) {
      // Only the secret cookies' values move to the environment: "sid=" + SID + "; theme=dark"
      const out: Array<string | SecretPart> = [];
      value.split(/(;\s*)/).forEach((piece, i) => {
        const eq = i % 2 ? -1 : piece.indexOf("=");
        const cname = eq >= 0 ? piece.slice(0, eq).trim() : "";
        const cvalue = piece.slice(eq + 1);
        const cookie = `cookie ${cname}`;
        const moved =
          cname && cvalue
            ? (chosen(cookie, cvalue) ??
              (env && isSecretCookie(cname, cvalue) ? secret(cname, cvalue, cookie) : null))
            : null;
        if (moved) out.push(piece.slice(0, eq + 1), ...moved);
        else out.push(piece);
      });
      return out.reduce<Array<string | SecretPart>>((acc, p) => {
        const last = acc[acc.length - 1];
        if (typeof p === "string" && typeof last === "string") acc[acc.length - 1] = last + p;
        else if (p !== "") acc.push(p);
        return acc;
      }, []);
    }
    if (!env || (!isSecretHeaderName(name) && !source)) return [value];
    if (lower === "authorization" || lower === "proxy-authorization") {
      const masked = value.endsWith(REDACTED_PLACEHOLDER)
        ? value.slice(0, -REDACTED_PLACEHOLDER.length) + SENTINEL
        : redactAuthorizationValue(value, { placeholder: SENTINEL });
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
          ...secret(varName, value.slice(value.indexOf(prefix) + prefix.length).trim(), place),
        ];
      }
      return secret(lower === "authorization" ? "API_TOKEN" : "PROXY_TOKEN", value, place);
    }
    return secret(name, value, place);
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
  const headerList: Array<[string, Val]> = [];
  for (const [name, value] of headers.values()) {
    if (sources[`header ${name}`]?.kind === "custom") {
      signed = true;
      signedHeaders.push(name);
    } else headerList.push([name, headerVal(name, value)]);
  }

  const pairs = Object.entries(parsed.query_params ?? {}).flatMap(([key, value]) =>
    (Array.isArray(value) ? value : [value]).map((v): [string, string] => [key, pyText(v)])
  );
  const queryKeys = numbered(pairs.map(([key]) => key));
  const query = pairs.map(([key, text], i): [string, Val] => {
    const place = `query ${queryKeys[i]}`;
    return [
      key,
      chosen(place, text) ?? (env && isSecretName(key) ? secret(key, text, place) : [text]),
    ];
  });

  const cookies: Array<[string, Val]> = Object.entries(parsed.cookies ?? {}).map(([key, value]) => {
    const text = pyText(value);
    const place = `cookie ${key}`;
    return [
      key,
      chosen(place, text) ??
        (env && isSecretCookie(key, value) ? secret(key, text, place) : [text]),
    ];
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
      user: chosen("auth user", user) ?? (isKey ? secret("API_KEY", user, "auth user") : [user]),
      password: secret("API_PASSWORD", password, "auth password"),
      domain,
    };
  }
  const bearer = truthy(authConfig.bearer_token)
    ? secret("API_TOKEN", pyText(authConfig.bearer_token), "auth token")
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
      // -F 'data=<meta.json' sends what the file holds, as text.
      const path = literal.has(name)
        ? undefined
        : /^\[File contents: ([^\]\n]+)\]$/.exec(text)?.[1];
      if (path && !opts.readsFiles)
        warnings.push(
          `The form field '${name}' is the text of ${path}: read the file in the test.`
        );
      parts.push({
        kind: "text",
        name,
        value:
          ((path &&
            opts.readsFiles && [{ env: "", value: "", from: { kind: "file" as const, path } }]) ||
            chosen(`part ${name}`, text)) ??
          (isSecretName(name) ? secret(name, text, `part ${name}`) : [text]),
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
  // A value that was taken out no longer looks like a secret; the name of its variable is still written down.
  const known = env ? Object.keys(design?.secretNames ?? {}) : [];
  if (body.kind === "text") {
    const cuts: Array<{ span: Span; hole: BodyHole<Val> }> = [];
    if (form) {
      const given = formPairs(body.text);
      const keys = numbered(given.map((pair) => pair.name));
      given.forEach((pair, i) => {
        const place = `form ${keys[i]}`;
        const value =
          chosen(place, pair.value) ??
          (env && pair.value && isSecretFormPair(pair.name, pair.value)
            ? secret(pair.name, pair.value, place)
            : null);
        if (value && pair.rawValue !== null && value.some((p) => typeof p !== "string"))
          cuts.push({ span: pair.span, hole: { value, encoding: "form" } });
      });
    } else if (body.value !== undefined) {
      const holes = new Map<string, BodyHole<Val>>();
      const names = new Map(
        env ? secretPlaces(body.value).map(({ pointer, name }) => [pointer, name]) : []
      );
      for (const place of [...Object.keys(sources), ...known, ...(opts.captures?.keys() ?? [])])
        if (/^(\/|$)/.test(place) && !names.has(place)) names.set(place, "");
      const spans = names.size ? locateJson(body.text) : new Map<string, Span>();
      for (const [pointer, name] of names) {
        const span = spans.get(pointer);
        const given = atPointer(body.value, pointer);
        if (!span || given === undefined || given === null) continue;
        const isText =
          typeof given === "string" &&
          !(given === REDACTED_PLACEHOLDER && design?.secretRaw?.includes(pointer));
        const written = typeof given === "string" ? given : body.text.slice(span.start, span.end);
        const value =
          chosen(pointer, written) ?? (name ? secret(name, written, pointer) : [written]);
        if (value.every((p) => typeof p === "string")) continue;
        const hole: BodyHole<Val> = { value, encoding: isText ? "json" : "raw" };
        holes.set(pointer, hole);
        cuts.push({
          span: isText ? { start: span.start + 1, end: span.end - 1 } : span,
          hole,
        });
      }
      if (holes.size) body.holes = holes;
    } else if (detectFormat(parsed) === "xml") {
      const names = new Map(
        env ? secretXmlPlaces(body.text).map(({ spot, name }) => [spot.path, name]) : []
      );
      const placed = [...Object.keys(sources), ...known, ...(opts.captures?.keys() ?? [])];
      for (const spot of names.size || placed.some((p) => p.startsWith("xml "))
        ? locateXml(body.text)
        : []) {
        if (spot.value === null) continue;
        const name = names.get(spot.path);
        const value =
          chosen(`xml ${spot.path}`, spot.value) ??
          (name ? secret(name, spot.value, `xml ${spot.path}`) : null);
        if (value?.some((p) => typeof p !== "string"))
          cuts.push({ span: spot.inner, hole: { value, encoding: "xml" } });
      }
    }
    if (cuts.length) {
      body.pieces = cutHoles(body.text, cuts);
      body.cuts = cuts;
    }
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
  const ssl = rec(rec(parsed.ssl_config).basic);
  if (!opts.certificates) warnings.push(...certificateWarnings(ssl, insecure));
  const certificate = readCertificate(ssl, secret);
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
    pathValues: design?.pathValues ?? {},
    pathVals: Object.fromEntries(
      (parsed.path_parameters ?? []).flatMap((param) => {
        const name = pyText(param);
        const given = design?.pathValues?.[name] ?? "";
        const place = `path ${name}`;
        const val =
          chosen(place, given) ??
          (env && given && isSecretName(name) ? secret(name, given, place) : null);
        return val ? [[name, val] as const] : [];
      })
    ),
    certificate,
    signed,
    signedHeaders,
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
