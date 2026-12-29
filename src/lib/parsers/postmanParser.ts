import { isSecretName } from "@/lib/utils/redaction";
import type {
  ImportedRequest,
  PostmanAuth,
  PostmanBody,
  PostmanCollection,
  PostmanEnvironment,
  PostmanEvent,
  PostmanExample,
  PostmanFormField,
  PostmanHeader,
  PostmanItem,
  PostmanRequest,
  PostmanUrl,
  PostmanVariable,
} from "@/types/import";
import type { ImportedDesign } from "@/lib/design/importDesign";
import { isDynamic } from "@/lib/design/importDesign";
import { convertTestScripts, readPreRequest } from "./postmanTests";
import { encodePathValue, encodeQueryPart } from "@/lib/utils/urlBuilder";
import { fileFieldText, textField } from "@/lib/curl/formField";
import {
  type CurlForm,
  type CurlParts,
  encodeKeepingPlaceholders,
  findPlaceholders,
  hasHeaderNamed,
  renderCurl,
} from "./curlText";

type Vars = Record<string, string>;

const stringify = (value: unknown): string => {
  if (value === undefined || value === null) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
};

export function variablesFromList(list: PostmanVariable[] | undefined): Vars {
  const vars: Vars = {};
  for (const v of list ?? []) {
    const key = v?.key ?? v?.id;
    if (!key || v.disabled) continue;
    vars[key] = stringify(v.value);
  }
  return vars;
}

/** What tells one collection from another: a new version of it keeps this. */
export const collectionId = (collection?: PostmanCollection): string =>
  collection?.info?._postman_id || collection?.info?.name || "";

/** Variables of a Postman environment (or globals) export. Disabled entries are ignored. */
export function environmentVariables(env: PostmanEnvironment | null | undefined): Vars {
  if (!env) return {};
  const vars: Vars = {};
  for (const v of env.values ?? []) {
    if (!v?.key || v.enabled === false) continue;
    vars[v.key] = stringify(v.value);
  }
  return { ...variablesFromList(env.variable), ...vars };
}

const VARIABLE = /\{\{\s*([^{}]+?)\s*\}\}/g;

/**
 * Replaces `{{name}}` with its value (values may reference other variables). Unknown names stay as written, and so do
 * the ones without a value: a shared collection has its secrets emptied, and a script fills others in.
 */
function resolve(text: string, vars: Vars, depth = 0): string {
  if (!text.includes("{{")) return text;
  return text.replace(VARIABLE, (whole, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, name)) return whole;
    if (vars[name] === "") return whole;
    const value = vars[name]!;
    return depth < 5 ? resolve(value, vars, depth + 1) : value;
  });
}

/** An address; {{baseUrl}}{{prefix}}/users: after a host nothing is a value too. */
const resolveAddress = (text: string, vars: Vars): string =>
  resolve(
    text.replace(VARIABLE, (whole, name: string, at: number) =>
      vars[name] === "" && /\}\}$|:\/\/[^/?#]+$/.test(text.slice(0, at)) ? "" : whole,
    ),
    vars,
  );

/** Substitutes variables inside every string of a JSON value, so a value with a quote or newline stays valid JSON. */
function resolveDeep(value: unknown, vars: Vars): unknown {
  if (typeof value === "string") return resolve(value, vars);
  if (Array.isArray(value)) return value.map((item) => resolveDeep(item, vars));
  if (value !== null && typeof value === "object") {
    // No prototype, so a "__proto__" key stays an ordinary key.
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [key, item] of Object.entries(value)) out[resolve(key, vars)] = resolveDeep(item, vars);
    return out;
  }
  return value;
}

function resolveGraphqlVariables(rawVars: unknown, vars: Vars): unknown {
  if (typeof rawVars !== "string") return resolveDeep(rawVars, vars);
  try {
    return resolveDeep(JSON.parse(rawVars), vars);
  } catch {
    // Not JSON as written, for example an unquoted {{id}}: substitute first, then try again.
    const text = resolve(rawVars, vars);
    try {
      return JSON.parse(text);
    } catch {
      return text; // keep what the user wrote rather than drop it
    }
  }
}

// ── auth ─────────────────────────────────────────────────────────────────────

