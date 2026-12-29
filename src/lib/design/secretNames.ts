/**
 * Which environment variable holds which secret. The names are decided while the values are known, because two
 * tokens that differ become API_TOKEN and API_TOKEN_2, and a saved suite has no values left to tell them apart.
 */
import type { ParsedCurl } from "@/types/curl";
import type { Place } from "@/types/design";
import { buildRequestModel, type SecretPart } from "@/lib/codegen/model";
import { REDACTED_PLACEHOLDER, isRedactedValue } from "@/lib/utils/redaction";
import { listPlaces } from "./places";
import { countVisibleRedactionsShared } from "@/lib/utils/redactionCount";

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
    const secret = [
      ...Object.keys({ ...known, ...names }),
      ...Object.keys(sources).filter((place) => sources[place]!.kind === "secret"),
    ];
    const raw = secret.some((place) => place.startsWith("/"))
      ? listPlaces(item.parsed).flatMap((p) =>
          secret.includes(p.place) && p.kind === "body" && !/^["[{]/.test(p.json) ? [p.place] : []
        )
      : [];
    const secretRaw = [...new Set([...(item.parsed.test_design?.secretRaw ?? []), ...raw])];
    if (!fresh.length && secretRaw.length === (item.parsed.test_design?.secretRaw?.length ?? 0))
      return item;
    return {
      ...item,
      parsed: {
        ...item.parsed,
        test_design: {
          ...item.parsed.test_design,
          ...((fresh.length || Object.keys(known).length) && {
            secretNames: { ...known, ...Object.fromEntries(fresh) },
          }),
          ...(secretRaw.length && { secretRaw }),
        },
      },
    };
  });
}

/**
 * How many values were taken out and have to be typed again before code can be made: the ones whose variable isn't
 * written down, since two of them could be different tokens that would end up in one variable.
 */
export function toRetype(parsed: ParsedCurl): number {
  const redacted = countVisibleRedactionsShared(parsed);
  if (!redacted) return 0;
  const names = parsed.test_design?.secretNames ?? {};
  const sources = parsed.test_design?.sources ?? {};
  let unnamed = 0;
  const model = buildRequestModel(parsed, {
    secrets: "env",
    certificates: true,
    onSecret: (place, _env, value) => {
      if (!isRedactedValue(value)) return;
      if (!names[place] && !sources[place]) unnamed++;
    },
  });
  // A value hidden for what it holds, not for its name, is still plain text in the model.
  const { body } = model;
  const sent = {
    ...model,
    // A body with variables in it is written from its pieces; its text and value are the request's own.
    body: body.kind === "text" && body.pieces ? body.pieces : body,
    // The same goes for the parts of the address that come from a variable.
    pathValues: Object.entries(model.pathValues).filter(([name]) => !model.pathVals[name]),
  };
  const literal = JSON.stringify(sent, (key, value: unknown) =>
    key === "value" && value === REDACTED_PLACEHOLDER ? "" : value
  );
  return Math.min(redacted, unnamed + literal.split(REDACTED_PLACEHOLDER).length - 1);
}
