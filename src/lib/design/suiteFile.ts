/**
 * A suite as one file: requests, cases, checks, flows, environments and the Generate settings. A secret is saved
 * as the name of its variable, ${API_TOKEN}, and never as a value.
 */
import type { ParsedCurl } from "@/types/curl";
import type { Place, SuiteDesign } from "@/types/design";
import type { BatchItem } from "@/types/batch";
import { REDACTED_PLACEHOLDER, holdsSecret, redactParsedCurl } from "@/lib/utils/redaction";
import { emptySuite } from "./defaults";
import { newId } from "./importDesign";
import { hideChosen, safeName } from "./setValue";
import { safeSuite } from "./safeSuite";
import { readRequest, readSuite } from "./shape";
import { nameSecrets } from "./secretNames";

export const FILE_VERSION = 1;

export interface SuiteFileContent {
  items: BatchItem[];
  suite: SuiteDesign;
  /** The Generate settings of the file, as they were saved. */
  settings: Record<string, unknown> | null;
  /** Made by a newer version of the app: it opens, and saving over it would lose what this version can't read. */
  newer: boolean;
}

/** Copies of the body and notes for the reader of the cURL: made again when the file is opened. */
const DERIVED = ["data_raw", "warnings", "url"];

/** The request without its secrets; each redacted value holds the name of its variable. */
function saved(parsed: ParsedCurl): Record<string, unknown> {
  const names = parsed.test_design?.secretNames ?? {};
  const sources = parsed.test_design?.sources ?? {};
  const hidden = new Map<Place, string>(Object.entries(names));
  for (const [place, source] of Object.entries(sources))
    if (source.kind === "secret") hidden.set(place, source.name);
  const redacted = redactParsedCurl(parsed);
  keepUsers(parsed, redacted, hidden);
  const chosen = hideChosen(redacted, (name) => mark(name));
  const out = withNames(chosen, hidden) as unknown as Record<string, unknown>;
  for (const key of DERIVED) delete out[key];
  return out;
}

/**
 * The user name of a sign-in is written into the tests as it is, so a file without it would open as another suite.
 * It stays unless it is itself a key.
 */
function keepUsers(
  from: ParsedCurl,
  redacted: ParsedCurl,
  hidden: ReadonlyMap<Place, string>
): void {
  const plain = (user: string) => user !== "" && !holdsSecret(user);
  const user = from.auth_config?.user;
  if (typeof user === "string" && !hidden.has("auth user") && !user.includes(":") && plain(user))
    redacted.auth_config = { ...redacted.auth_config, user };
  const proxy = from.proxy_config?.basic as Record<string, unknown> | undefined;
  const password = mark(hidden.get("proxy password"));
  const next: Record<string, string> = {};
  const signIn =
    typeof proxy?.proxy === "string" &&
    /^((?:[\w+.-]+:\/\/)?)([^@/:]*)(:[^@/]*)?@(.*)$/s.exec(proxy.proxy);
  if (signIn && plain(signIn[2]!))
    next.proxy = `${signIn[1]}${signIn[2]}${signIn[3] ? `:${password}` : ""}@${signIn[4]}`;
  if (typeof proxy?.proxy_user === "string") {
    const [name = "", ...rest] = proxy.proxy_user.split(":");
    if (plain(name)) next.proxy_user = rest.length ? `${name}:${password}` : name;
  }
  // --key names a file; only its password is a secret.
  const ssl = from.ssl_config?.basic as Record<string, unknown> | undefined;
  if (typeof ssl?.key === "string" && !/-----BEGIN/.test(ssl.key))
    redacted.ssl_config = {
      ...redacted.ssl_config,
      basic: { ...(redacted.ssl_config?.basic as object), key: ssl.key },
    };
  if (Object.keys(next).length)
    redacted.proxy_config = {
      ...redacted.proxy_config,
      basic: { ...(redacted.proxy_config?.basic as object), ...next },
    };
}

const mark = (name: string | undefined): string => (name ? `\${${name}}` : REDACTED_PLACEHOLDER);

