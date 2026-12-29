/** One place that turns any file the import dialog reads into requests, with what the file knows about each. */
import type {
  ImportedRequest,
  ImportFormat,
  OpenApiSpec,
  PostmanCollection,
  PostmanEnvironment,
  ImportedEnvironment,
} from "@/types/import";
import { readSpec } from "@/lib/design/spec";
import { settingName } from "@/lib/design/importDesign";
import { secretTexts } from "@/lib/design/sources";
import { parseCurlCommand } from "@/lib/utils/parseCurlBatch";
import { isSecretName, redactText } from "@/lib/utils/redaction";
import type { ImportSource } from "./importUtils";
import { parseHar, type Har, type HarRequest } from "./harParser";
import { parseOpenApiSpec } from "./openApiParser";
import {
  collectionId,
  environmentVariables,
  parsePostmanCollection,
  variablesFromList,
} from "./postmanParser";

export interface ImportOutcome {
  requests: ImportedRequest[];
  /** Postman: checks turned into checks, and checks kept as comments, of all requests. */
  checks: { converted: number; kept: number };
  /** Browser recordings only. */
  har?: {
    /** Requests to an API; the rest are the page's own files. */
    api: ReadonlySet<string>;
    /** The first request of each group of repeats. */
    first: ReadonlySet<string>;
    skipped: Array<{ what: string; count: number }>;
    signInMissing: boolean;
  };
}

const none = { converted: 0, kept: 0 };

export function convertImport(
  format: ImportFormat,
  data: ImportSource,
  environment: PostmanEnvironment | null
): ImportOutcome {
  if (format === "postman") {
    const requests = parsePostmanCollection(data as PostmanCollection, environment);
    return {
      requests,
      checks: requests.reduce(
        (n, { checks }) =>
          checks ? { converted: n.converted + checks.converted, kept: n.kept + checks.kept } : n,
        none
      ),
    };
  }
  if (format === "openapi") {
    const spec = data as OpenApiSpec;
    const operations = readSpec(spec);
    const requests = parseOpenApiSpec(spec).map((request, i) => {
      const rules = operations[i]?.rules;
      return rules ? { ...request, design: { spec: rules } } : request;
    });
    return { requests, checks: none };
  }
  if (format === "har") {
    const { requests, skipped, signInMissing } = parseHar(data as Har);
    const seen = new Set<string>();
    const first = requests.filter((r: HarRequest) => {
      if (seen.has(r.group)) return false;
      seen.add(r.group);
      return true;
    });
    return {
      requests,
      checks: none,
      har: {
        api: new Set(requests.filter((r) => r.api).map((r) => r.id)),
        first: new Set(first.map((r) => r.id)),
        skipped,
        signInMissing,
      },
    };
  }
  return { requests: [], checks: none };
}

/** https://host/auth/v1, and nothing in it that could be a key. */
const PLAIN_ADDRESS = /^https?:\/\/[\w-]+(\.[\w-]+)*(:\d+)?(\/[a-z]+([-_.][a-z]+)*\d{0,2})*\/?$/;

