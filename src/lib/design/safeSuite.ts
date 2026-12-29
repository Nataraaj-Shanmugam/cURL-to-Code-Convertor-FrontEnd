import type { SuiteDesign } from "@/types/design";
import { isSecretName, redactText } from "@/lib/utils/redaction";

/**
 * The suite's own data without secrets, for anything that leaves the page's memory. The environments table is for
 * settings; a token typed there under a secret's name is left out, and one hidden in a longer text is masked.
 */
export function safeSuite(suite: SuiteDesign): SuiteDesign {
  let changed = false;
  const environments = suite.environments.map((environment) => {
    const values = Object.fromEntries(
      Object.entries(environment.values).flatMap(([name, value]) => {
        if (isSecretName(name)) {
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
  return changed ? { ...suite, environments } : suite;
}
