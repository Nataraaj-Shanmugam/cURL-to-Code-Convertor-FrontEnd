/**
 * What stands around a curl command in a paste: a shell prompt, comments, `sudo`, and other commands. Finds the
 * commands in a text, so several pasted in one box ("Copy all as cURL" in the browser's network panel) become one
 * request each instead of one wrong request.
 */
import { isCmdStyle } from "@/lib/curl/tokenizer";

/** `curl`, by name, by path or as curl.exe, with a space, a line break or the end after it. */
const CURL = String.raw`(?:"(?:[^"\n]*[\\/])?curl(?:\.exe)?"|(?:[^\s"'=]*[\\/])?curl(?:\.exe)?)(?=[\s^\`\\]|$)`;
/** A shell prompt: `$`, `# `, `me@host:~$`, `[me@host dir]$`, `C:\\me>`, `PS C:\\me>`, `❯`, `➜  ~`. */
const PROMPT = String.raw`(?:[$>%!][ \t]*|#[ \t]+|[^\s#"'\`][^\n"'\`]{0,120}?(?:[$#%❯➜»✗][ \t]+|>[ \t]*)|[❯➜»][^\n"'\`]{0,60}?[ \t]+)`;
/** What may stand before the command word itself: sudo -u app, env A=b, TOKEN="x", timeout 5. */
const PREFIX = String.raw`(?:(?:sudo|env|time|command|exec|nohup|export)(?:[ \t]+-{1,2}\w[\w-]*(?:[ \t]+(?!curl)[\w.-]+(?=[ \t]+(?:-|curl|[A-Za-z_]\w*=)))?)*[ \t]+|timeout[ \t]+\S+[ \t]+|[A-Za-z_]\w*=(?:"[^"\n]*"|'[^'\n]*'|[^\s"']*)(?:[ \t]+|[ \t]*;[ \t]*))*`;
/** A list number, a bullet or a label ("Request:") before a command in notes. */
const LABEL = String.raw`(?:\d{1,3}[.)][ \t]+|[-*•][ \t]+|[A-Z][\w ]{0,40}:[ \t]+)`;
const CURL_START = new RegExp(`^(?:${PROMPT}|${LABEL})?${PREFIX}${CURL}`, "i");
/** curl further on in a line, behind another program that runs it (`docker run --rm curlimages/curl`). */
const CURL_LATER = new RegExp(
  String.raw`^[^\n"']*?(?:^|[\s"'/\\])` + 'curl(?:\\.exe)?"?(?=[\\s^`\\\\]|$)',
  "i"
);
const PS_WORD =
  /^[ \t]*(?:\$[\w:]+[ \t]*=[ \t]*)?(?:Invoke-WebRequest|Invoke-RestMethod|iwr|irm)(?![\w-])/i;
