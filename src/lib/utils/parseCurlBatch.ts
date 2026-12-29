import { parseCurl } from "@/lib/curl/parser";
import { withFormFields } from "@/lib/curl/rawForm";
import type { ParsedCurl } from "@/types/curl";
import type { BatchParseFailure, ParsedCurlEntry } from "@/types/batch";

export interface ParseCurlBatchResult {
  /** Commands that parsed, in submission order. */
  items: ParsedCurlEntry[];
  /** Commands that did not parse, in submission order. `index` is the position in the input array. */
  failures: BatchParseFailure[];
}

/** "2", or "2.3" for the third command of the second box. */
export const failureNumber = ({ index, part }: BatchParseFailure): string =>
  part ? `${index + 1}.${part + 1}` : String(index + 1);

export type ParseOutcome = { ok: true; parsed: ParsedCurl } | { ok: false; message: string };

/** Parses one command in the browser. Never throws: a command that does not parse comes back as `{ ok: false }`. */
export function parseCurlCommand(curl: string): ParseOutcome {
  try {
    return { ok: true, parsed: withFormFields(parseCurl(curl)) };
  } catch (err) {
    const message = err instanceof Error && err.message ? err.message : "Failed to parse cURL command";
    return { ok: false, message };
  }
}

/** Parses every command. One bad command never discards the others: both lists keep input order. */
export function parseCurlBatch(curls: string[]): ParseCurlBatchResult {
  const items: ParsedCurlEntry[] = [];
  const failures: BatchParseFailure[] = [];
  curls.forEach((curl, index) => {
    const outcome = parseCurlCommand(curl);
    if (outcome.ok) items.push({ parsed: outcome.parsed, originalCurl: curl });
    else failures.push({ index, curl, message: outcome.message });
  });
  return { items, failures };
}
