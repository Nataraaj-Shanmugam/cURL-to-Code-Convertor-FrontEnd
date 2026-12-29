/**
 * What stands around a curl command in a paste: a shell prompt, comments, `sudo`, and other commands. Finds the
 * commands in a text, so several pasted in one box ("Copy all as cURL" in the browser's network panel) become one
 * request each instead of one wrong request.
 */
import { isCmdStyle } from "@/lib/curl/tokenizer";

/** `curl` as a command word, with what may stand before it: a prompt, sudo, VAR=value, a path. */
const CURL_WORD =
  /^[ \t]*(?:[$>%#!][ \t]*)?(?:(?:sudo|time|command|exec|nohup)[ \t]+|[A-Za-z_]\w*=[^\s"']*[ \t]+)*(?:"(?:[^"\n]*[\\/])?curl(?:\.exe)?"|(?:[^\s"']*[\\/])?curl(?:\.exe)?)(?=[ \t\r\n^`\\]|$)/i;
const PS_WORD =
  /^[ \t]*(?:\$[\w:]+[ \t]*=[ \t]*)?(?:Invoke-WebRequest|Invoke-RestMethod|iwr|irm)(?![\w-])/i;
const PS_LINE = new RegExp(PS_WORD.source, "im");
/** A quoted value that ends in the middle of a curl line, just before a quote: `...⏎curl -X POST `. */
const SWALLOWED_COMMAND = /\n[ \t]*curl(?:\.exe)?(?:[ \t][^\n]*)?[ \t]\^?$/i;
const COMMENT_LINE = /^[ \t]*(?:#|::|rem[ \t])/i;

/** The text of the line at `pos`, without its line break. */
const lineAt = (text: string, pos: number): string => {
  const end = text.indexOf("\n", pos);
  return end < 0 ? text.slice(pos) : text.slice(pos, end);
};

/** Whether a curl command starts at `pos`. */
const curlAt = (text: string, pos: number): boolean => CURL_WORD.test(lineAt(text, pos));

/** Where the quote opened at `pos` ends (the index after it), or -1 when it is never closed. */
function quoteEnd(text: string, pos: number, cmd: boolean): number {
  const quote = text[pos]!;
  if (quote === "'") {
    // $'...' takes backslash escapes, '...' does not.
    const ansi = text[pos - 1] === "$";
    for (let i = pos + 1; i < text.length; i++) {
      if (ansi && text[i] === "\\") i++;
      else if (text[i] === "'") return i + 1;
    }
    return -1;
  }
  for (let i = pos + 1; i < text.length; i++) {
    // cmd.exe: the caret escapes the character after it, so ^" is a quote and ^\^" an escaped one.
    if (cmd && text[i] === "^" && text[i + 1] === '"') return i + 2;
    if (cmd && text.startsWith('\\^"', i)) i += 2;
    else if (text[i] === "\\" || (!cmd && text[i] === "`")) i++;
    else if (text[i] === '"') return i + 1;
  }
  return -1;
}

/** Start of the next line inside [from, end) that starts a curl command, or -1. */
function nextCurlLine(text: string, from: number): number {
  for (let nl = text.indexOf("\n", from); nl >= 0; nl = text.indexOf("\n", nl + 1))
    if (curlAt(text, nl + 1)) return nl + 1;
  return -1;
}

/** Where each curl command starts, reading quotes and line continuations as the shell does. */
function curlStarts(text: string): number[] {
  const cmd = isCmdStyle(text);
  const starts: number[] = [];
  let pos = 0;
  // True where a command can start: at the start of a line, and after ; & | outside quotes.
  let fresh = true;
  while (pos < text.length) {
    if (fresh && curlAt(text, pos)) {
      starts.push(pos);
      pos += CURL_WORD.exec(lineAt(text, pos))![0].length;
      fresh = false;
      continue;
    }
    const ch = text[pos]!;
    if (fresh && COMMENT_LINE.test(lineAt(text, pos))) {
      pos += lineAt(text, pos).length;
      continue;
    }
    // Quotes count inside a command only: the apostrophe in "Here's the call:" above one is just text.
    if (starts.length > 0 && (ch === '"' || (ch === "'" && !cmd))) {
      const end = quoteEnd(text, pos, cmd);
      if (end < 0 || SWALLOWED_COMMAND.test(text.slice(pos + 1, end - 1))) {
        // A missing quote takes in what follows, up to the next command's first quote or the end of the text. The
        // next line that starts with curl is still a command of its own, so one broken command does not spoil the
        // ones after it.
        const next = nextCurlLine(text, pos);
        if (next < 0) break;
        pos = next;
        fresh = true;
        continue;
      }
      pos = end;
      fresh = false;
    } else if (ch === "\\" || ch === "^" || ch === "`") {
      // An escaped character, or a line continuation.
      if (cmd && ch === "^" && text[pos + 1] === '"') pos += 1;
      else pos += text[pos + 1] === "\r" ? 3 : 2;
      fresh = false;
    } else {
      if (ch === "\n" || ch === ";" || ch === "&" || ch === "|") fresh = true;
      else if (ch !== " " && ch !== "\t" && ch !== "\r") fresh = false;
      pos++;
    }
  }
  return starts;
}

/** Drops what is left behind a command once the next one is cut off: `;`, `&`, `&&`, blank and comment lines. */
function trimEnd(command: string): string {
  let out = command.trimEnd();
  for (;;) {
    const lastLine = out.slice(out.lastIndexOf("\n") + 1);
    if (out.includes("\n") && COMMENT_LINE.test(lastLine))
      out = out.slice(0, out.lastIndexOf("\n")).trimEnd();
    else if (/[;&|]$/.test(out)) out = out.replace(/[;&|]+$/, "").trimEnd();
    else return out;
  }
}

/** PowerShell statements: a request takes the statements before it along ($session = ... holds its cookies). */
function splitPowerShell(text: string): string[] {
  const statements: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "`") i += text[i + 1] === "\r" ? 2 : 1;
    else if (ch === '"' || ch === "'") {
      let end = i + 1;
      while (end < text.length && text[end] !== ch) end += ch === '"' && text[end] === "`" ? 2 : 1;
      i = end;
    } else if (ch === "{" || ch === "(") depth++;
    else if (ch === "}" || ch === ")") depth--;
    else if ((ch === "\n" || ch === ";") && depth <= 0) {
      statements.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  statements.push(text.slice(start));
  const out: string[] = [];
  let current = "";
  for (const statement of statements) {
    current += statement;
    if (PS_WORD.test(statement)) {
      out.push(current);
      current = "";
    }
  }
  if (out.length && current.trim()) out[out.length - 1] += current;
  return out.map((s) => s.trim().replace(/;$/, "").trimEnd());
}

/**
 * The commands in a text, in order. A text with one command (or none that can be recognised) comes back as it is,
 * so nothing is lost: the parser then says what is wrong with it.
 */
export function splitCurlCommands(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  // Most texts hold one command: skip the scan (the Playground asks on every key press).
  const words = trimmed.match(/\bcurl(?:\.exe)?\b/gi)?.length ?? 0;
  if (words > 1) {
    const starts = curlStarts(trimmed);
    if (starts.length > 1 || (starts.length === 1 && isOtherCommand(trimmed.slice(0, starts[0])))) {
      const lead = trimmed.slice(0, starts[0]);
      const pieces = starts.map((at, i) => trimEnd(trimmed.slice(at, starts[i + 1])).trim());
      return isOtherCommand(lead) ? [lead.trim(), ...pieces] : pieces;
    }
  }
  if (words === 0 && PS_LINE.test(trimmed)) {
    const pieces = splitPowerShell(trimmed);
    if (pieces.length > 1) return pieces;
  }
  return [trimmed];
}

/** Text before the first command that calls an address itself (`wget https://...`), not a note about it. */
const isOtherCommand = (lead: string): boolean =>
  lead.split("\n").some((line) => !COMMENT_LINE.test(line) && line.includes("://"));

/**
 * The command itself: without the prompt, comments or note above it, and starting with `curl` or with its first
 * argument. Null when the text starts with another program.
 */
export function commandText(text: string): string | null {
  if (PS_LINE.test(text)) return text;
  let rest = text.trim();
  while (COMMENT_LINE.test(rest) && !CURL_WORD.test(lineAt(rest, 0)) && rest.includes("\n"))
    rest = rest.slice(rest.indexOf("\n") + 1).trimStart();
  const word = CURL_WORD.exec(lineAt(rest, 0));
  if (word) return `curl${rest.slice(word[0].length)}`;
  // An address or an option first: the arguments of a command, pasted without "curl".
  if (/^(?:-|\^?["']|[a-z][a-z0-9+.-]*:\/\/|\$?\{|localhost\b|[\w-]+(?:\.[\w-]+)+)/i.test(rest)) return rest;
  // A line of text above the command ("Create a user:").
  const [at] = curlStarts(rest);
  return at !== undefined && !isOtherCommand(rest.slice(0, at)) ? commandText(rest.slice(at)) : null;
}

/** The program a text starts with, for the message that it isn't curl. */
export const firstWord = (text: string): string => /^[$>%#!\s]*([^\s"'(]*)/.exec(text.trim())?.[1] ?? "";

/**
 * Where a missing quote is most likely: a value that runs on into the next option ("https://a \⏎ -H ") was not
 * closed, although the quote that is left over at the end belongs to a later one.
 */
export function describeUnclosedQuote(command: string): string {
  const cmd = isCmdStyle(command);
  let last = -1;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (ch === "\\") i++;
    else if (ch === '"' || (ch === "'" && !cmd)) {
      const end = quoteEnd(command, i, cmd);
      last = i;
      if (end < 0) break;
      const inside = command.slice(i + 1, end - 1);
      if (/[\\^`]\r?\n\s*-{1,2}[A-Za-z]/.test(inside) || /\s-{1,2}[A-Za-z][\w-]*[ =]?\^?$/.test(inside)) break;
      i = end - 1;
    }
  }
  if (last < 0) return "A quote is opened but never closed. Add the missing quote and parse again.";
  const name = command[last] === "'" ? "single quote (')" : 'double quote (")';
  const before = command.slice(0, last);
  const line = before.split("\n").length;
  const option = /(?:^|\s)(-{1,2}[A-Za-z][\w-]*)[\s=]*[$^]?$/.exec(before)?.[1];
  const where = [
    ...(command.includes("\n") ? [`on line ${line}`] : []),
    ...(option ? [`after ${option}`] : /^\s*curl\s*\^?$/i.test(before) ? ["after curl"] : []),
  ].join(" ");
  return `A ${name}${where ? ` ${where}` : ""} is opened but never closed. Add the missing quote and parse again.`;
}