const PS_LINE = new RegExp(PS_WORD.source, "im");
/** Programs that also call an address, which this app does not read. */
const OTHER_PROGRAM =
  /^(?:[$>#%][ \t]*)?(?:wget|httpie|https?|xh|aria2c|fetch|axios)(?:\.exe)?(?=[\s(.]|$)/i;
/** A quoted value that ends in the middle of a curl line, just before a quote: `...⏎curl -X POST `. */
const SWALLOWED_COMMAND = /\n[ \t]*curl(?:\.exe)?(?:[ \t][^\n]*)?[ \t]\^?$/i;
/** A comment, or the fence of a code block. `# curl` is a root prompt, `#curl` a command commented out. */
const COMMENT_LINE = /^[ \t]*(?:#|::|rem[ \t]|```)/i;
/** A line that starts with words, which no part of a command does: "Then delete it:". */
const PROSE_LINE = /^[A-Za-z][\w']*[ \t:,]/;

/** No prompt and no assignment is longer; a body on one line can be megabytes. */
const LEAD_LIMIT = 4000;

/** The text of the line at `pos`, without its line break, as far as a command word can be. */
const lineAt = (text: string, pos: number): string => {
  const end = text.indexOf("\n", pos);
  return text.slice(pos, Math.min(end < 0 ? text.length : end, pos + LEAD_LIMIT));
};
const lineEnd = (text: string, pos: number): number => {
  const end = text.indexOf("\n", pos);
  return end < 0 ? text.length : end;
};

/** The length of what comes before curl's first argument, when a curl command starts at `pos`; else 0. */
function curlAt(text: string, pos: number): number {
  const line = lineAt(text, pos);
  if (!/curl/i.test(line)) return 0;
  const match = CURL_START.exec(line)?.[0] ?? "";
  return OTHER_PROGRAM.test(line) || match.includes("://") ? 0 : match.length;
}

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

/** Start of the next line that starts a curl command, or -1. */
function nextCurlLine(text: string, from: number): number {
  for (let nl = text.indexOf("\n", from); nl >= 0; nl = text.indexOf("\n", nl + 1)) {
    const at = nl + 1 + /^[ \t]*/.exec(lineAt(text, nl + 1))![0].length;
    if (curlAt(text, at)) return at;
  }
  return -1;
}

interface Piece {
  start: number;
  /** Where its text ends, when notes stand between it and the next command. */
  end?: number;
  curl: boolean;
}

/** Where each command starts, reading quotes and line continuations as the shell does. */
function findCommands(text: string): Piece[] {
  const cmd = isCmdStyle(text);
  const pieces: Piece[] = [];
  let pos = 0;
  // Where a command can start: "line" at the start of a line, "same" after ; & | on the same one.
  let fresh: "line" | "same" | null = "line";
  while (pos < text.length) {
    const ch = text[pos]!;
    if (ch === " " || ch === "\t" || ch === "\r") {
      pos++;
      continue;
    }
    const last = pieces[pieces.length - 1];
    if (fresh) {
      const length = curlAt(text, pos);
      if (length) {
        pieces.push({ start: pos, curl: true });
        pos += length;
        fresh = null;
        continue;
      }
      const line = lineAt(text, pos);
      if (OTHER_PROGRAM.test(line) || PS_WORD.test(line)) {
        pieces.push({ start: pos, curl: false });
        pos = lineEnd(text, pos);
        // A PowerShell command goes on: its quotes and line ends are read below.
        fresh = null;
        continue;
      }
      if (
        fresh === "line" &&
        (COMMENT_LINE.test(line) || (PROSE_LINE.test(line) && !line.includes("://")))
      ) {
        if (last && last.end === undefined) last.end = pos;
        pos = lineEnd(text, pos);
        continue;
      }
    }
    // More of the command after what looked like a note: then the note is part of it.
    if (last?.end !== undefined && ch !== "\n") last.end = undefined;
    // Quotes count inside a command only: the apostrophe in "Here's the call:" above one is just text.
    if (last && (ch === '"' || (ch === "'" && !cmd))) {
      const end = quoteEnd(text, pos, cmd);
      // '\'' inside '...' is a quote of its own, not the end of the value.
      const goesOn = ch === "'" && /^(?:\\'|"'")/.test(text.slice(end, end + 3));
      if (end < 0 || (!goesOn && SWALLOWED_COMMAND.test(text.slice(pos + 1, end - 1)))) {
        // A missing quote takes in what follows, up to the next command's first quote or the end of the text. The
        // next line that starts with curl is still a command of its own, so one broken command does not spoil the
        // ones after it.
        const next = nextCurlLine(text, pos);
        if (next < 0) break;
        pos = next;
        fresh = "line";
        continue;
      }
      pos = end;
      fresh = null;
      // The rest of a value written as '...'\''...'.
      if (goesOn) pos = skipJoined(text, pos);
    } else if (ch === "\\" || ch === "^" || ch === "`") {
      // An escaped character, or a line continuation.
      if (cmd && ch === "^" && text[pos + 1] === '"') pos += 1;
      else pos += text[pos + 1] === "\r" ? 3 : 2;
      fresh = null;
    } else {
      if (ch === "\n") fresh = "line";
      else if (ch === ";" || ch === "&" || ch === "|") fresh = "same";
      else fresh = null;
      pos++;
    }
  }
  return pieces;
}

/** After `'...'`, steps over `\'` or `"'"` and the `'...'` that goes on after it, as often as it does. */
function skipJoined(text: string, from: number): number {
  let pos = from;
  for (;;) {
    const quote = /^(?:\\'|"'")/.exec(text.slice(pos, pos + 3))?.[0];
    if (!quote) return pos;
    pos += quote.length;
    if (text[pos] !== "'") return pos;
    const end = quoteEnd(text, pos, false);
    if (end < 0) return pos;
    pos = end;
  }
}

/** Drops the separator left behind a command once the next one is cut off: `;`, `&`, `&&`. */
const trimEnd = (command: string): string => command.trimEnd().replace(/\s*[;&|]+$/, "");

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
  const others =
    trimmed.match(
      /\b(?:Invoke-WebRequest|Invoke-RestMethod|iwr|irm|wget|httpie|https?(?=[ \t]))\b/gi
    )?.length ?? 0;
  if (words > 0 && words + others > 1) {
    const pieces = findCommands(trimmed);
    if (pieces.length > 1)
      return pieces.map(({ start, end }, i) =>
        trimEnd(trimmed.slice(start, end ?? pieces[i + 1]?.start))
      );
  }
  if (words === 0 && PS_LINE.test(trimmed)) {
    const pieces = splitPowerShell(trimmed);
    if (pieces.length > 1) return pieces;
  }
  return [trimmed];
}

/**
 * The command itself: without the prompt, comments or note above it, and starting with `curl` or with its first
 * argument. Null when the text starts with another program.
 */
export function commandText(text: string): string | null {
  if (PS_LINE.test(text)) return text;
  let rest = text.trim();
  while (COMMENT_LINE.test(rest) && !curlAt(rest, 0) && rest.includes("\n"))
    rest = rest.slice(rest.indexOf("\n") + 1).trimStart();
  // The arguments, with a plain space where a page put a no-break one.
  const after = (length: number) => `curl${rest.slice(length).replace(/^\u00a0+/, " ")}`;
  const length = curlAt(rest, 0);
  if (length) return after(length);
  if (OTHER_PROGRAM.test(rest)) return null;
  // An address or an option first: the arguments of a command, pasted without "curl".
  if (
    /^(?:-|\^?["']|[a-z][a-z0-9+.-]*:\/\/|\$?\{|localhost\b|[\w-]+(?:\.[\w-]+)+(?!\S*[$#>]\s))/i.test(
      rest
    )
  )
    return rest;
  const later = CURL_LATER.exec(lineAt(rest, 0))?.[0];
  if (later && !later.includes("://")) return after(later.length);
  // A line of text above the command ("Create a user:").
  const [first] = findCommands(rest);
  return first?.curl && first.start > 0 && !rest.slice(0, first.start).includes("://")
    ? commandText(rest.slice(first.start, first.end))
    : null;
}

/** The program a text starts with, for the message that it isn't curl. Empty when it is not a plain name. */
export const firstWord = (text: string): string =>
  /^[$>%#!\s]*([\w.-]{1,30})(?=[\s(:]|$)/.exec(text.trim())?.[1] ?? "";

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
      if (
        /[\\^`]\r?\n\s*-{1,2}[A-Za-z]/.test(inside) ||
        /\s-{1,2}[A-Za-z][\w-]*[ =]?\^?$/.test(inside)
      )
        break;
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
