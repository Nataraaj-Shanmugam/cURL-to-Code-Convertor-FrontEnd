import type { ParsedCurl } from "@/types/curl";
import type { SuiteDesign } from "@/types/design";
import { hostSettings } from "@/lib/codegen/hosts";
import { isSecretName, redactText } from "@/lib/utils/redaction";
import { listPlaces } from "./places";
import { plainText } from "./sources";

/** apiKey and API_KEY are one name. */
const bare = (name: string) => name.replace(/[^a-z0-9]/gi, "").toUpperCase();

/**
 * The suite's own data without secrets, for anything that leaves the page's memory. The environments table is for
 * settings; a token typed there under a secret's name is left out, and so is a setting that became a secret since. One
 * hidden in a longer text is masked. A host keeps its values whatever it is called: AUTH_BASE_URL is an address.
 */
export function safeSuite(
  suite: SuiteDesign,
  items: ReadonlyArray<{ parsed: ParsedCurl }>
): SuiteDesign {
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
  const secretNames = new Set([...secrets].map(bare));
  // The user can have made one of these values a secret since, under another name.
  const hidden = new Set(
    suite.collections || suite.environments.some((e) => Object.keys(e.values).length)
      ? items.flatMap((i) =>
          listPlaces(i.parsed).flatMap((p) => {
            const text = p.secret ? plainText(p.json) : "";
            return text.length > 3 && !text.includes("{{") ? [text] : [];
          })
        )
      : []
  );
  let changed = false;
  const environments = suite.environments.map((environment) => {
    const values = Object.fromEntries(
      Object.entries(environment.values).flatMap(([name, value]) => {
        const address = hosts.has(name) || /^https?:\/\//i.test(value);
        if (secrets.has(name) || hidden.has(value) || (isSecretName(name) && !address)) {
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
                const kept =
                  !secretNames.has(bare(name)) && !hidden.has(value) && redactText(value) === value;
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
