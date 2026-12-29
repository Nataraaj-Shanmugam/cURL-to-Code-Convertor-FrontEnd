/** cURL commands on their way into a suite, with what an imported file knows about each of them. */
import type { BatchParseFailure, ParsedCurlEntry } from "@/types/batch";
import type { ImportedRequest } from "@/types/import";
import type { Environment, Flow, SuiteDesign } from "@/types/design";
import { splitNext } from "@/lib/curl/next";
import { parseCurlCommand } from "@/lib/utils/parseCurlBatch";
import { forLinks, readAnswer } from "./answer";
import { rememberAnswer } from "./answers";
import { flowFromStored, newId, withImportedDesign } from "./importDesign";

export interface SourceCommand {
  curl: string;
  from?: Pick<ImportedRequest, "name" | "folder" | "design">;
}

export interface Incoming {
  items: ParsedCurlEntry[];
  /** `index` is the position of the command among the ones given. */
  failures: BatchParseFailure[];
  flows: Flow[];
}

/**
 * Several commands in one text: a new one starts at a line that begins with "curl". A line that only continues the
 * command before (after a backslash, a caret or a backtick) and one inside quotes don't start a new one.
 */
export function splitCommands(text: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote = "";
  for (const line of text.split("\n")) {
    const continued = /[\\^`]\s*$/.test(current.replace(/\n$/, "").split("\n").pop() ?? "");
    if (!quote && !continued && /^\s*(\$\s+)?curl(\.exe)?\s/i.test(line) && current.trim()) {
      out.push(current.trim());
      current = "";
    }
    current += `${line}\n`;
    quote = openQuote(line, quote);
  }
  if (current.trim()) out.push(current.trim());
  return out.flatMap(splitNext);
}

/** The quote still open at the end of a line, or "". */
function openQuote(line: string, before: string): string {
  let quote = before;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "\\" && quote !== "'") i++;
    // $'it\'s' is bash's own quote: only there a backslash escapes inside single quotes.
    else if (quote) quote = c === quote.slice(-1) ? "" : quote;
    else if (c === "'" && line[i - 1] === "$") quote = "$'";
    else if (c === "'" || c === '"') quote = c;
  }
  return quote;
}

export function readCommands(sources: readonly SourceCommand[]): Incoming {
  const failures: BatchParseFailure[] = [];
  const captured = new Set(
    sources.flatMap((s) => (s.from?.design?.stored ?? []).map((v) => v.name))
  );
  const stored = new Map<string, NonNullable<ImportedRequest["design"]>["stored"]>();
  const items: ParsedCurlEntry[] = [];
  sources.forEach(({ curl, from }, index) => {
    splitCommands(curl).forEach((command, part) => {
      const outcome = parseCurlCommand(command);
      if (!outcome.ok) {
        failures.push({ index, curl: command, message: outcome.message });
        return;
      }
      const id = newId("r");
      const parsed = part
        ? outcome.parsed
        : withImportedDesign(outcome.parsed, from?.design, captured);
      const name = part ? "" : (from?.name ?? "").trim();
      const own = name && !isAddress(name);
      items.push({
        id,
        originalCurl: command,
        parsed: own ? { ...parsed, test_design: { ...parsed.test_design, name } } : parsed,
      });
      const sample = part ? undefined : from?.design?.sample;
      if (sample?.body.trim()) {
        const read = readAnswer(sample.body);
        if ("answer" in read)
          rememberAnswer(id, forLinks({ ...read.answer, headers: sample.headers }));
      }
      if (!part && from?.design?.stored) stored.set(id, from.design.stored);
    });
  });
  const flow = flowFromStored(
    "main flow",
    items.map((item) => ({ id: item.id!, parsed: item.parsed, stored: stored.get(item.id!) }))
  );
  return { items, failures, flows: flow ? [flow] : [] };
}

/** "GET /users" and "/users" say no more than the request does. */
const isAddress = (name: string): boolean =>
  /^((GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+)?(https?:\/\/|\/)\S*$/i.test(name) ||
  /^request$/i.test(name);

/** The suite with an imported environment as a column of its table; the first column is filled when it is empty. */
export function withEnvironment(suite: SuiteDesign, column: Environment): SuiteDesign {
  const [first, ...rest] = suite.environments;
  if (first && !rest.length && !Object.keys(first.values).length)
    return { ...suite, environments: [column] };
  const same = suite.environments.findIndex((e) => e.name === column.name);
  return {
    ...suite,
    environments:
      same < 0
        ? [...suite.environments, column]
        : suite.environments.map((e, i) =>
            i === same ? { ...e, values: { ...e.values, ...column.values } } : e
          ),
  };
}
