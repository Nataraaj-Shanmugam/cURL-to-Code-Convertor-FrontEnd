import type { ParsedCurlEntry } from "@/types/batch";
import type { SuiteDesign } from "@/types/design";
import type { OpenApiSpec, PostmanCollection } from "@/types/import";
import { readCommands } from "@/lib/design/incoming";
import { ownEnvironment } from "@/lib/design/ownEnvironment";
import { readSpec, type SpecOperation } from "@/lib/design/spec";
import { isSuiteFile, readSuiteFile } from "@/lib/design/suiteFile";
import { convertImport } from "@/lib/parsers/importRequests";
import { parseInput } from "@/lib/parsers/importUtils";

export interface NewVersion {
  entries: ParsedCurlEntry[];
  /** Only an OpenAPI or Swagger file has these. */
  operations: SpecOperation[] | null;
}

/** cURL commands, or any file the import reads, as requests to compare with `suite`. */
export async function readVersion(
  text: string,
  suite?: SuiteDesign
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
  const { requests } = convertImport(
    format,
    data,
    format === "postman" && suite ? ownEnvironment(suite, data as PostmanCollection) : null
  );
  const { items } = readCommands(requests.map((r) => ({ curl: r.curlCommand, from: r })));
  return {
    entries: items,
    operations: format === "openapi" ? readSpec(data as OpenApiSpec) : null,
  };
}