function authParams(auth: PostmanAuth, type: string): Record<string, string> {
  const raw = auth[type];
  const params: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry && typeof entry === "object" && "key" in entry) {
        params[String((entry as { key: unknown }).key)] = stringify((entry as { value?: unknown }).value);
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) params[k] = stringify(v);
  }
  return params;
}

interface AuthResult {
  headers: Array<[string, string]>;
  query: Array<[string, string]>;
  user?: string;
  userMode?: "digest";
  warnings: string[];
}

function mapAuth(auth: PostmanAuth | undefined, vars: Vars): AuthResult {
  const result: AuthResult = { headers: [], query: [], warnings: [] };
  const type = auth?.type;
  if (!auth || !type || type === "noauth" || type === "inherit") return result;
  const p = Object.fromEntries(Object.entries(authParams(auth, type)).map(([k, v]) => [k, resolve(v, vars)]));

  switch (type) {
    case "bearer":
      result.headers.push(["Authorization", `Bearer ${p.token ?? ""}`]);
      break;
    case "basic":
      result.user = `${p.username ?? ""}:${p.password ?? ""}`;
      break;
    case "digest":
      result.user = `${p.username ?? ""}:${p.password ?? ""}`;
      result.userMode = "digest";
      break;
    case "apikey": {
      const key = p.key ?? "";
      if (!key) break;
      if ((p.in ?? "header") === "query") result.query.push([key, p.value ?? ""]);
      else result.headers.push([key, p.value ?? ""]);
      break;
    }
    case "oauth2": {
      const prefix = p.headerPrefix === undefined ? "Bearer" : p.headerPrefix;
      // A Postman export carries a token only if one was fetched; otherwise leave a variable to fill in.
      const token = p.accessToken || resolve("{{accessToken}}", vars);
      if (p.addTokenTo === "queryParams") result.query.push(["access_token", token]);
      else result.headers.push(["Authorization", `${prefix ? prefix + " " : ""}${token}`]);
      break;
    }
    default:
      result.warnings.push(`Auth type "${type}" is not converted; add its credentials manually.`);
  }
  return result;
}

// ── url ──────────────────────────────────────────────────────────────────────

