import type { BatchItem, ParsedCurlEntry } from "@/types/batch";
import type { SuiteDesign } from "@/types/design";
import type { OpenApiSpec, PostmanCollection } from "@/types/import";
import { readCommands } from "@/lib/design/incoming";
import { fitOf, type Incoming } from "@/lib/design/compare";
import { ownEnvironments } from "@/lib/design/ownEnvironment";
import { itemFromEntry } from "@/lib/hooks/useWorkspace";
import { readSpec, type SpecOperation } from "@/lib/design/spec";
import { isSuiteFile, readSuiteFile } from "@/lib/design/suiteFile";
import { convertImport } from "@/lib/parsers/importRequests";
import { parseInput } from "@/lib/parsers/importUtils";

export interface NewVersion {
  entries: ParsedCurlEntry[];
  /** Only an OpenAPI or Swagger file has these. */
  operations: SpecOperation[] | null;
}

export const asIncoming = (entries: readonly ParsedCurlEntry[]): Incoming[] =>
  entries.map((entry, i) => {
    const { name, parsed } = itemFromEntry(entry, i);
    return { name, parsed, originalCurl: entry.originalCurl };
  });

/** A new version of a collection, with the values of its variables that make it fit these requests best. */
function readCollection(
  collection: PostmanCollection,
  known: { items: readonly BatchItem[]; suite: SuiteDesign }
): ParsedCurlEntry[] {
  let best: { entries: ParsedCurlEntry[]; fit: number } | null = null;
  const tried = new Set<string>();
  for (const environment of ownEnvironments(known.suite, collection)) {
    const key = JSON.stringify(environment.values);
    if (tried.has(key)) continue;
    tried.add(key);
    const { requests } = convertImport("postman", collection, environment);
    const entries = readCommands(requests.map((r) => ({ curl: r.curlCommand, from: r }))).items;
    const fit = fitOf(known.items, asIncoming(entries));
    if (!best || fit > best.fit) best = { entries, fit };
  }
  return best!.entries;
}

/** cURL commands, or any file the import reads, as requests to compare with those of `known`. */
export async function readVersion(
  text: string,
  known?: { items: readonly BatchItem[]; suite: SuiteDesign }
): Promise<NewVersion | { problem: string }> {
  if (/^\s*(\$\s*)?curl(\.exe)?\s/i.test(text)) {
    const { items, failures } = readCommands([{ curl: text }]);
    return items.length
      ? { entries: items, operations: null }
      : { problem: failures[0]?.message ?? "No cURL command was found." };
  }
  if (isSuiteFile(text)) {
    const file = readSuiteFile(text);
    return "problem" in file ? file : { entries: file.content.items, operations: null };
  }
  const { format, data, error } = await parseInput(text);
  if (!data || error) return { problem: error ?? "This could not be read." };
  if (format === "suite") {
    const file = readSuiteFile(text);
    return "problem" in file ? file : { entries: file.content.items, operations: null };
  }
  if (format === "postman" && known)
    return { entries: readCollection(data as PostmanCollection, known), operations: null };
  const { requests } = convertImport(format, data, null);
  const { items } = readCommands(requests.map((r) => ({ curl: r.curlCommand, from: r })));
  return {
    entries: items,
    operations: format === "openapi" ? readSpec(data as OpenApiSpec) : null,
  };
}
