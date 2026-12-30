import type { ParsedCurl } from "@/types/curl";
import type { SuiteDesign } from "@/types/design";
import { hostSettings } from "@/lib/codegen/hosts";
import { collectSecretValues, isSecretName, redactText } from "@/lib/utils/redaction";
import { chosenSecretValues, maskValues } from "./setValue";
import { secretIn } from "./sources";

/** apiKey and API_KEY are one name. */
const bare = (name: string) => name.replace(/[^a-z0-9]/gi, "").toUpperCase();

/** What the user typed as words (names, tags, the form of their framework) without the requests' own secrets. */
function safeWords(suite: SuiteDesign, items: ReadonlyArray<{ parsed: ParsedCurl }>): SuiteDesign {
  const values = [
    ...new Set(
      items.flatMap(({ parsed }) => [...collectSecretValues(parsed), ...chosenSecretValues(parsed)])
    ),
  ];
  if (!values.length) return suite;
  const safe = (text: string) => maskValues(text, values);
  const words = {
    name: safe(suite.name),
    flows: suite.flows.map((flow) => ({
      ...flow,
      name: safe(flow.name),
      ...(flow.tags && { tags: flow.tags.map(safe) }),
      steps: flow.steps.map((s) =>
        s.wait ? { ...s, wait: { ...s.wait, value: safe(s.wait.value) } } : s
      ),
    })),
    environments: suite.environments.map((e) => ({ ...e, name: safe(e.name) })),
    framework: Object.fromEntries(
      Object.entries(suite.framework).map(([key, v]) => [key, typeof v === "string" ? safe(v) : v])
    ) as unknown as SuiteDesign["framework"],
    ...(suite.collections && {
      collections: Object.fromEntries(
        Object.entries(suite.collections).map(([id, imported]) => [
          id,
          Object.fromEntries(Object.entries(imported).map(([name, held]) => [safe(name), held])),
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
  const suite = safeWords(given, items);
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
        const text = redactText(value);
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
                const kept = !secretNames.has(bare(name)) && redactText(value) === value;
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
