/**
 * Which environment variable holds which secret. The names are decided while the values are known, because two
 * tokens that differ become API_TOKEN and API_TOKEN_2, and a saved suite has no values left to tell them apart.
 */
import type { ParsedCurl } from "@/types/curl";
import type { Place } from "@/types/design";
import { buildRequestModel, type SecretPart } from "@/lib/codegen/model";
import { REDACTED_PLACEHOLDER } from "@/lib/utils/redaction";
import { listPlaces } from "./places";

/** The requests of a suite with the variable of every secret written down. Requests without a secret stay as they are. */
export function nameSecrets<T extends { parsed: ParsedCurl }>(items: readonly T[]): T[] {
  const registry: SecretPart[] = [];
  return items.map((item) => {
    const names: Record<Place, string> = {};
    buildRequestModel(item.parsed, {
      secrets: "env",
      registry,
      certificates: true,
      onSecret: (place, env) => (names[place] = env),
    });
    const known = item.parsed.test_design?.secretNames ?? {};
    const sources = item.parsed.test_design?.sources ?? {};
    const fresh = Object.entries(names).filter(
      ([place, env]) => known[place] !== env && sources[place]?.kind !== "secret"
    );
    if (!fresh.length) return item;
    return {
      ...item,
      parsed: {
        ...item.parsed,
        test_design: {
          ...item.parsed.test_design,
          secretNames: { ...known, ...Object.fromEntries(fresh) },
        },
      },
    };
  });
}

/** Values that were taken out and have no variable name either: these have to be typed again. */
export function unnamedSecrets(parsed: ParsedCurl): Place[] {
  const names = parsed.test_design?.secretNames ?? {};
  const sources = parsed.test_design?.sources ?? {};
  return listPlaces(parsed)
    .filter(
      (p) => p.type !== "object" && p.type !== "list" && p.json.includes(REDACTED_PLACEHOLDER)
    )
    .map((p) => p.place)
    .filter((place) => !names[place] && !sources[place]);
}
