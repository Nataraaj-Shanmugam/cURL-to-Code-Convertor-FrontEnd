/**
 * What stands around a curl command in a paste: a shell prompt, comments, `sudo`, and other commands. Finds the
 * commands in a text, so several pasted in one box ("Copy all as cURL" in the browser's network panel) become one
 * request each instead of one wrong request.
 */
import { isCmdStyle } from "@/lib/curl/cmdStyle";

/** Characters without a width, which pages and chats leave in copied text. */
const BLANK = String.raw`[ \t\u200B-\u200D\u2060\uFEFF]`;
/** `curl`, by name, by path or as curl.exe, with a space, a line break or the end after it.
 *  Also as a container image (curlimages/curl:8.1). */
const CURL_WORD =
  /(?:"(?:[^"\n]*[\\/])?curl(?:\.exe)?"|[^\s"'=]*\/curl:[\w.-]+|(?:[^\s"'=]*[\\/])?curl(?:\.exe)?)(?=[\s^`\\]|$)/iy;
/** What may stand before the command word itself: sudo -u app, env A=b, TOKEN="x", timeout 5. One step at a time. */
const PREFIX_STEP =
  /(?:sudo|env|time|command|exec|nohup|export)[ \t]+|timeout[ \t]+\S+[ \t]+|[A-Za-z_]\w*=(?!\$\()(?:"[^"\n]*"|'[^'\n]*'|[^\s"';]*)(?:[ \t]*;[ \t]*|[ \t]+)/iy;
/** An option of sudo or env, with its value. */
const PREFIX_OPTION =
  /-{1,2}\w[\w-]*(?:[ \t]+(?!curl|-)[\w.-]+(?=[ \t]+(?:-|curl|[A-Za-z_]\w*=)))?[ \t]+/iy;
/** A list number, a bullet or a label ("Request:") before a command in notes. */
const LABEL = /^(?:\d{1,3}[.)][ \t]+|#\d{1,3}[ \t]+|[-*•][ \t]+|[A-Z][\w ]{0,40}:[ \t]+)/i;
/** Where a shell prompt can end: `$`, `# `, `me@host:~$`, `[me@host dir]$`, `C:\me>`, `PS C:\me>`, `❯`, `➜  ~`. */
const PROMPT_END = /^[$>%!@][ \t]*|^#[ \t]+|[$#%❯➜»✗][ \t]+|>[ \t]*|(?<=^[❯➜»].{0,60})[ \t]+/g;
const ADDRESS = String.raw`(?:[a-z][a-z0-9+.-]*:\/\/|localhost\b|\$\{?\w|\{\{|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?=[\s/:?"'^]|$)|\d+(?:\.\d+){3})`;
/** What a command has after `curl` and a sentence about curl does not: an address, or an option and an address. */
const RUNS = new RegExp(
  String.raw`^(?:\s+--(?=\s))?\s+(?:["'^]*${ADDRESS}|-{1,2}[A-Za-z#:](?:.*[\s"'=]${ADDRESS}|.*(?:[\\^]|\s\`)\s*$))|^\s*[\\^]\s*$`,
  "i"
);
/** curl anywhere in a line, quoted parts included. */
const CURL_MENTION = /(?:^|[\s"'`(/\\|;&])curl(?:\.exe)?(?=\s)/gi;
const PS_WORD =
  /^[ \t\u200B-\u200D\u2060\uFEFF]*(?:PS[^\n>"']{0,120}>[ \t]*|>[ \t]*)?(?:\$[\w:]+[ \t]*=[ \t]*)?(?:Invoke-WebRequest|Invoke-RestMethod|iwr|irm)(?![\w-])/i;
const PS_LINE = new RegExp(PS_WORD.source, "im");
/** Programs that also call an address, which this app does not read. */
const OTHER_PROGRAM =
  /^(?:[$>#%][ \t]*)?(?:(?:wget|httpie|xh|aria2c|fetch|axios)(?:\.exe)?(?=[\s(.]|$)|https?(?=[ \t]+(?:-|[a-z]+[ \t]+)?\S*[.:/]\S))/i;
/** A quoted value that ends in the middle of a curl line, just before a quote: `...⏎curl -X POST `. */
const SWALLOWED_COMMAND = /\n[ \t]*curl(?:\.exe)?(?:[ \t][^\n]*)?[ \t]\^?$/i;
/** A comment, the fence of a code block, or a rule. `# curl` is a root prompt, `#curl` a command commented out. */
const COMMENT_LINE = /^(?:#|::|rem[ \t]|```[\w+-]*[ \t\r]*$|---)/i;
/** A heading such as "cURL commands:". */
const HEADING_LINE = /^curl(?:[ \t]+[a-z][\w-]*)+:[ \t\r]*$/i;
/** Lines that are no command: these, a bullet, the frame of a script (then, fi, done), or a variable set for the commands below. */
const NOTE_LINES = [
  COMMENT_LINE,
  HEADING_LINE,
  /^[-*•][ \t]/,
  /^`[^`]*`[ \t\r.,:;]*$/,
  /^(?:then|else|fi|do|done|esac|\})[ \t;\r]*$/,
  /^(?:export[ \t]+|set[ \t]+)?[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"'()]*);?[ \t\r]*$/,
];
/** A line that starts with words, which no part of a command does: "Then delete it:". */
const PROSE_LINE = /^(?!localhost\b)[A-Za-z][\w']*(?:[ \t,]|:(?:[ \t\r]|$))|^\w+'\w+[ \t\r]*$/;

/** The start of the arguments alone. */
const ARGUMENTS =
  /^(?:-\S|\^?["']|[a-z][a-z0-9+.-]*:\/\/|\$?\{|localhost\b|[\w-]+(?:\.[\w-]+)+(?!\S*[$#>]\s))/i;

/** No prompt and no assignment is longer; a body on one line can be megabytes. */
const LEAD_LIMIT = 4000;

const LEADING_BLANK = new RegExp(`^${BLANK}*`);
const IS_BLANK = new RegExp(`${BLANK}|\\r`);

/** The text of the line at `pos`, without its line break, as far as a command word can be. */
const lineAt = (text: string, pos: number): string => {
  const end = text.indexOf("\n", pos);
  return text.slice(pos, Math.min(end < 0 ? text.length : end, pos + LEAD_LIMIT));
};
/**
 * The same with the lines it goes on in (`docker run \`, `TOKEN=x \`), blanks in place of each line break so every
 * index stays right. A comment does not go on.
 */
const wholeLineAt = (text: string, pos: number): string => {
  const line = lineAt(text, pos);
  if (!/(?:[\\^]|[ \t]`)\r?$/.test(line) || line.startsWith("#")) return line;
  const rest = text
    .slice(pos, pos + LEAD_LIMIT)
    .replace(/(?:[\\^]|(?<=[ \t])`)\r?\n/g, (m) => " ".repeat(m.length));
  const end = rest.indexOf("\n");
  return end < 0 ? rest : rest.slice(0, end);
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
  const line = wholeLineAt(text, pos);
  if (!/curl/i.test(line) || OTHER_PROGRAM.test(line) || HEADING_LINE.test(line)) return 0;
  // A plain command first, so a later "# curl" or "> curl" on its line is not read as a prompt.
  const plain = curlWordEnd(line, 0);
  if (plain) return plain;
  const label = LABEL.exec(line)?.[0].length ?? 0;
  const labelled = label && curlWordEnd(line, label);
  // "Note: curl follows redirects" is a sentence.
  if (labelled && !/^[ \t]+[a-z]+[ \t]+[a-z]+/i.test(line.slice(labelled))) return labelled;
  // A prompt holds no quote and no address.
  const prompt = /^[^\n"'`]{0,124}/.exec(line)![0].split("://")[0]!;
  for (const end of prompt.matchAll(PROMPT_END)) {
    const length = curlWordEnd(line, end.index + end[0].length);
    if (length) return length;
  }
  return 0;
}

interface LaterCurl {
  /** Where the word that runs it starts. */
  start: number;
  /** The index after `curl`. */
  args: number;
  /** The bracket or backtick that ends a command written as $(curl ...), (curl ...) or `curl ...`. */
  closer: string | null;
}

/**
 * The same for a command further on in a line, behind another program or a part of a script that runs it:
 * `docker run --rm curlimages/curl ...`, `echo '{}' | curl ...`, `TOKEN="$(curl ...)"`. Quoted text before it is
 * stepped over.
 */
function curlLaterAt(text: string, pos: number): LaterCurl | null {
  const line = wholeLineAt(text, pos);
  if (!/curl/i.test(line) || COMMENT_LINE.test(line)) return null;
  for (let i = 0; i < line.length; i++) {
    const before = line[i - 1] ?? " ";
    if (/[\s(`|;&!{=]/.test(before)) {
      CURL_WORD.lastIndex = i;
      const word = CURL_WORD.exec(line)?.[0];
      const args = i + (word?.length ?? 0);
      const lead = line.slice(0, i);
      if (
        word &&
        !word.includes("://") &&
        // --image=curlimages/curl, but not name=curl.
        (before !== "=" || word.includes("/")) &&
        (!lead.includes("://") || /[|;&(`]\s*$/.test(lead)) &&
        RUNS.test(line.slice(args))
      )
        return { start: i, args, closer: /\(\s*$/.test(lead) ? ")" : before === "`" ? "`" : null };
    }
    const ch = line[i]!;
    if (ch === "\\") i++;
    else if (ch === '"' || (ch === "'" && !/\w/.test(before))) {
      const end = quoteEnd(line, i, false);
      const inner = ch === '"' ? line.indexOf("$(curl", i) : -1;
      // "$(curl ...)": on to the bracket, which is looked at next.
      if (inner >= 0 && (end < 0 || inner < end)) i = inner + 1;
      else if (end > 0) i = end - 1;
    }
  }
  return null;
}

/** A line that runs curl in a way that is not read, such as sh -c "curl ...". */
const mentionsCommand = (line: string): boolean =>
  !COMMENT_LINE.test(line) &&
  [...line.matchAll(CURL_MENTION)].some((m) => RUNS.test(line.slice(m.index + m[0].length)));

/** Where the quote opened at `pos` ends (the index after it), or -1 when it is never closed. */
export function quoteEnd(text: string, pos: number, cmd: boolean): number {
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

export interface Piece {
  start: number;
  /** Where its arguments start: after `curl`, or where another program's command starts. */
  args: number;
  /** Where its text ends, when notes stand between it and the next command. */
  end?: number;
  curl: boolean;
}

/**
 * Where each command starts, reading quotes and line continuations as the shell does. A text whose quotes all close
 * is taken at its word. Only when one is missing does a line that starts with curl end the value it stands in.
 */
export const findCommands = (text: string): Piece[] => scan(text, false) ?? scan(text, true)!;

function scan(text: string, quoteMissing: boolean): Piece[] | null {
  const cmd = isCmdStyle(text);
  const pieces: Piece[] = [];
  let pos = 0;
  // Where a command can start: "line" at the start of a line, "same" after ; & | on the same one.
  let fresh: "line" | "same" | null = "line";
  // What ends a command in brackets or backticks, and how deep in brackets of its own it is.
  let closer: string | null = null;
  let depth = 0;
  // After that end, up to the next command, nothing is part of one.
  let closed = false;
  const add = (start: number, args: number, curl: boolean, until: string | null = null) => {
    pieces.push({ start, args, curl });
    pos = args;
    fresh = null;
    closer = until;
    closed = false;
  };
  // One in brackets or backticks is cut out of its line; another keeps what runs it in front.
  const addLater = (): boolean => {
    const later = curlLaterAt(text, pos);
    if (!later) return false;
    const last = pieces[pieces.length - 1];
    if (last && last.end === undefined) last.end = pos;
    depth = 0;
    add(pos + (later.closer || closed ? later.start : 0), pos + later.args, true, later.closer);
    return true;
  };
  // A line goes on below only inside a command, and not after a backtick that closes another one in it.
  const goesOnBelow = (mark: string): boolean =>
    pieces.length > 0 &&
    !closed &&
    (mark !== "`" || !text.slice(text.lastIndexOf("\n", pos) + 1, pos).includes("`"));
  while (pos < text.length) {
    const ch = text[pos]!;
    if (IS_BLANK.test(ch)) {
      pos++;
      continue;
    }
    const last = pieces[pieces.length - 1];
    if (fresh) {
      const line = lineAt(text, pos);
      const length = curlAt(text, pos);
      if (length) {
        // (curl a && curl b): both stand in the same brackets.
        if (fresh === "line") closer = null;
        add(pos, pos + length, true, closer);
        continue;
      }
      if (fresh === "line" && /^(?!-\S)[^"']/.test(line) && addLater()) continue;
      if (OTHER_PROGRAM.test(line) || PS_WORD.test(line)) {
        add(pos, pos, false);
        // A PowerShell command goes on: its quotes and line ends are read below.
        pos = lineEnd(text, pos);
        continue;
      }
      // Never dropped as a note: it shows as a command that could not be read.
      if (
        fresh === "line" &&
        /^(?!-\S)[^"']/.test(line) &&
        mentionsCommand(wholeLineAt(text, pos))
      ) {
        add(pos, lineEnd(text, pos), false);
        continue;
      }
      if (fresh === "line" && (isNote(line) || PROSE_LINE.test(line))) {
        if (last && last.end === undefined) last.end = pos;
        pos = lineEnd(text, pos);
        continue;
      }
      // The arguments of a command, pasted without "curl", above the first one.
      if (!last && /:\/\/|^localhost\b/.test(line)) {
        add(pos, pos, false);
        continue;
      }
    }
    if (last && closer && ch === closer && depth === 0) {
      last.end = pos;
      closer = null;
      closed = true;
      pos++;
      // More of them in the line: Run `curl a`, then `curl b`.
      addLater();
      continue;
    }
    if (closer === ")" && (ch === "(" || ch === ")")) depth += ch === "(" ? 1 : -1;
    // More of the command after what looked like a note: then the note is part of it.
    if (last?.end !== undefined && !closed && ch !== "\n") last.end = undefined;
    // Quotes count inside a command only: the apostrophe in "Here's the call:" above one is just text.
    if (last && !closed && (ch === '"' || (ch === "'" && !cmd))) {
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
    } else if (/[\\^`]/.test(ch) && /[\r\n]/.test(text[pos + 1] ?? "") && !goesOnBelow(ch)) {
      pos++;
    } else if (ch === "\\" || ch === "^" || ch === "`") {
      // An escaped character, or a line continuation.
      // After && it keeps the place for a command: curl a && \⏎ curl b.
      if (!/[\r\n]/.test(text[pos + 1] ?? "")) fresh = null;
      if (cmd && ch === "^" && text[pos + 1] === '"') pos += 1;
      else pos += text[pos + 1] === "\r" ? 3 : 2;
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
  while (
    isNote(lineAt(rest, 0)) &&
    !curlAt(rest, 0) &&
    !curlLaterAt(rest, 0) &&
    rest.includes("\n")
  )
    rest = rest
      .slice(rest.indexOf("\n") + 1)
      .trimStart()
      .replace(LEADING_BLANK, "");
  // The arguments, with a plain space where a page put a no-break one.
  const after = (args: string) =>
    `curl${args.replace(/^\u00a0+/, " ").replace(/^\s+--(?=\s)/, "")}`;
  const length = curlAt(rest, 0);
  if (length) return after(rest.slice(length));
  // An address or an option first: the arguments of a command, pasted without "curl".
  if (!PS_LINE.test(rest) && !OTHER_PROGRAM.test(rest) && ARGUMENTS.test(rest)) return rest;
  // Behind another program, or below a line of text ("Create a user:").
  const [first] = findCommands(rest);
  if (first?.curl)
    return after(rest.slice(first.args, first.end)).replace(
      /;[ \t]*(?:then|do|(?:fi|done|\})[ \t;]*)?\s*$/,
      ""
    );
  if (PS_LINE.test(text)) return text;
  // Nothing but a comment: the command in it ("# Usage: curl ...").
  const comment = /^(?:#+|::|rem(?=[ \t]))[ \t]*(?=\S)/i.exec(rest)?.[0];
  return comment && /curl/i.test(rest) ? commandText(rest.slice(comment.length)) : null;
}

/** The program a text starts with, for the message that it isn't curl. Empty when it is not a plain name. */
export const firstWord = (text: string): string =>
  /^[$>%#!\s]*([\w.-]{1,30})(?=[\s(:]|$)/.exec(text.trim())?.[1] ?? "";