/** Puts `${NAME}` where a value was taken out. */
function withNames(parsed: ParsedCurl, names: ReadonlyMap<Place, string>): ParsedCurl {
  const record = (kind: string, values: Record<string, unknown> | undefined) =>
    values &&
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => {
        const place = `${kind} ${key}`;
        const name = names.get(place);
        if (!name || typeof value !== "string") return [key, value];
        return [key, value.split(REDACTED_PLACEHOLDER).join(mark(name))];
      })
    );
  const auth = parsed.auth_config && { ...parsed.auth_config };
  if (auth) {
    const password = names.get("auth password");
    const user = names.get("auth user");
    const token = names.get("auth token");
    if (auth.password === REDACTED_PLACEHOLDER) auth.password = mark(password);
    if (auth.user === REDACTED_PLACEHOLDER) auth.user = mark(user);
    if (auth.bearer_token === REDACTED_PLACEHOLDER) auth.bearer_token = mark(token);
  }
  return {
    ...parsed,
    ...(parsed.headers && {
      headers: record("header", parsed.headers) as Record<string, string>,
    }),
    ...(parsed.cookies && { cookies: record("cookie", parsed.cookies) }),
    ...(parsed.query_params && { query_params: record("query", parsed.query_params) }),
    ...(parsed.form_data && { form_data: record("part", parsed.form_data) }),
    ...(auth && { auth_config: auth }),
  };
}

/** `${NAME}` of a file as the app's own mark for a value it doesn't have, wherever a name is written down. */
function opened(request: ParsedCurl, names: ReadonlySet<string>): ParsedCurl {
  const walk = (value: unknown): unknown => {
    if (typeof value === "string")
      return value.replace(/\$\{(\w+)\}/g, (whole, name: string) =>
        names.has(name) ? REDACTED_PLACEHOLDER : whole
      );
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
    return value;
  };
  const { test_design: design, ...rest } = request;
  const parsed = walk(rest) as ParsedCurl;
  return {
    ...parsed,
    url: `${parsed.base_url ?? ""}${parsed.endpoint ?? ""}`,
    ...(typeof parsed.data === "string" && { data_raw: parsed.data }),
    ...(design && {
      test_design: {
        ...design,
        ...(design.pathValues && { pathValues: walk(design.pathValues) as Record<string, string> }),
      },
    }),
  };
}