const encodePathSegment = (plain: string) =>
  encodeURIComponent(plain).replace(/%(3A|40|24|26|2B|2C|3B|3D)/g, (_m, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );

const encodePart = (text: string, isKey = false) =>
  encodeKeepingPlaceholders(text, (plain) => encodeQueryPart(plain, isKey));

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

interface BuiltUrl {
  url: string;
  unresolved: string[];
}

function buildUrl(
  input: string | PostmanUrl | undefined,
  vars: Vars,
  extraQuery: Array<[string, string]>,
): BuiltUrl {
  const unresolved: string[] = [];
  const pathVars: Vars = {};
  let base = "";
  let query: string[] = [];

  const fillPath = (segment: string): string => {
    const m = /^:([A-Za-z_][\w.-]*)$/.exec(segment);
    if (!m) return encodeKeepingPlaceholders(segment, encodePathSegment);
    const value = pathVars[m[1]!];
    if (value === undefined || value === "") {
      unresolved.push(`:${m[1]}`);
      return segment;
    }
    return encodeKeepingPlaceholders(value, (plain) => encodePathValue(plain));
  };

  const url: PostmanUrl = typeof input === "string" ? { raw: input } : input ?? {};
  for (const v of url.variable ?? []) {
    if (v?.key) pathVars[v.key] = resolve(stringify(v.value), vars);
  }

  const hostText = Array.isArray(url.host) ? url.host.join(".") : url.host ?? "";
  if (hostText) {
    // Structured form: host / port / path / query.
    let host = resolveAddress(hostText, vars).replace(/\/+$/, "");
    const port = url.port ? resolve(String(url.port), vars) : "";
    if (port && !/:\d+$/.test(host)) host += `:${port}`;
    const protocol = url.protocol ? resolve(url.protocol, vars).replace(/:?\/*$/, "") : "";
    if (protocol && !SCHEME.test(host)) host = `${protocol}://${host}`;
    const segments = Array.isArray(url.path)
      ? // A variable can hold several parts, {{apiPath}} with auth/v1: Postman sends its slashes as they are.
        url.path.flatMap((s) => resolve(String(s), vars).split(/\/(?![^{}]*\}\})/))
      : (url.path ? resolve(url.path, vars) : "").split("/");
    const path = segments.filter((s, i) => s !== "" || i === segments.length - 1).map(fillPath).join("/");
    base = host + (path ? "/" + path.replace(/^\/+/, "") : "");
    query = (url.query ?? [])
      .filter((q) => q && !q.disabled && (q.key ?? "") !== "")
      .map((q) => {
        const key = encodePart(resolve(String(q.key), vars), true);
        return q.value === null || q.value === undefined ? key : `${key}=${encodePart(resolve(String(q.value), vars))}`;
      });
  } else if (url.raw) {
    // Raw form only: split off ?query and #fragment, fill :pathVars, re-encode the query pairs.
    const raw = resolveAddress(url.raw, vars);
    const hashAt = raw.indexOf("#");
    const noHash = hashAt < 0 ? raw : raw.slice(0, hashAt);
    const queryAt = noHash.indexOf("?");
    const head = queryAt < 0 ? noHash : noHash.slice(0, queryAt);
    const tail = queryAt < 0 ? "" : noHash.slice(queryAt + 1);
    const schemeLen = SCHEME.exec(head)?.[0].length ?? 0;
    const hostEnd = head.indexOf("/", schemeLen);
    const hostPart = hostEnd < 0 ? head : head.slice(0, hostEnd);
    const pathPart = hostEnd < 0 ? "" : head.slice(hostEnd + 1);
    base = hostPart + (hostEnd < 0 ? "" : "/" + pathPart.split("/").map(fillPath).join("/"));
    query = tail
      .split("&")
      .filter((pair) => pair !== "")
      .map((pair) => {
        const eq = pair.indexOf("=");
        return eq < 0 ? encodePart(pair, true) : `${encodePart(pair.slice(0, eq), true)}=${encodePart(pair.slice(eq + 1))}`;
      });
  }

  for (const [k, v] of extraQuery) query.push(`${encodePart(k, true)}=${encodePart(v)}`);

  // {{scheme}}://{{host}} brings its own.
  if (base && !SCHEME.test(base) && !/^\{\{[^{}]+\}\}:\/\//.test(base)) base = `https://${base}`;
  return { url: base + (query.length ? "?" + query.join("&") : ""), unresolved };
}

// ── body ─────────────────────────────────────────────────────────────────────

const RAW_CONTENT_TYPES: Record<string, string> = {
  json: "application/json",
  xml: "application/xml",
  html: "text/html",
  javascript: "application/javascript",
  text: "text/plain",
};

interface BodyResult {
  data?: string;
  dataBinary?: string;
  forms?: CurlForm[];
  contentType?: string;
  warnings: string[];
}

function mapBody(body: PostmanBody | undefined, vars: Vars): BodyResult {
  const result: BodyResult = { warnings: [] };
  if (!body) return result;
  switch (body.mode) {
    case "raw": {
      if (body.raw === undefined || body.raw === "") break;
      result.data = resolve(body.raw, vars);
      const language = body.options?.raw?.language;
      if (language && RAW_CONTENT_TYPES[language]) result.contentType = RAW_CONTENT_TYPES[language];
      break;
    }
    case "urlencoded": {
      const pairs = (body.urlencoded ?? [])
        .filter((f) => f && !f.disabled && f.key)
        .map((f) => `${encodePart(resolve(f.key, vars), true)}=${encodePart(resolve(stringify(f.value), vars))}`);
      if (pairs.length) result.data = pairs.join("&");
      break;
    }
    case "formdata": {
      const forms: CurlForm[] = [];
      for (const f of (body.formdata ?? []) as PostmanFormField[]) {
        if (!f || f.disabled || !f.key) continue;
        const name = resolve(f.key, vars);
        if (f.type === "file") {
          const src = Array.isArray(f.src) ? f.src[0] : f.src;
          if (!src) result.warnings.push(`File field "${name}" has no source path; replace the placeholder.`);
          if (Array.isArray(f.src) && f.src.length > 1)
            result.warnings.push(`File field "${name}" has ${f.src.length} files; only the first is imported.`);
          forms.push({ field: fileFieldText(name, src ? resolve(src, vars) : "path/to/file") });
        } else {
          const value = resolve(stringify(f.value), vars);
          forms.push(textField(name, value, f.contentType ? resolve(f.contentType, vars) : undefined));
        }
      }
      if (forms.length) result.forms = forms;
      break;
    }
    case "file": {
      const src = body.file?.src;
      result.dataBinary = `@${src ? resolve(src, vars) : "path/to/file"}`;
      if (!src) result.warnings.push("File body has no source path; replace the placeholder.");
      break;
    }
    case "graphql": {
      const query = resolve(body.graphql?.query ?? "", vars);
      const payload: Record<string, unknown> = { query };
      const rawVars = body.graphql?.variables;
      if (rawVars !== undefined && rawVars !== "") {
        payload.variables = resolveGraphqlVariables(rawVars, vars);
      }
      result.data = JSON.stringify(payload, null, 2);
      result.contentType = "application/json";
      break;
    }
    default:
      break;
  }
  return result;
}

// ── request ──────────────────────────────────────────────────────────────────

function parseHeaders(header: PostmanRequest["header"]): PostmanHeader[] {
  if (Array.isArray(header)) return header;
  if (typeof header !== "string") return [];
  return header
    .split(/\r?\n/)
    .map((line) => {
      const at = line.indexOf(":");
      return at < 0 ? null : { key: line.slice(0, at).trim(), value: line.slice(at + 1).trim() };
    })
    .filter((h): h is PostmanHeader => !!h && h.key !== "");
}

interface Converted {
  curl: string;
  url: string;
  method: string;
  unresolved: string[];
  warnings: string[];
}

function convertRequest(request: PostmanRequest | string, vars: Vars, inheritedAuth: PostmanAuth | undefined): Converted {
  const req: PostmanRequest = typeof request === "string" ? { url: request } : request;
  const method = (req.method || "GET").toUpperCase();

  // Request auth wins; "inherit" and a missing auth fall through to folder / collection auth.
  const auth = req.auth && req.auth.type && req.auth.type !== "inherit" ? req.auth : inheritedAuth;
  const authResult = mapAuth(auth, vars);

  const { url, unresolved } = buildUrl(req.url, vars, authResult.query);

  const headers: Array<[string, string]> = [];
  for (const h of parseHeaders(req.header)) {
    if (!h || h.disabled || !h.key) continue;
    headers.push([resolve(h.key, vars), resolve(stringify(h.value), vars)]);
  }
  for (const [name, value] of authResult.headers) {
    if (!hasHeaderNamed(headers, name)) headers.push([name, value]);
  }

  const body = mapBody(req.body, vars);
  if (body.contentType && !hasHeaderNamed(headers, "Content-Type")) headers.push(["Content-Type", body.contentType]);

  const parts: CurlParts = {
    method,
    url,
    headers,
    user: authResult.user !== undefined && !hasHeaderNamed(headers, "Authorization") ? authResult.user : undefined,
    userMode: authResult.userMode,
    data: body.data,
    dataBinary: body.dataBinary,
    forms: body.forms,
  };
  const curl = renderCurl(parts);
  return {
    curl,
    url,
    method,
    unresolved: [...findPlaceholders(curl), ...unresolved],
    warnings: [...authResult.warnings, ...body.warnings],
  };
}

interface Scope {
  /** Collection and folder variables, inner folders over outer ones. */
  vars: Vars;
  /** Environment variables; they beat every collection-level variable. */
  env: Vars;
  auth: PostmanAuth | undefined;
  folders: string[];
  /** Scripts of the collection and the folders around: they apply to every request inside. */
  events: PostmanEvent[];
  /** Variables that Postman itself marks as secret. */
  secrets: Set<string>;
  /** Variables that scripts of the requests so far store: a later request gets them from the answer. */
  captured: Set<string>;
}

const secretsIn = (...lists: Array<ReadonlyArray<{ key?: string; type?: string }> | undefined>): string[] =>
  lists.flatMap((list) => (list ?? []).flatMap((v) => (v?.type === "secret" && v.key ? [v.key] : [])));

/** A text for each secret variable that can't be anything else; a number stays one, so that JSON stays JSON. */
const secretMarks = (names: Iterable<string>, vars: Vars, kind = ""): Marks =>
  [...names].flatMap((name, i) => {
    const value = resolve(vars[name] ?? "", vars);
    const mark = /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value) ? String(8805550001 + i) : `curlcraftmark${kind}${i}x`;
    return value ? [{ name, value, mark }] : [];
  });

type Marks = NonNullable<ImportedDesign["secrets"]>;

const marksOf = (secrets: Marks): Vars => Object.fromEntries(secrets.map((s) => [s.name, s.mark]));

/** {{authPath}} or auth/v1: a piece of the address. A token can hold a slash too (T024B/xyz9), so words alone count. */
const isPathPiece = ({ name, value }: { name: string; value: string }) =>
  value.includes("/") &&
  (/(path|url|uri|endpoint)$/i.test(name) || /^\/?[a-z]+([-_.][a-z]+)*\d{0,2}(\/[a-z]+([-_.][a-z]+)*\d{0,2})*\/?$/.test(value));

/** "http://{{host}}:{{port}}" of an address, when a variable says where the request goes. */
function hostTemplate(input: string | PostmanUrl | undefined): string | undefined {
  const url: PostmanUrl = typeof input === "string" ? { raw: input } : input ?? {};
  const host = Array.isArray(url.host) ? url.host.join(".") : url.host ?? "";
  const text = host
    ? `${url.protocol && !SCHEME.test(host) ? `${url.protocol.replace(/:?\/*$/, "")}://` : ""}${host}${url.port ? `:${url.port}` : ""}`
    : (/^\s*(?:(?:[\w+.-]+|\{\{[^{}]+\}\}):\/\/)?(?:\{\{[^{}]+\}\}|[^/?#\s{])+/.exec(url.raw ?? "")?.[0] ?? "");
  return text.includes("{{") ? text.trim() : undefined;
}

/** Where a mark stands in a command made by this parser. */
const inHost = (url: string, mark: string) => new RegExp(`^\\w+://[^/?#]*${mark}`).test(url);
const inPathOf = (url: string, mark: string) => new RegExp(`^[^?#]*${mark}`).test(url);
const namesHeader = (curl: string, mark: string) => new RegExp(`-H '[^':]*${mark}[^':]*:`).test(curl);

/**
 * The parts of the address that are secrets by their name, /reset/{{resetToken}} and /reset/:token: once they are
 * filled in, nothing there tells them from any other text.
 */
function markedParts(request: PostmanRequest | string, vars: Vars, typed: ReadonlySet<string>): { request: PostmanRequest | string; parts: Marks } {
  const url = typeof request === "string" ? request : request.url;
  const parts: Marks = [];
  const mark = (name: string, value: string) => {
    if (!value) return value;
    const part = { name, value, mark: `curlcraftpart${parts.length}x` };
    parts.push(part);
    return part.mark;
  };
  const inPath = (text: string) =>
    text.replace(/(^|\/)\{\{\s*([^{}/]+?)\s*\}\}(?=\/|$)/g, (whole, slash: string, name: string) => {
      const value = resolve(vars[name] ?? "", vars);
      // {{authPath}} with a/b in it is a piece of the address, and no key.
      if (!value || isPathPiece({ name, value }) || !(isSecretName(name) || typed.has(name))) return whole;
      // Each piece of a token with slashes is a part of the address, and so a variable of its own.
      return slash + value.split("/").map((part, i) => mark(i ? `${name} ${i + 1}` : name, part)).join("/");
    });
  const inUrl = (text: string) => {
    const [, host = "", path = "", rest = ""] = /^((?:[a-z][\w+.-]*:\/\/)?[^/?#]*)([^?#]*)(.*)$/is.exec(text)!;
    return host + inPath(path) + rest;
  };
  let next: typeof url = url;
  if (typeof url === "string") next = inUrl(url);
  else if (url)
    next = {
      ...url,
      ...(url.path
        ? { path: Array.isArray(url.path) ? url.path.map((s) => inPath(String(s))) : inPath(url.path) }
        : typeof url.raw === "string" && { raw: inUrl(url.raw) }),
      ...(url.variable && {
        variable: url.variable.map((v) =>
          v?.key && isSecretName(v.key) ? { ...v, value: mark(v.key, resolve(String(v.value ?? ""), vars)) } : v,
        ),
      }),
    };
  return { request: typeof request === "string" ? (next as string) : { ...request, url: next }, parts };
}

const eventsOf = (item: { event?: PostmanEvent[] }): PostmanEvent[] =>
  Array.isArray(item.event) ? item.event.filter(Boolean) : [];

/** The first saved example that shows a success, as an answer to propose checks from. */
function exampleAnswer(examples: PostmanExample[] | undefined): ImportedDesign["sample"] {
  const list = Array.isArray(examples) ? examples : [];
  const example = list.find((r) => r && typeof r.code === "number" && r.code >= 200 && r.code < 300);
  if (!example) return undefined;
  const headers = Array.isArray(example.header)
    ? example.header.flatMap((h): Array<[string, string]> => (h?.key ? [[h.key, stringify(h.value)]] : []))
    : [];
  return { status: example.code ?? null, headers, body: example.body ?? "" };
}

/** What the request's scripts and saved examples say, and how many of its checks could be converted. */
function readDesign(
  item: PostmanItem,
  scope: Scope,
): { design?: ImportedDesign; checks?: { converted: number; kept: number } } {
  const events = [...scope.events, ...eventsOf(item)];
  const script = convertTestScripts(events);
  const before = readPreRequest(events);
  const sample = exampleAnswer(item.response);
  const status = script.status ?? (sample?.status ? [sample.status] : undefined);
  const notes = [...before.notes, ...script.notes];
  const design: ImportedDesign = {
    ...(script.checks.length && { checks: script.checks }),
    ...(status && { status }),
    ...(notes.length && { notes }),
    ...(sample && { sample }),
    ...(script.stored.length && { stored: script.stored }),
    ...(before.signs.length && { signs: before.signs }),
    ...(script.schema !== undefined && {
      spec: {
        operation: "",
        fields: [],
        statuses: [],
        responses: { [String((status ?? [200])[0])]: script.schema },
      },
    }),
  };
  return {
    ...(Object.keys(design).length && { design }),
    ...((script.converted || script.kept) && { checks: { converted: script.converted, kept: script.kept } }),
  };
}

const ownAuth = (auth: PostmanAuth | undefined) => (auth && auth.type && auth.type !== "inherit" ? auth : undefined);

/** The variables in an API key sign-in: a key, though it can go out in a header of any name. */
const apiKeyNames = (auth: PostmanAuth | undefined): string[] =>
  auth?.type === "apikey" ? [...(authParams(auth, "apikey").value ?? "").matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map((m) => m[1]!) : [];

/** The variable of a password that the request sends once more: {"password":"{{first}}","confirm":"{{first}}"}. */
function repeatedPasswords(request: PostmanRequest | string): string[] {
  // Postman writes an address twice, whole and in parts.
  const once =
    typeof request === "string" || typeof request.url === "string" ? request : { ...request, url: { ...request.url, raw: "" } };
  const text = JSON.stringify(once);
  const names = new Set<string>();
  for (const place of [
    /"([\w\-.[\]]{1,60})\\*"\s*:\s*\\*"\{\{([^{}"]+)\}\}\\*"/g,
    /"key":"([\w\-.[\]]{1,60})","value":"\{\{([^{}"]+)\}\}"/g,
  ])
    for (const [, key, name] of text.matchAll(place))
      if (/pass|pwd|secret/i.test(key!) && isSecretName(key!)) names.add(name!);
  return [...names].filter((name) => text.split(`{{${name}}}`).length > 2).map((name) => name.trim());
}

