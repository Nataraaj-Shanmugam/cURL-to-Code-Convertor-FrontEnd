/** cURL commands on their way into a suite, with what an imported file knows about each of them. */
import type { BatchParseFailure, ParsedCurlEntry } from "@/types/batch";
import type { ImportedEnvironment, ImportedRequest } from "@/types/import";
import { hostSettings, isOpenHost } from "@/lib/codegen/hosts";
import type { Flow, SuiteDesign } from "@/types/design";
import { isCmdStyle } from "@/lib/curl/cmdStyle";
import { quoteEnd, splitCurlCommands } from "@/lib/curl/commands";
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

/** A value that an imported file calls secret. */
export type KnownSecret = Pick<Secret, "name" | "value">;

export interface Incoming {
  items: ParsedCurlEntry[];
  /** `index` is the position of the command among the ones given. */
  failures: BatchParseFailure[];
  flows: Flow[];
  /** Host → "{{baseUrl}}", the variables of a collection that hold it. */
  hosts: Record<string, string>;
}

/** The commands of a text, one per request: also the parts that `--next` joins. */
export const splitCommands = (text: string): string[] =>
  splitCurlCommands(text).map(withoutTail).flatMap(splitNext);

/** A command without the shell's own words after it: `# it's the login`, `; done`. */
function withoutTail(command: string): string {
  let out = "";
  let from = 0;
  const cmd = isCmdStyle(command);
  if (/\s#(\s|$)/.test(command))
    for (let i = 0; i < command.length; i++) {
      const c = command[i]!;
      if (c === "\\") i++;
      else if (c === "'" || c === '"') {
        const end = quoteEnd(command, i, cmd);
        if (end < 0) break;
        i = end - 1;
      } else if (c === "#" && /\s#(\s|$)/.test(command.slice(i - 1, i + 2))) {
        out += command.slice(from, i);
        const end = command.indexOf("\n", i);
        from = i = end < 0 ? command.length : end;
      }
    }
  return (out + command.slice(from)).trimEnd().replace(/(?<!\\);[ \t]*(then|do|done|fi|\})?$/, "");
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

/** The secrets of an imported command, with the values typed over them. */
export function currentSecrets({ curl, from }: SourceCommand): readonly Secret[] {
  const { marked, secrets = [] } = from?.design ?? {};
  return marked ? remark(curl, marked, secrets).secrets : [];
}

/** A command that no file knows, with a mark for each value in it that a file calls secret. */
function markKnown(curl: string, known: readonly KnownSecret[]): ReturnType<typeof remark> {
  const secrets: Secret[] = [];
  let text = curl;
  [...known]
    .sort((a, b) => b.value.length - a.value.length)
    .forEach(({ name, value }, i) => {
      // A short one is a word like any other.
      if (value.length < 8 || !text.includes(value)) return;
      const mark = /^\d+$/.test(value) ? String(8806660001 + i) : `curlcraftmarkk${i}x`;
      // In the name of a host it is no secret.
      const pieces = text.split(value);
      let marked = pieces[0]!;
      pieces.slice(1).forEach((next) => {
        const host = /:\/\/[^\s/?#'"@]*$/.test(marked) && !/^[^\s/?#'"]*@/.test(next);
        marked += (host ? value : mark) + next;
      });
      if (!marked.includes(mark)) return;
      text = marked;
      secrets.push({ name, value, mark });
    });
  return { text, secrets };
}

export function readCommands(
  sources: readonly SourceCommand[],
  /** What imported files call secret: such a value is one in every command. */
  known: readonly KnownSecret[] = []
): Incoming {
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
      : markKnown(curl, from ? [] : known);
    // A {{name}} without a value becomes a setting, a secret or a link, also when nothing else is known of the request.
    const told = from ? (from.design ?? {}) : undefined;
    const design = marked ? { ...told, secrets: [...secrets] } : told;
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
      const own =
        !part && design
          ? design
          : secrets.some((s) => command.includes(s.mark))
            ? { secrets: [...secrets] }
            : undefined;
      const parsed = withImportedDesign(outcome.parsed, own, captured);
      const name = part ? "" : (from?.name ?? "").trim();
      const titled = name && !isAddress(name);
      items.push({
        id,
        originalCurl: shown(command),
        parsed: titled ? { ...parsed, test_design: { ...parsed.test_design, name } } : parsed,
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
