/**
 * Shell-accurate tokenizer for cURL commands copied from bash/zsh, Windows cmd (Chrome "Copy as cURL (cmd)") and
 * PowerShell. A port of the 3.0 back end's ImprovedCurlTokenizer, so commands tokenize exactly as they did there.
 *
 * A token is a shell word: adjacent quoted and unquoted segments are joined ('it'\''s' -> it's).
 *  - '...'   literal, no escapes (POSIX)
 *  - "..."   POSIX: \\ \" \$ \` are decoded and backslash + newline is removed; any other backslash is kept, so
 *            "a\nb" stays a backslash and an n, as bash passes it to curl. PowerShell `" is an escaped quote.
 *            In Windows cmd input only \\ and \" are decoded, undoing Chrome's "Copy as cURL (cmd)" escaping.
 *  - $'...'  bash ANSI-C quoting (\n, \t, \xHH, \uHHHH, \', ...)
 *  - unquoted: backslash escapes whitespace and quotes; backslash/backtick + newline is a line continuation
 * Windows cmd input (^" quoting, ^ escapes, ^ + newline continuations) is un-escaped first, after which single quotes
 * and $ are ordinary characters. An unclosed quote throws a TokenizeError.
 */

export class TokenizeError extends Error {}

const CMD_STYLE = /[ \t]\^(?:"|\r?\n)/;
const CMD_ESCAPE = /\^(\r?\n(?:\r?\n)?|.?)/gs;
const WS_RUN = /(?:[ \t\n\r]|\\\r?\n|`(?=\r?\n))+/y;
const DQ_BODY = /[^"\\`]*(?:[\\`].[^"\\`]*)*/sy;
const DQ_BODY_CMD = /[^"\\]*(?:\\.[^"\\]*)*/sy;
const ANSI_BODY = /[^'\\]*(?:\\.[^'\\]*)*/sy;
const PLAIN_RUN = /[^ \t\n\r'"\\$`]+/y;
const PLAIN_RUN_CMD = /[^ \t\n\r"\\]+/y;

function stickyMatch(re: RegExp, text: string, pos: number): RegExpExecArray | null {
  re.lastIndex = pos;
  return re.exec(text);
}

/** Undo cmd.exe escaping: '^' + newline continues the line (a newline inside a value is '^' + two newlines). */
function unescapeCmd(command: string): string {
  return command.replace(CMD_ESCAPE, (_m, esc: string) => {
    if (esc.startsWith("\r") || esc.startsWith("\n")) return (esc.match(/\n/g) ?? []).length === 2 ? "\n" : " ";
    return esc;
  });
}

const ESCAPE_TABLE = (quote: string): Record<string, string> => ({ "\\": "\\", [quote]: quote, $: "$", "`": "`", "\n": "" });

/**
 * Decodes a double-quoted body as POSIX shells do: \\, \<quote>, \$ and \` lose their backslash and backslash +
 * newline is removed (also PowerShell `<quote>), left to right; any other backslash or backtick stays.
 */
export function decodeEscapes(body: string, quote: string): string {
  if (!body.includes("\\") && !body.includes("`")) return body;
  const table = ESCAPE_TABLE(quote);
  const withBacktick = body.includes("`");
  return body.replace(/\\(\r?\n|.)|`(.)/gs, (m, bs?: string, bt?: string) => {
    if (bs !== undefined) return table[bs === "\r\n" ? "\n" : bs] ?? m;
    return withBacktick && bt === quote ? quote : m;
  });
}

/**
 * A double-quoted body in Windows cmd input. Chrome's "Copy as cURL (cmd)" doubles every backslash and escapes every
 * quote with one, so \\ and \" are decoded and any other backslash (a hand-typed C:\path) is kept.
 */
function decodeCmdQuoted(body: string): string {
  if (!body.includes("\\")) return body;
  return body.replace(/\\([\\"])/g, "$1");
}

const ANSI_C_ESCAPE = /\\(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|[0-7]{1,3}|c.|.)/gs;
const ANSI_C_SIMPLE: Record<string, string> = {
  a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v",
  "\\": "\\", "'": "'", '"': '"', "?": "?",
};

function decodeBytes(bytes: number[]): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return String.fromCharCode(...bytes); // latin-1
  }
}

export function wellFormed(text: string): string {
  // Lone surrogates become U+FFFD, as the back end's UTF-16 round trip did.
  return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
}

/**
 * Decodes the escapes of a bash $'...' string. \xHH / octal escapes are bytes: consecutive ones are decoded as
 * UTF-8 when valid, otherwise as code points (Chrome writes \xe9 for 'é'). \uHHHH surrogate pairs are joined.
 */
export function decodeAnsiC(body: string): string {
  if (!body.includes("\\")) return body;
  let out = "";
  let pending: number[] = [];
  const flush = () => {
    if (pending.length) out += decodeBytes(pending);
    pending = [];
  };
  let pos = 0;
  for (const m of body.matchAll(ANSI_C_ESCAPE)) {
    const start = m.index ?? 0;
    if (start > pos) {
      flush();
      out += body.slice(pos, start);
    }
    pos = start + m[0].length;
    const esc = m[1]!;
    const head = esc[0]!;
    if (head === "x" && esc.length > 1) {
      pending.push(parseInt(esc.slice(1), 16));
      continue;
    }
    if ("01234567".includes(head)) {
      pending.push(parseInt(esc, 8) & 0xff);
      continue;
    }
    flush();
    if ((head === "u" || head === "U") && esc.length > 1) {
      out += String.fromCodePoint(Math.min(parseInt(esc.slice(1), 16), 0x10ffff));
    } else if (head === "c" && esc.length === 2) {
      out += String.fromCharCode(esc.charCodeAt(1) & 0x1f);
    } else {
      out += ANSI_C_SIMPLE[esc] ?? `\\${esc}`;
    }
  }
  flush();
  out += body.slice(pos);
  return wellFormed(out);
}

/** Whether a command is written for Windows cmd (^" quotes, ^ at a line's end). */
export const isCmdStyle = (command: string): boolean =>
  (command.includes('^"') || command.includes("^\n") || command.includes("^\r")) &&
  (command.startsWith('^"') || CMD_STYLE.test(command));

export function tokenizeCurl(input: string): string[] {
  let command = input.trim();
  const cmdMode = isCmdStyle(command);

  const lowered = command.slice(0, 8).toLowerCase();
  if (lowered.startsWith("curl.exe")) command = command.slice(8).trim();
  else if (lowered.startsWith("curl")) command = command.slice(4).trim();
  if (cmdMode) command = unescapeCmd(command);

  const length = command.length;
  const plain = cmdMode ? PLAIN_RUN_CMD : PLAIN_RUN;
  const tokens: string[] = [];
  let pos = 0;

  const readQuoted = (quote: string): string => {
    const start = pos + 1;
    if (quote === "'") {
      const end = command.indexOf("'", start);
      if (end < 0) throw new TokenizeError(`Unclosed single quote starting at position ${pos}`);
      pos = end + 1;
      return command.slice(start, end);
    }
    const end = start + stickyMatch(cmdMode ? DQ_BODY_CMD : DQ_BODY, command, start)![0].length;
    if (end >= length || command[end] !== '"') throw new TokenizeError(`Unclosed double quote starting at position ${pos}`);
    pos = end + 1;
    const body = command.slice(start, end);
    return cmdMode ? decodeCmdQuoted(body) : decodeEscapes(body, '"');
  };

  const readAnsiC = (): string => {
    const start = pos + 1;
    const end = start + stickyMatch(ANSI_BODY, command, start)![0].length;
    if (end >= length) throw new TokenizeError(`Unclosed $'...' quote starting at position ${pos - 1}`);
    pos = end + 1;
    return decodeAnsiC(command.slice(start, end));
  };

  const readBackslash = (): string => {
    const next = command.slice(pos + 1, pos + 2);
    if (next === "\n" || next === "\r") {
      pos += command.startsWith("\r\n", pos + 1) ? 3 : 2;
      return "";
    }
    if (next && " \t'\"".includes(next)) {
      pos += 2;
      return next;
    }
    pos += 1;
    return "\\";
  };

  const readToken = (): string => {
    let token = "";
    while (pos < length) {
      const ch = command[pos]!;
      if (" \t\n\r".includes(ch)) break;
      const m = stickyMatch(plain, command, pos);
      if (m) {
        token += m[0];
        pos += m[0].length;
      } else if (ch === '"' || ch === "'") {
        token += readQuoted(ch);
      } else if (ch === "$") {
        const next = command.slice(pos + 1, pos + 2);
        if (next === "'") {
          pos += 1;
          token += readAnsiC();
        } else if (next === '"') {
          pos += 1; // $"..." (locale string) reads like "..."
        } else {
          token += "$";
          pos += 1;
        }
      } else if (ch === "`") {
        if (command.startsWith("\n", pos + 1) || command.startsWith("\r\n", pos + 1)) break; // PowerShell continuation
        token += "`";
        pos += 1;
      } else {
        token += readBackslash();
      }
    }
    return token;
  };

  while (pos < length) {
    const ws = stickyMatch(WS_RUN, command, pos);
    if (ws) pos += ws[0].length;
    if (pos >= length) break;
    tokens.push(readToken());
  }
  return tokens;
}
