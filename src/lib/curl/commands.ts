/**
 * What stands around a curl command in a paste: a shell prompt, comments, `sudo`, and other commands. Finds the
 * commands in a text, so several pasted in one box ("Copy all as cURL" in the browser's network panel) become one
 * request each instead of one wrong request.
 */
import { isCmdStyle } from "@/lib/curl/tokenizer";

/** Characters without a width, which pages and chats leave in copied text. */
const BLANK = String.raw`[ \t\u200B-\u200D\u2060\uFEFF]`;
/** `curl`, by name, by path or as curl.exe, with a space, a line break or the end after it. */
const CURL_WORD =
  /(?:"(?:[^"\n]*[\\/])?curl(?:\.exe)?"|(?:[^\s"'=]*[\\/])?curl(?:\.exe)?)(?=[\s^`\\]|$)/iy;
/** What may stand before the command word itself: sudo -u app, env A=b, TOKEN="x", timeout 5. One step at a time. */
const PREFIX_STEP =
  /(?:sudo|env|time|command|exec|nohup|export)[ \t]+|timeout[ \t]+\S+[ \t]+|[A-Za-z_]\w*=(?:"[^"\n]*"|'[^'\n]*'|[^\s"';]*)(?:[ \t]*;[ \t]*|[ \t]+)/iy;
/** An option of sudo or env, with its value. */
const PREFIX_OPTION =
  /-{1,2}\w[\w-]*(?:[ \t]+(?!curl|-)[\w.-]+(?=[ \t]+(?:-|curl|[A-Za-z_]\w*=)))?[ \t]+/iy;
