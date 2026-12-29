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
const PLAIN_ADDRESS =
  /^(https?:\/\/)?[\w-]+(\.[\w-]+)*(:\d+)?(\/[a-z]+([-_.][a-z]+)*\d{0,2})*\/?$/;

/** The variables that may stay with the suite: no secret, by its name or by what it holds. */
const toKeep = (variables: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(variables).flatMap(([name, value]) => {
      const plain = value.replace(/^(\w+:\/\/)[^/?#\s]*@/, "$1");
      const secret =
        isSecretName(name) && plain && !(/[.:/]/.test(plain) && PLAIN_ADDRESS.test(plain));
      return secret || redactText(plain) !== plain ? [] : [[name, plain]];
    })
  );

/** A Postman environment as a column of the suite's environments table. Secrets are named there, never kept. */
export function environmentColumn(
  env: PostmanEnvironment | null,
  collection?: PostmanCollection
): ImportedEnvironment | null {
  if (!env) return null;
  const secret = new Set((env.values ?? []).flatMap((v) => (v.type === "secret" ? [v.key] : [])));
  const values = Object.fromEntries(
    Object.entries(environmentVariables(env))
      // A longer text can hold one too: http://bob:password@host.
      .filter(
        ([name, value]) =>
          value !== "" && !isSecretName(name) && !secret.has(name) && redactText(value) === value
      )
      .map(([name, value]) => [settingName(name), value])
  );
  const variables = Object.fromEntries(
    Object.entries(environmentVariables(env)).filter(([name]) => !secret.has(name))
  );
  if (!Object.keys(variables).length) return null;
  return {
    name: envSlug(env.name ?? ""),
    values,
    collection: collectionId(collection),
    given: toKeep(variables),
    variables: { ...variablesFromList(collection?.variable), ...variables },
  };
}

export const envSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "default";
