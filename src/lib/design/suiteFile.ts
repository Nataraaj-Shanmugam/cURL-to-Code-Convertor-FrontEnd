/**
 * A suite as one file: requests, cases, checks, flows, environments and the Generate settings. A secret is saved
 * as the name of its variable, ${API_TOKEN}, and never as a value.
 */
import type { ParsedCurl } from "@/types/curl";
import type { Place, SuiteDesign } from "@/types/design";
import type { BatchItem } from "@/types/batch";
import { REDACTED_PLACEHOLDER, redactParsedCurl, redactText } from "@/lib/utils/redaction";
import { emptySuite } from "./defaults";
import { newId } from "./importDesign";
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
  const out = withNames(redactParsedCurl(parsed), hidden) as unknown as Record<string, unknown>;
  for (const key of DERIVED) delete out[key];
  return out;
}

const mark = (name: string | undefined): string => (name ? `\${${name}}` : REDACTED_PLACEHOLDER);

/** Puts `${NAME}` where a value was taken out, and hides the values the user chose to keep in a variable. */
function withNames(parsed: ParsedCurl, names: ReadonlyMap<Place, string>): ParsedCurl {
  const record = (
    kind: string,
    values: Record<string, unknown> | undefined,
    chosen: ReadonlySet<Place>
  ) =>
    values &&
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => {
        const place = `${kind} ${key}`;
        const name = names.get(place);
        if (!name || typeof value !== "string") return [key, value];
        if (value.includes(REDACTED_PLACEHOLDER))
          return [key, value.split(REDACTED_PLACEHOLDER).join(mark(name))];
        return [key, chosen.has(place) ? mark(name) : value];
      })
    );
  const chosen = new Set(
    Object.entries(parsed.test_design?.sources ?? {})
      .filter(([, s]) => s.kind === "secret")
      .map(([place]) => place)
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
      headers: record("header", parsed.headers, chosen) as Record<string, string>,
    }),
    ...(parsed.cookies && { cookies: record("cookie", parsed.cookies, chosen) }),
    ...(parsed.query_params && { query_params: record("query", parsed.query_params, chosen) }),
    ...(parsed.form_data && { form_data: record("part", parsed.form_data, chosen) }),
    ...(auth && { auth_config: auth }),
  };
}

/** `${NAME}` of a file as the app's own mark for a value it doesn't have, wherever a name is written down. */
function opened(request: Record<string, unknown>, names: ReadonlySet<string>): ParsedCurl {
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
  const { test_design, ...rest } = request;
  const parsed = walk(rest) as ParsedCurl;
  return {
    ...parsed,
    url: `${parsed.base_url ?? ""}${parsed.endpoint ?? ""}`,
    ...(typeof parsed.data === "string" && { data_raw: parsed.data }),
    ...(test_design ? { test_design: test_design as ParsedCurl["test_design"] } : {}),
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
  const { name, ...rest } = suite;
  return `${tidyJson({
    curlcraft: FILE_VERSION,
    name,
    ...(settings && { settings }),
    suite: rest,
    requests: nameSecrets(items).map((item) => ({
      id: item.id,
      name: redactText(item.name),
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
  } catch (error) {
    return {
      problem: `Line ${lineOf(text, error)}: the file is damaged there, so nothing was opened.`,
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
  const suite = isObj(file.suite) ? (file.suite as Partial<SuiteDesign>) : {};
  const items = requests.map((entry, i) => itemOf(entry as Record<string, unknown>, i));
  const ids = new Set(items.map((item) => item.id));
  return {
    content: {
      items,
      suite: {
        ...base,
        ...suite,
        name: base.name,
        framework: { ...base.framework, ...suite.framework },
        flows: (suite.flows ?? []).filter((f) => f.steps.every((s) => ids.has(s.item))),
      },
      settings: isObj(file.settings) ? file.settings : null,
      newer: file.curlcraft > FILE_VERSION,
    },
  };
}

function itemOf(entry: Record<string, unknown>, index: number): BatchItem {
  const request = entry.request as Record<string, unknown>;
  const design = (request.test_design ?? {}) as NonNullable<ParsedCurl["test_design"]>;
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

function lineOf(text: string, error: unknown): number {
  const message = error instanceof Error ? error.message : "";
  const line = /line (\d+)/.exec(message)?.[1];
  if (line) return Number(line);
  const at = /position (\d+)/.exec(message)?.[1];
  const end = at === undefined ? text.length : Number(at);
  return text.slice(0, end).split("\n").length;
}

// ── personal data ────────────────────────────────────────────────────────────

export interface PersonalValue {
  item: string;
  place: Place;
  value: string;
  kind: "email" | "phone" | "card" | "long number";
  madeUp: string;
}

const KINDS: Array<[PersonalValue["kind"], RegExp, (value: string) => string]> = [
  [
    "email",
    /^[^@\s]+@(?!example\.(com|org|net)$)[^@\s]+\.[^@\s]+$/i,
    () => "test.user@example.com",
  ],
  [
    "phone",
    /^\+?\d[\d ().-]{8,16}\d$/,
    (v) => v.replace(/\d/g, (_, i: number) => (i < 3 ? v[i]! : "0")),
  ],
  [
    "long number",
    /^\d{9,}$/,
    (v) => "1234567890".repeat(Math.ceil(v.length / 10)).slice(0, v.length),
  ],
];

/** Card numbers pass this sum; an order number seldom does. */
function luhn(digits: string): boolean {
  let sum = 0;
  [...digits].reverse().forEach((d, i) => {
    const n = Number(d) * (i % 2 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  });
  return sum % 10 === 0;
}

export function personalKind(value: string): Pick<PersonalValue, "kind" | "madeUp"> | null {
  const digits = value.replace(/[ -]/g, "");
  if (/^\d{13,19}$/.test(digits) && luhn(digits) && !/^(\d)\1+$/.test(digits))
    return { kind: "card", madeUp: "4111111111111111" };
  if (/^(.)\1*$|^1234567890/.test(digits)) return null;
  for (const [kind, shape, make] of KINDS) {
    if (!shape.test(value) || /^\d{4}-\d{2}-\d{2}/.test(value)) continue;
    // A plain number is a phone only with a plus or some spacing.
    if (kind === "phone" && /^\d+$/.test(value)) continue;
    const madeUp = make(value);
    return madeUp === value ? null : { kind, madeUp };
  }
  return null;
}