/** A list number, a bullet or a label ("Request:") before a command in notes. */
const LABEL = /^(?:\d{1,3}[.)][ \t]+|[-*•][ \t]+|[A-Z][\w ]{0,40}:[ \t]+)/i;
/** Where a shell prompt can end: `$`, `# `, `me@host:~$`, `[me@host dir]$`, `C:\me>`, `PS C:\me>`, `❯`, `➜  ~`. */
const PROMPT_END = /^[$>%!][ \t]*|^#[ \t]+|[$#%❯➜»✗][ \t]+|>[ \t]*|(?<=^[❯➜»].{0,60})[ \t]+/g;
/** curl further on in a line, behind another program that runs it (`docker run --rm curlimages/curl`, `T=$(curl`). */
const CURL_LATER = /^(?:\w+="?\$\(|[^\n"']*?(?:^|[\s"'/\\(`]))curl(?:\.exe)?"?(?=[\s^`\\]|$)/i;
/** What a command has and a sentence about curl does not: an address or an option. */
const HAS_REQUEST = /:\/\/|\blocalhost\b|[ \t]-{1,2}[A-Za-z]|\w\.\w{2,}|[ \t]\S*\$\{?\w/;
const PS_WORD =
  /^[ \t\u200B-\u200D\u2060\uFEFF]*(?:PS[^\n>"']{0,120}>[ \t]*|>[ \t]*)?(?:\$[\w:]+[ \t]*=[ \t]*)?(?:Invoke-WebRequest|Invoke-RestMethod|iwr|irm)(?![\w-])/i;
const PS_LINE = new RegExp(PS_WORD.source, "im");
/** Programs that also call an address, which this app does not read. */
const OTHER_PROGRAM =
  /^(?:[$>#%][ \t]*)?(?:wget|httpie|https?|xh|aria2c|fetch|axios)(?:\.exe)?(?=[\s(.]|$)/i;
/** A quoted value that ends in the middle of a curl line, just before a quote: `...⏎curl -X POST `. */
const SWALLOWED_COMMAND = /\n[ \t]*curl(?:\.exe)?(?:[ \t][^\n]*)?[ \t]\^?$/i;
/** A comment, the fence of a code block, or a rule. `# curl` is a root prompt, `#curl` a command commented out. */
const COMMENT_LINE = /^(?:#|::|rem[ \t]|```|---)/i;
/** A heading such as "cURL commands:". */
const HEADING_LINE = /^curl(?:[ \t]+[a-z][\w-]*)+:[ \t\r]*$/i;
/** Lines that are no command: these, a bullet, the frame of a script (then, fi, done), or a variable set for the commands below. */
const NOTE_LINES = [
  COMMENT_LINE,
  HEADING_LINE,
  /^[-*•][ \t]/,
  /^(?:then|else|fi|do|done|esac|\})[ \t;\r]*$/,
  /^(?:export[ \t]+|set[ \t]+)?[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"'()]*);?[ \t\r]*$/,
];
/** A line that starts with words, which no part of a command does: "Then delete it:". */
const PROSE_LINE = /^(?!localhost\b)[A-Za-z][\w']*(?:[ \t,]|:(?:[ \t\r]|$))|^\w+'\w+[ \t\r]*$/;

/** No prompt and no assignment is longer; a body on one line can be megabytes. */
const LEAD_LIMIT = 4000;

const LEADING_BLANK = new RegExp(`^${BLANK}*`);
const IS_BLANK = new RegExp(`${BLANK}|\\r`);

/** The text of the line at `pos`, without its line break, as far as a command word can be. */
const lineAt = (text: string, pos: number): string => {
  const end = text.indexOf("\n", pos);
  return text.slice(pos, Math.min(end < 0 ? text.length : end, pos + LEAD_LIMIT));
};
const lineEnd = (text: string, pos: number): number => {
  const end = text.indexOf("\n", pos);
  return end < 0 ? text.length : end;
};

const isNote = (line: string): boolean => NOTE_LINES.some((note) => note.test(line));

/** The index after `curl` when the words at `pos` run it, prefixes read first; else 0. */
function curlWordEnd(line: string, pos: number): number {
  for (let at = pos; ;) {
    CURL_WORD.lastIndex = at;
    if (CURL_WORD.test(line)) return CURL_WORD.lastIndex;
    const step = line[at] === "-" && at > pos ? PREFIX_OPTION : PREFIX_STEP;
    step.lastIndex = at;
    if (!step.test(line)) return 0;
    at = step.lastIndex;
  }
}

/** The length of what comes before curl's first argument, when a curl command starts at `pos`; else 0. */
function curlAt(text: string, pos: number): number {
  const line = lineAt(text, pos);
  if (!/curl/i.test(line) || OTHER_PROGRAM.test(line) || HEADING_LINE.test(line)) return 0;
  // A plain command first, so a later "# curl" or "> curl" on its line is not read as a prompt.
  const plain = curlWordEnd(line, 0);
  if (plain) return plain;
  const label = LABEL.exec(line)?.[0].length ?? 0;
  const labelled = label && curlWordEnd(line, label);
  if (labelled) return labelled;
  // A prompt holds no quote and no address.
  const prompt = /^[^\n"'`]{0,124}/.exec(line)![0].split("://")[0]!;
  for (const end of prompt.matchAll(PROMPT_END)) {
    const length = curlWordEnd(line, end.index + end[0].length);
    if (length) return length;
  }
  return 0;
}

/** The same for a command that another program or a line of a script runs: `docker run --rm curlimages/curl -s ...`. */
function curlLaterAt(text: string, pos: number): number {
  const line = lineAt(text, pos);
  if (/^-\S|^["']/.test(line) || COMMENT_LINE.test(line)) return 0;
  const lead = CURL_LATER.exec(line)?.[0] ?? "";
  return lead && !lead.includes("://") && HAS_REQUEST.test(line.slice(lead.length))
    ? lead.length
    : 0;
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
    // cmd.exe: the caret escapes the character after it, so ^" is a quote, ^\^" an escaped one and ^\^\ a backslash.
    if (cmd && text.startsWith("^\\^\\", i)) {
      i += 3;
      continue;
    }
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
    const at = nl + 1 + LEADING_BLANK.exec(lineAt(text, nl + 1))![0].length;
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

/**
 * Where each command starts, reading quotes and line continuations as the shell does. A text whose quotes all close
 * is taken at its word. Only when one is missing does a line that starts with curl end the value it stands in.
 */
const findCommands = (text: string): Piece[] => scan(text, false) ?? scan(text, true)!;

function scan(text: string, quoteMissing: boolean): Piece[] | null {
  const cmd = isCmdStyle(text);
  const pieces: Piece[] = [];
  let pos = 0;
  // Where a command can start: "line" at the start of a line, "same" after ; & | on the same one.
  let fresh: "line" | "same" | null = "line";
  while (pos < text.length) {
    const ch = text[pos]!;
    if (IS_BLANK.test(ch)) {
      pos++;
      continue;
    }
    const last = pieces[pieces.length - 1];
    if (fresh) {
      const line = lineAt(text, pos);
      const length = curlAt(text, pos) || (fresh === "line" ? curlLaterAt(text, pos) : 0);
      if (length) {
        pieces.push({ start: pos, curl: true });
        pos += length;
        fresh = null;
        continue;
      }
      if (OTHER_PROGRAM.test(line) || PS_WORD.test(line)) {
        pieces.push({ start: pos, curl: false });
        pos = lineEnd(text, pos);
        // A PowerShell command goes on: its quotes and line ends are read below.
        fresh = null;
        continue;
      }
      if (fresh === "line" && (isNote(line) || PROSE_LINE.test(line))) {
        if (last && last.end === undefined) last.end = pos;
        pos = lineEnd(text, pos);
        continue;
      }
      // The arguments of a command, pasted without "curl", above the first one.
      if (!last && /:\/\/|^localhost\b/.test(line)) {
        pieces.push({ start: pos, curl: false });
        fresh = null;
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
      if (end < 0 && !quoteMissing) return null;
      // ...⏎curl -X POST 'https://b: what follows the quote that closes is the start of the next command's value.
      const swallowed =
        !goesOn &&
        (quoteMissing || /[^\s"'$;&|)]/.test(text[end] ?? " ")) &&
        SWALLOWED_COMMAND.test(text.slice(pos + 1, end - 1));
      if (end < 0 || swallowed) {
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
function trimEnd(command: string): string {
  let end = command.length;
  while (end > 0 && /[\s;&|]/.test(command[end - 1]!)) end--;
  return command.slice(0, end);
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
  let rest = text.trim().replace(LEADING_BLANK, "");
  while (isNote(lineAt(rest, 0)) && !curlAt(rest, 0) && rest.includes("\n"))
    rest = rest
      .slice(rest.indexOf("\n") + 1)
      .trimStart()
      .replace(LEADING_BLANK, "");
  // The arguments, with a plain space where a page put a no-break one.
  const after = (length: number) => `curl${rest.slice(length).replace(/^\u00a0+/, " ")}`;
  const length = curlAt(rest, 0);
  if (length) return after(length);
  // PowerShell's own command, unless it only stands in the body of a curl command further down.
  if (PS_LINE.test(text) && !findCommands(rest)[0]?.curl) return text;
  if (OTHER_PROGRAM.test(rest)) return null;
  // An address or an option first: the arguments of a command, pasted without "curl".
  if (
    /^(?:-|\^?["']|[a-z][a-z0-9+.-]*:\/\/|\$?\{|localhost\b|[\w-]+(?:\.[\w-]+)+(?!\S*[$#>]\s))/i.test(
      rest
    )
  )
    return rest;
  const later = CURL_LATER.exec(lineAt(rest, 0))?.[0];
  if (later && !later.includes("://")) {
    // if curl ...; then, and $(curl ...), (curl ...) and `curl ...` without the bracket that closes it.
    rest = rest.replace(/;[ \t]*(?:then|do)?\s*$/, "");
    if (/[(`]curl(?:\.exe)?$/i.test(later)) rest = rest.replace(/[)`]"?[\s;]*$/, "");
    return after(later.length);
  }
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
