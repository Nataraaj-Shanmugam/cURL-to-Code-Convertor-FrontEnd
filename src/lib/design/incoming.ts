/** cURL commands on their way into a suite, with what an imported file knows about each of them. */
import type { BatchParseFailure, ParsedCurlEntry } from "@/types/batch";
import type { ImportedEnvironment, ImportedRequest } from "@/types/import";
import { hostSettings, isOpenHost } from "@/lib/codegen/hosts";
import type { Flow, SuiteDesign } from "@/types/design";
import { splitNext } from "@/lib/curl/next";
import { parseCurlCommand } from "@/lib/utils/parseCurlBatch";
import { forLinks, readAnswer } from "./answer";
import { rememberAnswer } from "./answers";
import {
  flowFromStored,
  newId,
  settingName,
  withImportedDesign,
  type ImportedDesign,
} from "./importDesign";

export interface SourceCommand {
  curl: string;
  from?: Pick<ImportedRequest, "name" | "folder" | "design" | "hostTemplate">;
}

export interface Incoming {
  items: ParsedCurlEntry[];
  /** `index` is the position of the command among the ones given. */
  failures: BatchParseFailure[];
  flows: Flow[];
  /** Host → "{{baseUrl}}", the variables of a collection that hold it. */
  hosts: Record<string, string>;
}

