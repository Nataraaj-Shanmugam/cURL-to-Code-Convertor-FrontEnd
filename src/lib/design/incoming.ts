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

/** Notes between commands: # and // lines, and the fences of a Markdown block. */
const NOTE = /^\s*(?:#|\/\/|```|~~~|$)/;
/** A line of words. What goes on with a command without a backslash starts with an option, a quote or an address. */
const PROSE = /^\s*(?!https?:|curl)[A-Za-z0-9]/i;
const STARTS = /^\s*(\$\s+)?curl(\.exe)?\s/i;

/**
 * Several commands in one text: a new one starts at a line that begins with "curl". A line that only continues the
 * command before (after a backslash, a caret or a backtick), one inside quotes and one of a <<EOF text don't start a
 * new one, and what stands before the first command or is a note between two belongs to none.
 */
export function splitCommands(text: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote = "";
  let until = "";
  const done = () => {
    if (current.trim()) out.push(current.trim().replace(/\s*;$/, ""));
    current = "";
  };
  for (const whole of text.split("\n")) {
    if (until) {
      current += `${whole}\n`;
      if (whole.trim() === until) until = "";
      continue;
    }
    const continued = /[\\^`]\s*$/.test(current.replace(/\n$/, "").split("\n").pop() ?? "");
    const free = !quote && !continued;
    if (free && (NOTE.test(whole) || (current && !STARTS.test(whole) && PROSE.test(whole))))
      continue;
    // `curl a && curl b` on one line.
    for (const line of free ? inTurn(whole) : [whole]) {
      if (free && STARTS.test(line)) done();
      else if (free && !current) continue;
      current += `${line}\n`;
      quote = openQuote(line, quote);
      if (!quote) until = /<<-?\s*(['"]?)(\w+)\1/.exec(line)?.[2] ?? "";
    }
  }
  done();
  // Nothing in it is a command: the text as it is gets the message that says so.
  if (!out.length && text.trim()) out.push(text.trim());
  return out.flatMap(splitNext);
}

/** The commands of one line that run one after another. */
function inTurn(line: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of line.matchAll(/\s*(?:&&|;)\s*(?=(?:curl|curl\.exe)\s)/g)) {
    if (openQuote(line.slice(from, m.index), "")) continue;
    out.push(line.slice(from, m.index));
    from = m.index + m[0].length;
  }
  return [...out, line.slice(from)];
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
    // What Postman calls a secret is followed by its place in the request, and is no part of the kept command.
    const { marked, secrets = [] } = from?.design ?? {};
    const use = marked?.of === curl;
    const shown = (text: string) =>
      secrets.reduce((now, s) => now.split(s.mark).join(`{{${s.name}}}`), text);
    splitCommands(use ? marked.curl : curl).forEach((command, part) => {
      const outcome = parseCurlCommand(command);
      if (!outcome.ok) {
        failures.push({ index, curl: shown(command), message: outcome.message });
        return;
      }
      const id = newId("r");
      const parsed = part
        ? outcome.parsed
        : withImportedDesign(
            outcome.parsed,
            use || !from?.design ? from?.design : { ...from.design, secrets: [] },
            captured
          );
      const name = part ? "" : (from?.name ?? "").trim();
      const own = name && !isAddress(name);
      items.push({
        id,
        originalCurl: shown(command),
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
