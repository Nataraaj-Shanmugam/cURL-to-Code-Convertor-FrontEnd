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
import { openPlaces, plainText, secretTexts } from "@/lib/design/sources";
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

/** auth/v1 or X-Api-Key: a piece of an address, the name of a header. No key looks like that. */
const PLAIN_PIECE =
  /^(\/?[a-z]+([-_.][a-z]+)*\d{0,2}(\/[a-z]+([-_.][a-z]+)*\d{0,2})+\/?|\/[a-z]+([-_.][a-z]+)*\d{0,2}\/?|[A-Z][a-z]*(-[A-Z][A-Za-z]*)+)$/;

/** acme-corp, PROD-1001, qa.user@example.com, 42. */
const ORDINARY =
  /^(([a-z]+|[A-Z][a-z]*|[A-Z]+)([-_.@ ]([a-z]+|[A-Z][a-z]*|[A-Z]+))*[-_.]?\d{0,6}|\d{1,6})$/;

/** Server=db;User=me;Password=... */
const NAMES_A_SECRET = /(password|passwd|pwd|secret|api_?key|token)["']?\s*[=:]/i;

/** {{cookie}} holds a session, though its name says no more than what it is. */
const soundsSecret = (name: string) => isSecretName(name) || /cookie|(^|_)pw$/i.test(name);

/**
 * The variables of an environment that requests of the collection send as a secret, whatever they are called: each gets
 * a mark as its value, and a mark that ends up in such a place tells. A value alone can stand in other places too.
 */
function sentAsSecret(
  variables: Record<string, string>,
  env: PostmanEnvironment,
  collection: PostmanCollection
): Set<string> {
  // What is switched off is in the file too.
  const whole = JSON.parse(
    JSON.stringify(collection, (key, value: unknown) => (key === "disabled" ? undefined : value))
  ) as PostmanCollection;
  const text = JSON.stringify(whole);
  const marks = Object.entries(variables).flatMap(([name, value], i): Array<[string, string]> => {
    // These have to stay for the address to be one, or say nothing.
    if (/^(https?|true|false|)$/i.test(value)) return [];
    if (/^\d{2,5}$/.test(value) && text.includes(`:{{${name}}}`)) return [];
    const number = /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value);
    return [[name, number ? String(8806660001 + i) : `curlcraftvalue${i}x`]];
  });
  const marked = new Map(marks);
  const requests = parsePostmanCollection(whole, {
    ...env,
    variable: undefined,
    values: Object.entries(variables).map(([key, value]) => ({
      key,
      value: marked.get(key) ?? value,
    })),
  });
  const stands = marks.map(([name, mark]) => ({ name, at: [mark, `{{${name}}}`] }));
  // A value that a script fills in stays {{name}} in the command.
  const inside = (text: string) =>
    stands.flatMap(({ name, at }) => (at.some((one) => text.includes(one)) ? [name] : []));
  // The sign-in's own fields, also the ones that no request carries as they are: a client secret, a signing key.
  const secret = new Set(signInValues(collection).flatMap(inside));
  const sent = new Set<string>();
  const open = new Set<string>();
  for (const { curlCommand } of requests) {
    const read = parseCurlCommand(curlCommand);
    if (!read.ok) {
      for (const name of inside(curlCommand)) secret.add(name);
      continue;
    }
    const { parsed } = read;
    for (const name of secretTexts(parsed).flatMap(inside)) sent.add(name);
    const seen = [
      `${parsed.base_url ?? ""}${parsed.endpoint ?? ""}`,
      // Not https://x/?token=...: an address in a header can hold a secret.
      ...openPlaces(parsed).map((p) => plainText(p.json).replace(/[?&#].*/s, "")),
    ];
    for (const name of seen.flatMap(inside)) open.add(name);
  }
  // A product's code, a user in X-Auth-User: an ordinary word is no secret when it also stands where everyone sees it.
  for (const name of sent)
    if (!open.has(name) || !ORDINARY.test(variables[name] ?? "")) secret.add(name);
  // What a secret is made of: hdr = "ApiKey {{id}}:{{key}}".
  for (const name of secret)
    for (const [, inner] of (variables[name] ?? "").matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g))
      if (inner && inner in variables) secret.add(inner);
  // The same key once more, under another name.
  const keys = new Set([...secret].map((name) => variables[name]!).filter((v) => v.length > 7));
  for (const [name] of marks) if (keys.has(variables[name]!)) secret.add(name);
  return secret;
}

/** accessTokenUrl, signatureMethod, tokenName: about a secret, and none. */
const SIGN_IN_DETAIL = /(url|uri|method|name|type|prefix|to|placement|algorithm|encoded)$/i;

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
      ((isSecretName(String(name)) && !SIGN_IN_DETAIL.test(String(name))) ||
        (type === "apikey" && name === "value"))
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
  const typed = new Set((env.values ?? []).flatMap((v) => (v?.type === "secret" ? [v.key] : [])));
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
      open.filter(
        ([name, value]) =>
          !value ||
          !soundsSecret(name) ||
          PLAIN_ADDRESS.test(value) ||
          (/(path|url|uri|endpoint|header|name|param)$/i.test(name) && PLAIN_PIECE.test(value))
      )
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