/** Short values on one line, so a row of a table is a line of a Git diff. */
export function tidyJson(value: unknown, indent = ""): string {
  const line = JSON.stringify(value);
  if (value === null || typeof value !== "object" || line.length + indent.length <= 100)
    return value !== null && typeof value === "object" && line.length > 2 ? spaced(value) : line;
  const inner = `${indent}  `;
  if (Array.isArray(value))
    return `[\n${value.map((v) => inner + tidyJson(v === undefined ? null : v, inner)).join(",\n")}\n${indent}]`;
  return `{\n${Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${inner}${JSON.stringify(k)}: ${tidyJson(v, inner)}`)
    .join(",\n")}\n${indent}}`;
}

function spaced(value: object): string {
  if (!Object.values(value).some((v) => v !== undefined)) return Array.isArray(value) ? "[]" : "{}";
  const one = (v: unknown): string =>
    v !== null && typeof v === "object" ? spaced(v) : (JSON.stringify(v) ?? "null");
  if (Array.isArray(value)) return `[${value.map(one).join(", ")}]`;
  return `{ ${Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${JSON.stringify(k)}: ${one(v)}`)
    .join(", ")} }`;
}

export function writeSuiteFile(
  items: readonly BatchItem[],
  suite: SuiteDesign,
  settings: object | null
): string {
  const { name, newer: _newer, ...rest } = safeSuite(suite);
  return `${tidyJson({
    curlcraft: FILE_VERSION,
    name,
    ...(settings && { settings }),
    suite: rest,
    requests: nameSecrets(items).map((item) => ({
      id: item.id,
      name: safeName(item),
      request: saved(item.parsed),
    })),
  })}\n`;
}

export type OpenedFile = { content: SuiteFileContent } | { problem: string };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether pasted or dropped text is a saved suite, before it is read in full. */
export const isSuiteFile = (text: string): boolean =>
  /^\s*\{/.test(text) && /"curlcraft"\s*:\s*\d/.test(text.slice(0, 400));

export function readSuiteFile(text: string): OpenedFile {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return {
      problem: `Line ${badLine(text)}: the file is damaged there, so nothing was opened.`,
    };
  }
  if (!isObj(file)) return { problem: "This is not a Curl Craft Assured suite." };
  // A request exported by today's "Export JSON" opens as a suite of one.
  if (typeof file.curlcraft !== "number") {
    if (typeof file.method === "string" && typeof file.base_url === "string")
      return {
        content: {
          items: [itemOf({ name: "", request: file }, 0)],
          suite: emptySuite(),
          settings: null,
          newer: false,
        },
      };
    return { problem: "This is not a Curl Craft Assured suite." };
  }
  const requests = file.requests;
  if (!Array.isArray(requests))
    return { problem: 'The file has no "requests" list, so nothing was opened.' };
  for (const [i, entry] of requests.entries()) {
    const request = isObj(entry) ? entry.request : null;
    if (
      !isObj(request) ||
      typeof request.method !== "string" ||
      typeof request.base_url !== "string"
    )
      return {
        problem: `Request ${i + 1}${isObj(entry) && entry.name ? ` ("${String(entry.name)}")` : ""} has no method or address, so nothing was opened.`,
      };
  }
  const base = emptySuite(typeof file.name === "string" ? file.name : "");
  const suite = readSuite(file.suite) ?? {};
  const newer = file.curlcraft > FILE_VERSION;
  const items = requests.map((entry, i) => itemOf(entry as Record<string, unknown>, i));
  const ids = new Set(items.map((item) => item.id));
  return {
    content: {
      items,
      suite: {
        ...base,
        ...suite,
        name: base.name,
        environments: suite.environments?.length ? suite.environments : base.environments,
        badValueStatus: suite.badValueStatus?.length ? suite.badValueStatus : base.badValueStatus,
        framework: { ...base.framework, ...suite.framework },
        flows: (suite.flows ?? []).filter((f) => f.steps.every((s) => ids.has(s.item))),
        ...(newer && { newer }),
      },
      settings: isObj(file.settings) ? file.settings : null,
      newer,
    },
  };
}

function itemOf(entry: Record<string, unknown>, index: number): BatchItem {
  const request = readRequest(entry.request as Record<string, unknown>);
  const design = request.test_design ?? {};
  const names = new Set([
    ...Object.values(design.secretNames ?? {}),
    ...Object.values(design.sources ?? {}).flatMap((s) => (s.kind === "secret" ? [s.name] : [])),
  ]);
  const parsed = opened(request, names);
  return {
    id: typeof entry.id === "string" && entry.id ? entry.id : newId("r"),
    name: typeof entry.name === "string" && entry.name ? entry.name : `Request ${index + 1}`,
    originalCurl: "",
    parsed,
    baseline: parsed,
  };
}

/** The line where a text stops being JSON. */
function badLine(text: string): number {
  let i = 0;
  const token =
    /\s*(?:"(?:[^"\\\n\r\t]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/y;
  const take = (sign: string): boolean => {
    while (/\s/.test(text[i] ?? "")) i++;
    if (text[i] !== sign) return false;
    i++;
    return true;
  };
  const plain = (): boolean => {
    token.lastIndex = i;
    if (!token.test(text)) return false;
    i = token.lastIndex;
    return true;
  };
  const list = (end: string, entry: () => boolean): boolean => {
    if (take(end)) return true;
    do if (!entry()) return false;
    while (take(","));
    return take(end);
  };
  const value = (): boolean =>
    take("{")
      ? list("}", () => plain() && take(":") && value())
      : take("[")
        ? list("]", value)
        : plain();
  value();
  while (/\s/.test(text[i] ?? "")) i++;
  return text.slice(0, i).split("\n").length;
}