function extractItems(items: PostmanItem[], scope: Scope, out: ImportedRequest[]): void {
  for (const item of items) {
    if (!item) continue;
    if (Array.isArray(item.item)) {
      extractItems(
        item.item,
        {
          ...scope,
          vars: { ...scope.vars, ...variablesFromList(item.variable) },
          secrets: new Set([...scope.secrets, ...secretsIn(item.variable)]),
          auth: ownAuth(item.auth) ?? scope.auth,
          folders: item.name ? [...scope.folders, item.name] : scope.folders,
          events: [...scope.events, ...eventsOf(item)],
        },
        out,
      );
    } else if (item.request) {
      const vars = { ...scope.vars, ...variablesFromList(item.variable), ...scope.env };
      // The collection's own value for one of these is an old one.
      for (const name of scope.captured) delete vars[name];
      const converted = convertRequest(item.request, vars, ownAuth(item.auth) ?? scope.auth);
      const unresolved = converted.unresolved.filter((v) => {
        const name = v.replace(/^\{\{\s*|\s*\}\}$/g, "");
        return !isDynamic(name) && !scope.captured.has(name);
      });
      const { design: known, checks } = readDesign(item, scope);
      const signIn = typeof item.request === "string" ? undefined : ownAuth(item.request.auth);
      const told = new Set([
        ...scope.secrets,
        ...secretsIn(item.variable),
        ...apiKeyNames(signIn ?? ownAuth(item.auth) ?? scope.auth),
        ...repeatedPasswords(item.request),
      ]);
      // By its name too, wherever it stands: a place can have a name that says nothing. Not where the value is part of
      // an address or the name of a header ({{authUrl}}, {{apiKeyHeader}}).
      const byName = secretMarks(Object.keys(vars).filter((name) => isSecretName(name) && !told.has(name)), vars, "n");
      const probe = byName.length
        ? convertRequest(item.request, { ...vars, ...marksOf(byName) }, ownAuth(item.auth) ?? scope.auth)
        : { url: "", curl: "" };
      const typed = new Set([
        ...told,
        ...byName.flatMap((s) =>
          inHost(probe.url, s.mark) || namesHeader(probe.curl, s.mark) || (isPathPiece(s) && inPathOf(probe.url, s.mark))
            ? []
            : [s.name],
        ),
        // The ones without a value.
        ...Object.keys(vars).filter((name) => isSecretName(name) && !vars[name]),
      ]);
      const { request, parts } = markedParts(item.request, vars, typed);
      const named = secretMarks(typed, vars);
      const secrets = [...named, ...parts];
      let design = known;
      if (secrets.length) {
        // The same request with a mark at every {{name}}: a value like "test" can stand in other places of its own.
        const marked = convertRequest(request, { ...vars, ...marksOf(named) }, ownAuth(item.auth) ?? scope.auth).curl;
        const used = secrets.filter((s) => marked.includes(s.mark));
        if (used.length) design = { ...known, secrets: used, marked: { curl: marked, of: converted.curl } };
      }
      const missing = [...typed].filter((name) => unresolved.some((v) => v.replace(/[{}\s]/g, "") === name));
      if (missing.length) design = { ...design, missingSecrets: missing };
      design?.stored?.forEach(({ name }) => scope.captured.add(name));
      out.push({
        // Postman ids repeat across copies of a request, and the dialog selects by id.
        id: String(out.length),
        name: item.name || "Request",
        method: converted.method,
        url: converted.url,
        curlCommand: converted.curl,
        hostTemplate: hostTemplate(typeof item.request === "string" ? item.request : item.request.url),
        folder: scope.folders.length ? scope.folders.join(" / ") : undefined,
        unresolvedVariables: unresolved.length ? unresolved : undefined,
        warnings: converted.warnings.length ? converted.warnings : undefined,
        ...(design && { design }),
        ...(checks && { checks }),
      });
    }
  }
}

/**
 * Converts a Postman collection to cURL commands. `{{variables}}` are resolved from the environment
 * first, then from request/folder/collection variables (inner scopes over outer ones).
 */
export function parsePostmanCollection(
  collection: PostmanCollection,
  environment?: PostmanEnvironment | null,
): ImportedRequest[] {
  const out: ImportedRequest[] = [];
  extractItems(
    collection.item || [],
    {
      vars: variablesFromList(collection.variable),
      env: environmentVariables(environment),
      auth: ownAuth(collection.auth),
      folders: [],
      events: eventsOf(collection),
      secrets: new Set(secretsIn(collection.variable, environment?.values, environment?.variable)),
      captured: new Set(),
    },
    out,
  );
  return out;
}
