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
/** A command further on in a line: TOKEN=$(curl -s …), sudo curl …, 1. curl …, me@host:~$ curl … */
const INSIDE = /^(.*?[\s(`"'])(curl(?:\.exe)?\s+(?:-|["'$]|https?:|[\w.-]+[.:/]\w).*)$/i;
/** An address or a value on a line of its own, after a backslash that was lost. */
const goesOn = (line: string, current: string): boolean =>
  /^\s*[\w-]+(\.[\w-]+)+(:\d+)?([/?]\S*)?\s*$/.test(line) || /\s--?[\w-]+\s*$/.test(current);

/** The command of a line that has something before it, without the end of the $( ) around it. */
function inside(line: string): string {
  const [, before = "", command = ""] = INSIDE.exec(line) ?? [];
  if (!command || openQuote(before.replace(/["'`]$/, ""), "")) return line;
  return /[(`]$/.test(before) ? command.replace(/[)`]([^)`]*)$/, "$1") : command;
}

/** The line without a note at its end or what its answer is piped to: curl https://a.io | jq . # the first one */
function withoutNote(line: string): string {
  for (const m of line.matchAll(/\s#(?=\s)|\s*(?<!\|)\|(?!\|)/g))
    if (!openQuote(line.slice(0, m.index), "")) return line.slice(0, m.index);
  return line;
}

/** The word that ends the text of a <<EOF, when one starts on this line. */
function heredoc(line: string, quote: string): string {
  for (const m of line.matchAll(/(?<!<)<<-?\s*(['"]?)([A-Za-z_]\w*)\1/g))
    if (!openQuote(line.slice(0, m.index), quote)) return m[2]!;
  return "";
}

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
    if (free && NOTE.test(whole)) continue;
    // `curl a && curl b` on one line.
    for (const part of free ? inTurn(withoutNote(whole)) : [quote ? whole : withoutNote(whole)]) {
      const line = free && !STARTS.test(part) ? inside(part) : part;
      if (free && STARTS.test(line)) done();
      else if (free && (!current || (PROSE.test(line) && !goesOn(line, current)))) continue;
      const before = quote;
      current += `${line}\n`;
      quote = openQuote(line, quote);
      if (!quote) until = heredoc(line, before);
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

/**
 * An imported command with its marks, also after the user changed it: what stands before and after the change is as it
 * was, so each secret there is where it was. One inside the changed part is looked for by its value.
 */
function remark(
  curl: string,
  { curl: marked, of }: { curl: string; of: string },
  secrets: ReadonlyArray<{ mark: string; value: string }>
): string {
  if (curl === of) return marked;
  // Where each secret stands in the command as it was made.
  const spots: Array<{ mark: string; start: number; end: number }> = [];
  const pieces = marked.split(new RegExp(`(${secrets.map((s) => s.mark).join("|")})`));
  let at = pieces[0]!.length;
  for (let i = 1; i < pieces.length; i += 2) {
    const next = pieces[i + 1]!;
    const end = i + 2 < pieces.length ? of.indexOf(next, at) : of.length - next.length;
    if (end < at) return curl;
    spots.push({ mark: pieces[i]!, start: at, end: next ? end : of.length });
    at = end + next.length;
  }
  let same = 0;
  while (same < curl.length && curl[same] === of[same]) same++;
  let tail = 0;
  while (
    tail < Math.min(curl.length, of.length) - same &&
    curl[curl.length - 1 - tail] === of[of.length - 1 - tail]
  )
    tail++;
  const shift = curl.length - of.length;
  let out = "";
  let from = 0;
  for (const { mark, start, end } of spots) {
    const begin =
      end <= same
        ? start
        : start >= of.length - tail
          ? start + shift
          : curl.indexOf(of.slice(start, end), Math.max(from, Math.min(start, same)));
    if (begin < from) continue;
    out += curl.slice(from, begin) + mark;
    from = begin + (end - start);
  }
  // The value anywhere else is the same secret, unless it is short enough to be a word like any other.
  return secrets.reduce(
    (now, { value, mark }) => (value.length < 8 ? now : now.split(value).join(mark)),
    out + curl.slice(from)
  );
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
    const use = marked && remark(curl, marked, secrets);
    const shown = (text: string) =>
      secrets.reduce((now, s) => now.split(s.mark).join(`{{${s.name}}}`), text);
    // {{baseUrl}} got its scheme in the import; the address the user typed over it has one of its own.
    const text = (use ?? curl).replace(/https:\/\/(?=https?:\/\/)/g, "");
    splitCommands(text).forEach((command, part) => {
      const outcome = parseCurlCommand(command);
      if (!outcome.ok) {
        failures.push({ index, curl: shown(command), message: outcome.message });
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
