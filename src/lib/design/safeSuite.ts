import type { ParsedCurl } from "@/types/curl";
import type { SuiteDesign } from "@/types/design";
import { hostSettings } from "@/lib/codegen/hosts";
import {
  REDACTED_PLACEHOLDER,
  collectSecretValues,
  isSecretName,
  redactText,
} from "@/lib/utils/redaction";
import { chosenSecretValues, maskValues } from "./setValue";
import { openIn, secretIn } from "./sources";

/** apiKey and API_KEY are one name. */
const bare = (name: string) => name.replace(/[^a-z0-9]/gi, "").toUpperCase();

const perRequest = new WeakMap<ParsedCurl, { all: string[]; chosen: string[] }>();
const secretsOf = (parsed: ParsedCurl) => {
  let known = perRequest.get(parsed);
  if (!known)
    perRequest.set(
      parsed,
      (known = { all: collectSecretValues(parsed), chosen: chosenSecretValues(parsed) })
    );
  return known;
};

/** "staging", "Password", "1" or "true" stands in many a name, and says nothing about the secret there. */
const saysNothing = (value: string) =>
  value.length < 4 || /^([a-z]+|[A-Z]+|[A-Z][a-z]+)$/.test(value.slice(0, 13));

/** Takes the requests' own secrets out of a text of the suite, wherever they stand in it. */
function hider(suite: SuiteDesign, items: ReadonlyArray<{ parsed: ParsedCurl }>) {
  const known = items.map(({ parsed }) => secretsOf(parsed));
  const chosen = new Set(known.flatMap((k) => k.chosen));
  // What another request shows openly is no secret of a name.
  const open = openIn(items);
  const all = [...new Set([...chosen, ...known.flatMap((k) => k.all)])].filter(
    (v) => !saysNothing(v) && (chosen.has(v) || !open(v))
  );
  // Most suites repeat none of them, and one look at the whole text tells.
  const text = JSON.stringify(suite);
  const values = all.filter((v) =>
    /^\w+$/.test(v) ? text.includes(v) : maskValues(text, [v]) !== text
  );
  return (words: string) => (values.length ? maskValues(words, values) : words);
}

/** What the user typed as words (names, tags, the form of their framework) without secrets. */
function safeWords(suite: SuiteDesign, safe: (text: string) => string): SuiteDesign {
  /** The value a step waits for is JSON, and stays JSON. */
  const safeJson = (json: string) => {
    const text = safe(json);
    return text === json || json.startsWith('"') ? text : JSON.stringify(REDACTED_PLACEHOLDER);
  };
  const deep = (value: unknown): unknown =>
    typeof value === "string"
      ? safe(value)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [safe(k), deep(v)]))
        : value;
  const words = {
    name: safe(suite.name),
    flows: suite.flows.map((flow) => ({
      ...flow,
      name: safe(flow.name),
      ...(flow.tags && { tags: flow.tags.map(safe) }),
      steps: flow.steps.map((s) =>
        s.wait ? { ...s, wait: { ...s.wait, value: safeJson(s.wait.value) } } : s
      ),
    })),
    environments: suite.environments.map((e) => ({
      name: safe(e.name),
      values: Object.fromEntries(Object.entries(e.values).map(([name, v]) => [safe(name), v])),
    })),
    hosts: deep(suite.hosts) as SuiteDesign["hosts"],
    framework: deep(suite.framework) as SuiteDesign["framework"],
    ...(suite.collections && {
      collections: Object.fromEntries(
        Object.entries(suite.collections).map(([id, imported]) => [
          id,
          Object.fromEntries(
            Object.entries(imported).map(([name, held]) => [
              safe(name),
              Object.fromEntries(Object.entries(held).map(([k, v]) => [safe(k), v])),
            ])
          ),
        ])
      ),
    }),
  };
  const same = Object.entries(words).every(
    ([key, value]) => JSON.stringify(value) === JSON.stringify(suite[key as keyof SuiteDesign])
  );
  return same ? suite : { ...suite, ...words };
}

/**
 * The suite's own data without secrets, for anything that leaves the page's memory. The environments table is for
 * settings; a token typed there under a secret's name is left out, and so is a setting that became a secret since. One
 * hidden in a longer text is masked. A host keeps its values whatever it is called: AUTH_BASE_URL is an address.
 */
export function safeSuite(
  given: SuiteDesign,
  items: ReadonlyArray<{ parsed: ParsedCurl }>
): SuiteDesign {
  const safe = hider(given, items);
  const suite = safeWords(given, safe);
  const hosts = new Set(
    hostSettings(
      items.map((i) => i.parsed.base_url || ""),
      suite.hosts
    ).values()
  );
  const secrets = new Set(
    items.flatMap((i) =>
      Object.values(i.parsed.test_design?.sources ?? {}).flatMap((s) =>
        s.kind === "secret" ? [s.name] : []
      )
    )
  );
  // The user can have made one of these values a secret since, under another name. It is one in every environment.
  const hides = secretIn(items);
  const secretNames = new Set([...secrets].map(bare));
  for (const values of [
    ...suite.environments.map((e) => e.values),
    ...Object.values(suite.collections ?? {}).flatMap((imported) => Object.values(imported)),
  ])
    for (const [name, value] of Object.entries(values))
      if (hides(value)) secretNames.add(bare(name));
  let changed = false;
  const environments = suite.environments.map((environment) => {
    const values = Object.fromEntries(
      Object.entries(environment.values).flatMap(([name, value]) => {
        const address = hosts.has(name) || /^https?:\/\//i.test(value);
        if (!hosts.has(name) && (secretNames.has(bare(name)) || (isSecretName(name) && !address))) {
          changed = true;
          return [];
        }
        const text = safe(redactText(value));
        if (text !== value) changed = true;
        return [[name, text]];
      })
    );
    return { ...environment, values };
  });
  const collections =
    suite.collections &&
    Object.fromEntries(
      Object.entries(suite.collections).map(([id, imported]) => [
        id,
        Object.fromEntries(
          Object.entries(imported).map(([environment, values]) => [
            environment,
            Object.fromEntries(
              Object.entries(values).filter(([name, value]) => {
                const kept = !secretNames.has(bare(name)) && safe(redactText(value)) === value;
                if (!kept) changed = true;
                return kept;
              })
            ),
          ])
        ),
      ])
    );
  return changed ? { ...suite, environments, ...(collections && { collections }) } : suite;
}