/** Notes between commands: # and // lines, and the fences of a Markdown block. */
const NOTE = /^\s*(?:#|\/\/|```|~~~|$)/;
/** A line of words. What goes on with a command without a backslash starts with an option, a quote or an address. */
const PROSE = /^\s*(?!https?:|curl)[A-Za-z0-9]/i;
const STARTS = /^\s*(\$\s+)?curl(\.exe)?\s/i;
/** A command further on in a line: TOKEN=$(curl -s …), sudo curl …, 1. curl …, me@host:~$ curl … */
const INSIDE = /^(.*?[\s(`"'])(curl(?:\.exe)?\s+(?:-|["'$]|https?:|[\w.-]+[.:/]\w|\\\s*$).*)$/i;
/** An address or a value on a line of its own, after a backslash that was lost. */
const goesOn = (line: string, current: string): boolean =>
  /^\s*[\w-]+(\.[\w-]+)+(:\d+)?([/?]\S*)?\s*$/.test(line) || /\s--?[\w-]+\s*$/.test(current);

/** The command of a line that has something before it, and the sign that ends it when it stands in $( ) or ` `. */
function inside(line: string): { line: string; until: string } {
  const [, before = "", command = ""] = INSIDE.exec(line) ?? [];
  const wrapped = /(?:\$\(|\(|`)$/.test(before);
  // In "don't run curl …" it is a word of a sentence.
  if (!command || (!wrapped && scan(before.replace(/["']$/, ""), "").quote))
    return { line, until: "" };
  return { line: command, until: wrapped ? (before.endsWith("`") ? "`" : ")") : "" };
}

interface Scan {
  /** The commands of the line that run one after another, without what their answers are piped to and without notes. */
  parts: string[];
  /** The quote still open at its end, or "". */
  quote: string;
  /** What comes next still belongs to a program that isn't curl. */
  dropping: boolean;
  /** The sign that ends the whole command was found. */
  ended: boolean;
}

/** Reads a line as a shell does; `until` ends the command where it stands outside quotes. */
function scan(line: string, before: string, dropping = false, until = ""): Scan {
  const parts = [""];
  let quote = before;
  let depth = 0;
  const keep = (text: string) => {
    if (!dropping) parts[parts.length - 1] += text;
  };
  const result = (ended = false): Scan => ({ parts, quote, dropping, ended });
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    const next = line[i + 1] ?? "";
    if (c === "\\" && quote !== "'") {
      // In cmd an escaped quote is written ^\^".
      const skip = next === "^" ? 2 : 1;
      keep(line.slice(i, i + 1 + skip));
      i += skip;
    } else if (c === "`" && quote === '"' && (next === '"' || next === "`")) {
      keep(c + next);
      i++;
    } else if (quote) {
      // $'it\'s' is bash's own quote: only there a backslash escapes inside single quotes.
      if (c === quote.slice(-1)) quote = "";
      keep(c);
    } else if (c === "'" || c === '"') {
      quote = c === "'" && line[i - 1] === "$" ? "$'" : c;
      keep(c);
    } else if (c === "^" && /[&|<>^]/.test(next)) {
      keep(c + next);
      i++;
    } else if (c === until && !depth) {
      return { ...result(true), quote: "" };
    } else if (c === "#" && /^\s*$/.test(line[i - 1] ?? "") && /^\s*$/.test(next)) {
      return result();
    } else if (depth && c === ")") {
      depth--;
      keep(c);
    } else if (c === "(" && (depth || line[i - 1] === "$")) {
      depth++;
      keep(c);
    } else if (depth) {
      keep(c);
    } else if ((c === "&" && next === "&") || (c === "|" && next === "|")) {
      parts.push("");
      dropping = false;
      i++;
    } else if (c === ";" && (/^[\s;]*$/.test(next) || /^curl\s/i.test(line.slice(i + 1)))) {
      parts.push("");
      dropping = false;
    } else if (c === "|") {
      dropping = true;
    } else if (c === "&" && /^\s+curl\s/i.test(line.slice(i + 1))) {
      parts.push("");
      dropping = false;
    } else if (c === "&" && /^\s*$/.test(line.slice(i + 1))) {
      return result();
    } else keep(c);
  }
  return result();
}

/** The word that ends the text of a <<EOF, when one starts on this line. */
function heredoc(line: string, quote: string): string {
  for (const m of line.matchAll(/(?<!<)<<-?\s*(['"]?)([A-Za-z_]\w*)\1/g))
    if (!scan(line.slice(0, m.index), quote).quote) return m[2]!;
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
  /** The last line ended with a backslash: this one goes on with it. */
  let joined = false;
  let dropping = false;
  let heredocEnd = "";
  /** The sign that ends a command which stands in $( ). */
  let until = "";
  const done = () => {
    if (current.trim()) out.push(current.trim());
    current = "";
    until = "";
  };
  for (const raw of text.split("\n")) {
    if (heredocEnd) {
      current += `${raw}\n`;
      if (raw.trim() === heredocEnd) heredocEnd = "";
      continue;
    }
    const free = !quote && !joined;
    if (free) dropping = false;
    if (free && NOTE.test(raw)) continue;
    const own = free && !STARTS.test(raw) ? inside(raw) : { line: raw, until: "" };
    const starts = free && STARTS.test(own.line);
    // Words between two commands: nothing in them opens a quote.
    if (free && !starts && (!current || (PROSE.test(raw) && !goesOn(raw, current)))) continue;
    if (starts) {
      done();
      until = own.until;
    }
    const before = quote;
    const read = scan(own.line, before, dropping, until);
    read.parts.forEach((part, i) => {
      if (!i) {
        if (part.trim() || !dropping) current += `${part}\n`;
        return;
      }
      const command = STARTS.test(part) ? part : inside(part).line;
      if (!STARTS.test(command)) return;
      done();
      current = `${command}\n`;
    });
    if (read.parts.length > 1 && !STARTS.test(read.parts[read.parts.length - 1]!)) {
      const last = read.parts[read.parts.length - 1]!;
      // `… && \` goes on with the next command, `; then` with none.
      read.dropping = !!last.trim() && !/^\s*\\\s*$/.test(last) && !INSIDE.test(last);
      if (/^\s*\\?\s*$/.test(last)) {
        done();
        quote = "";
        joined = false;
        dropping = false;
        continue;
      }
    }
    quote = read.quote;
    dropping = read.dropping;
    joined = !quote && /[\\^`]\s*$/.test(raw);
    if (read.ended) {
      done();
      quote = "";
      joined = false;
    } else if (!quote && !dropping) heredocEnd = heredoc(own.line, before);
  }
  done();
  // Nothing in it is a command: the text as it is gets the message that says so.
  if (!out.length && text.trim()) out.push(text.trim());
  return out.flatMap(splitNext);
}

type Secret = NonNullable<ImportedDesign["secrets"]>[number];

/**
 * An imported command with its marks, also after the user changed it: what stands before and after the change is as it
 * was, so each secret there is where it was. One inside the changed part is what now stands between the text that was
 * around it, so a value typed over the old one is still the secret.
 */
function remark(
  curl: string,
  { curl: marked, of }: { curl: string; of: string },
  secrets: readonly Secret[]
): { text: string; secrets: readonly Secret[] } {
  if (curl === of) return { text: marked, secrets };
  // Where each secret stands in the command as it was made.
  const spots: Array<{ mark: string; start: number; end: number }> = [];
  const pieces = marked.split(new RegExp(`(${secrets.map((s) => s.mark).join("|")})`));
  let at = pieces[0]!.length;
  for (let i = 1; i < pieces.length; i += 2) {
    const next = pieces[i + 1]!;
    const end = i + 2 < pieces.length ? of.indexOf(next, at) : of.length - next.length;
    if (end < at) return { text: curl, secrets };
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
  const typed = new Map<string, string>();
  let out = "";
  let from = 0;
  spots.forEach(({ mark, start, end }, i) => {
    let begin = -1;
    let stop = -1;
    if (end <= same) [begin, stop] = [start, end];
    else if (start >= of.length - tail) [begin, stop] = [start + shift, end + shift];
    else {
      const found = between(curl, from, pieces[2 * i]!, pieces[2 * i + 2]!);
      if (found) {
        [begin, stop] = found;
        typed.set(mark, curl.slice(begin, stop));
      } else {
        const old = curl.indexOf(of.slice(start, end), Math.max(from, Math.min(start, same)));
        if (old >= 0 && old < curl.length - tail) [begin, stop] = [old, old + end - start];
      }
    }
    if (begin < from) return;
    out += curl.slice(from, begin) + mark;
    from = stop;
  });
  const now = secrets.map((s) => ({ ...s, value: typed.get(s.mark) ?? s.value }));
  // The value anywhere else is the same secret, unless it is short enough to be a word like any other.
  return {
    text: now.reduce(
      (text, { value, mark }) => (value.length < 8 ? text : text.split(value).join(mark)),
      out + curl.slice(from)
    ),
    secrets: now,
  };
}

/** What stands on one line between the text that was before a secret and the text that was after it. */
function between(
  curl: string,
  from: number,
  before: string,
  after: string
): [start: number, end: number] | null {
  // As much of the text around it as is still there: the name of its header or field, at the least.
  for (let size = Math.min(before.length, 40); size >= Math.min(before.length, 6); size--) {
    const at = curl.indexOf(before.slice(before.length - size), from);
    if (at < 0) continue;
    const start = at + size;
    const line = curl.slice(start).split("\n", 1)[0]!;
    const next = after.split("\n", 1)[0]!;
    for (let length = Math.min(next.length, 20); length > 0; length--) {
      const end = line.indexOf(next.slice(0, length));
      if (end > 0) return [start, start + end];
      if (!end) return null;
    }
    return !next && line ? [start, start + line.length] : null;
  }
  return null;
}

export function readCommands(sources: readonly SourceCommand[]): Incoming {
  const failures: BatchParseFailure[] = [];
  const captured = new Set(
    sources.flatMap((s) => (s.from?.design?.stored ?? []).map((v) => v.name))
  );
  const stored = new Map<string, NonNullable<ImportedRequest["design"]>["stored"]>();
  const items: ParsedCurlEntry[] = [];
  const hosts: Record<string, string> = {};
  sources.forEach(({ curl, from }, index) => {
    // What Postman calls a secret is followed by its place in the request, and is no part of the kept command.
    const { marked } = from?.design ?? {};
    const { text: use, secrets } = marked
      ? remark(curl, marked, from?.design?.secrets ?? [])
      : { text: curl, secrets: [] };
    // A {{name}} without a value becomes a setting, a secret or a link, also when nothing else is known of the request.
    const known = from ? (from.design ?? {}) : undefined;
    const design = marked ? { ...known, secrets: [...secrets] } : known;
    const shown = (text: string) =>
      secrets.reduce((now, s) => now.split(s.mark).join(`{{${s.name}}}`), text);
    // {{baseUrl}} got its scheme in the import; the address the user typed over it has one of its own.
    const text = use.replace(/https:\/\/(?=https?:\/\/)/g, "");
    const commands = splitCommands(text);
    commands.forEach((command, part) => {
      const outcome = parseCurlCommand(command);
      if (!outcome.ok) {
        failures.push({
          index,
          ...(commands.length > 1 && { part }),
          curl: shown(command),
          message: outcome.message,
        });
        return;
      }
      const id = newId("r");
      const parsed = part ? outcome.parsed : withImportedDesign(outcome.parsed, design, captured);
      const name = part ? "" : (from?.name ?? "").trim();
      const own = name && !isAddress(name);
      items.push({
        id,
        originalCurl: shown(command),
        parsed: own ? { ...parsed, test_design: { ...parsed.test_design, name } } : parsed,
      });
      if (from?.hostTemplate && !part && parsed.base_url)
        hosts[parsed.base_url] ??= from.hostTemplate;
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
  return { items, failures, flows: flow ? [flow] : [], hosts };
}

/** "GET /users" and "/users" say no more than the request does. */
const isAddress = (name: string): boolean =>
  /^((GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+)?(https?:\/\/|\/)\S*$/i.test(name) ||
  /^request$/i.test(name);

interface Address {
  /** "http://localhost:8080", without a user name and password. */
  origin: string;
  /** "/api/v1", or nothing. */
  path: string;
  /** The variables it is made of. */
  used: string[];
}

/** What "http://{{host}}:{{port}}" stands for with these variables, or null when one has no value. */
function addressOf(template: string, variables: Record<string, string>): Address | null {
  const used: string[] = [];
  let text = template;
  for (let i = 0; i < 5 && text.includes("{{"); i++)
    text = text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, name: string) => {
      if (!variables[name]) return whole;
      used.push(name);
      return variables[name].trim();
    });
  if (text.includes("{{")) return null;
  // The variable can bring its own scheme, http://{{baseUrl}}, and its own port.
  const full = /^\w+:\/\//.test(text)
    ? text.replace(/^\w+:\/\/(?=\w+:\/\/)/, "")
    : `https://${text}`;
  const [, scheme, host, path] = /^(\w+:\/\/)(?:[^/?#\s]*@)?([^/?#\s]+)([^?#\s]*)/.exec(full) ?? [];
  if (!scheme || !host) return null;
  return {
    origin: `${scheme}${host.replace(/(:\d+):\d+$/, "$1")}`.toLowerCase(),
    path: path!.replace(/\/+$/, ""),
    used,
  };
}

/**
 * The suite with an imported environment as a column of its table; the first column is filled when it is empty.
 * `bases` are the hosts of all requests, and `templates` says which variables gave the new ones: these set the host
 * for each environment. The path they hold is part of each request already.
 */
export function withEnvironment(
  given: SuiteDesign,
  { variables = {}, collection = "", given: used, names: gave = [], ...env }: ImportedEnvironment,
  bases: readonly string[] = [],
  templates: Readonly<Record<string, string>> = {}
): SuiteDesign {
  const values = { ...env.values };
  const hosts = { ...given.hosts };
  const names = hostSettings(bases.filter(Boolean), hosts);
  for (const [base, name] of names) {
    // https://{{baseUrl}}, from an import without an environment, says it by itself.
    const template = isOpenHost(base) ? base : templates[base];
    const address = template ? addressOf(template, variables) : null;
    // An address that was typed over in the Playground is no longer the variable's.
    if (!template || !(isOpenHost(base) || address?.origin === base.toLowerCase())) continue;
    const path = isOpenHost(base) ? "" : address!.path;
    const known = hosts[base];
    hosts[base] = {
      ...known,
      name,
      reads: {
        ...known?.reads,
        [collection]: known?.reads?.[collection] ?? { variable: template, ...(path && { path }) },
      },
    };
  }
  const found = Object.entries(hosts).flatMap(([base, { reads }]) => {
    const read = reads?.[collection];
    const address = read ? addressOf(read.variable, variables) : null;
    return read && address ? [{ base, read, ...address }] : [];
  });
  // Only what is worked out here is a host: a variable that is called baseUrl can belong to another API.
  for (const name of [...names.values(), ...Object.values(hosts).map((h) => h.name)])
    delete values[name];
  for (const { used } of found) for (const name of used) delete values[settingName(name)];
  for (const { base, read, origin, path } of found) {
    const host = hosts[base]!;
    const here = read.path ?? "";
    // A path that only this environment has goes with its host; the requests have the one that came with them.
    const added = !here && path && origin !== base.toLowerCase() ? path : "";
    values[host.name] = origin + added;
    if (path !== here && !added)
      hosts[base] = {
        ...host,
        paths: { ...host.paths, [env.name]: { variable: read.variable, here, there: path } },
      };
  }
  const column = { ...env, values };
  const suite: SuiteDesign = { ...given, hosts };
  // {{authHost}} sounds like a secret, and is the host of these requests.
  const addresses = found.flatMap((f) => {
    // http://{{user}}:{{password}}@{{host}}: only what comes after the "@" is the host.
    const inner = (text: string) =>
      text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, name: string) =>
        variables[name]?.includes("{{") ? variables[name] : `{{${name}}}`
      );
    const signIn = inner(inner(inner(f.read.variable))).replace(/[^@]*$/, "");
    return f.used.flatMap((name) => {
      const value = variables[name]!.trim();
      return gave.includes(name) &&
        !signIn.includes(`{{${name}}}`) &&
        /^(https?:\/\/)?[\w.-]+(:\d+)?$/.test(value)
        ? [[name, value]]
        : [];
    });
  });
  const kept = { ...Object.fromEntries(addresses), ...used };
  if (Object.keys(kept).length)
    suite.collections = {
      ...given.collections,
      [collection]: {
        ...given.collections?.[collection],
        [env.name]: kept,
      },
    };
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