/** Server=db;User=me;Password=... */
const NAMES_A_SECRET = /(password|passwd|pwd|secret|api_?key|token)["']?\s*[=:]/i;

/** {{cookie}} holds a session, though its name says no more than what it is. */
const soundsSecret = (name: string) => isSecretName(name) || /cookie/i.test(name);

/**
 * The variables of an environment that requests of the collection send as a secret, whatever they are called: each gets
 * a mark as its value, and a mark that ends up in such a place tells. A value alone can stand in other places too.
 */
function sentAsSecret(
  variables: Record<string, string>,
  env: PostmanEnvironment,
  collection: PostmanCollection
): Set<string> {
  const text = JSON.stringify(collection);
  const marks = Object.entries(variables).flatMap(([name, value], i): Array<[string, string]> => {
    // These have to stay for the address to be one, or say nothing.
    if (/^(https?|true|false|)$/i.test(value)) return [];
    if (/^\d{2,5}$/.test(value) && text.includes(`:{{${name}}}`)) return [];
    const number = /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value);
    return [[name, number ? String(8806660001 + i) : `curlcraftvalue${i}x`]];
  });
  const marked = new Map(marks);
  const requests = parsePostmanCollection(collection, {
    ...env,
    variable: undefined,
    values: Object.entries(variables).map(([key, value]) => ({
      key,
      value: marked.get(key) ?? value,
    })),
  });
  // The sign-in's own fields, also the ones that no request carries as they are: a client secret, a signing key.
  const secret = new Set(
    signInValues(collection).flatMap((text) =>
      marks.flatMap(([name]) => (text.includes(`{{${name}}}`) ? [name] : []))
    )
  );
  const open = new Set<string>();
  for (const { curlCommand } of requests) {
    const read = parseCurlCommand(curlCommand);
    const texts = read.ok ? secretTexts(read.parsed) : [curlCommand];
    const rest = texts.reduce((text, one) => text.split(one).join(""), curlCommand);
    for (const [name, mark] of marks) {
      if (texts.some((one) => one.includes(mark))) secret.add(name);
      if (rest.includes(mark)) open.add(name);
    }
  }
  // "IN" as a code and in an address: a short text is no secret when it also stands where everyone sees it.
  for (const name of open) if (variables[name]!.length < 6) secret.delete(name);
  // The same key once more, under another name.
  const keys = new Set([...secret].map((name) => variables[name]!).filter((v) => v.length > 7));
  for (const [name] of marks) if (keys.has(variables[name]!)) secret.add(name);
  return secret;
}

/** What the sign-ins of a collection, its folders and requests hold as a secret. */
function signInValues(node: unknown): string[] {
  if (typeof node !== "object" || node === null) return [];
  if (Array.isArray(node)) return node.flatMap(signInValues);
  return Object.entries(node).flatMap(([key, value]) => {
    if (key !== "auth" || typeof value !== "object" || value === null) return signInValues(value);
    const type = String((value as { type?: unknown }).type ?? "");
    const fields = (value as Record<string, unknown>)[type];
    const pairs = Array.isArray(fields)
      ? (fields as Array<{ key?: unknown; value?: unknown }>).map((f) => [f?.key, f?.value])
      : Object.entries(fields ?? {});
    return pairs.flatMap(([name, text]) =>
      typeof text === "string" &&
      (isSecretName(String(name)) || (type === "apikey" && name === "value"))
        ? [text]
        : []
    );
  });
}

/** A Postman environment as a column of the suite's environments table. Secrets are named there, never kept. */
export function environmentColumn(
  env: PostmanEnvironment | null,
  collection?: PostmanCollection
): ImportedEnvironment | null {
  if (!env) return null;
  const typed = new Set((env.values ?? []).flatMap((v) => (v.type === "secret" ? [v.key] : [])));
  const variables = Object.fromEntries(
    Object.entries(environmentVariables(env)).filter(([name]) => !typed.has(name))
  );
  if (!Object.keys(variables).length) return null;
  const sent = collection ? sentAsSecret(variables, env, collection) : new Set<string>();
  const open = Object.entries(variables).flatMap(([name, value]): Array<[string, string]> => {
    // A longer text can hold one too: http://bob:password@host.
    const plain = value.replace(/^(\w+:\/\/)[^/?#\s]*@/, "$1");
    return sent.has(name) || redactText(plain) !== plain || NAMES_A_SECRET.test(plain)
      ? []
      : [[name, plain]];
  });
  return {
    name: envSlug(env.name ?? ""),
    values: Object.fromEntries(
      open
        .filter(([name, value]) => value !== "" && !soundsSecret(name) && value === variables[name])
        .map(([name, value]) => [settingName(name), value])
    ),
    collection: collectionId(collection),
    given: Object.fromEntries(
      open.filter(([name, value]) => !value || !soundsSecret(name) || PLAIN_ADDRESS.test(value))
    ),
    names: Object.keys(variables),
    variables: { ...variablesFromList(collection?.variable), ...variables },
  };
}

export const envSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "default";
