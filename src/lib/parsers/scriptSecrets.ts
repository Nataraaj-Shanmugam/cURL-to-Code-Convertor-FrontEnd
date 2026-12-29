/**
 * A Postman script kept as a comment, without the secrets written in it. Scripts hold them in more ways than a cURL
 * does (`expect(x.token).to.eql('…')`, `HmacSHA256(body, '…')`), so near a word that points to a secret every text
 * goes, except the ones that are plainly names.
 */
import { REDACTED_PLACEHOLDER, isSecretHeaderName, redactText } from "@/lib/utils/redaction";

const LITERAL = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;

/** Functions whose arguments are keys. */
const CRYPTO = /hmac|encrypt|decrypt|\bcrypto|sign(?:ature)?\(|\bbtoa\(|\batob\(|jwt/i;

/** Texts that say how, not what: names, formats and messages. */
const HARMLESS =
  /^\s*$|^(?:string|number|boolean|object|array|undefined|null|function|hex|base64|utf-?8|latin1|sha-?\d+|hs\d+|md5|(?:bearer|basic|token|digest)\s*)$|^\{\{[^{}]+\}\}$|^[a-z]+\/[\w.+-]+$/i;

const HEADER_KEY = "\u0001name";

const words = (text: string): string[] => text.match(/[A-Za-z_$][\w$-]*/g) ?? [];

/** `to.have.keys("a")` and `Object.keys(x)` are about field names. */
const pointsToSecret = (line: string): boolean =>
  CRYPTO.test(line) || words(line.replace(/\.keys?\(/g, "(")).some((w) => isSecretHeaderName(w));

const isName = (text: string): boolean =>
  (/^[\w.$-]+$/.test(text) && isSecretHeaderName(text)) ||
  // A header: X-Trace-Id.
  /^[A-Za-z]+(?:-[A-Za-z]+)+$/.test(text);

const quote = (literal: string, put: string) => literal[0] + put + literal[literal.length - 1];

/** Lines that name a secret, with their neighbours and the short statement they are part of. */
function spread(lines: readonly string[]): boolean[] {
  const named = lines.map(pointsToSecret);
  const out = [...named];
  const filled = lines.flatMap((line, i) => (line.trim() ? [i] : []));
  filled.forEach((at, i) => {
    if (named[filled[i - 1]!] || named[filled[i + 1]!]) out[at] = true;
  });
  let start = -1;
  let depth = 0;
  lines.forEach((line, i) => {
    const bare = line.replace(LITERAL, "");
    const before = depth;
    depth += (bare.match(/[([{]/g) ?? []).length - (bare.match(/[)\]}]/g) ?? []).length;
    if (before <= 0 && depth > 0) start = i;
    if (before > 0 && depth <= 0 && start >= 0) {
      if (i - start < 8 && named.slice(start, i + 1).some(Boolean)) out.fill(true, start, i + 1);
      start = -1;
      depth = 0;
    }
  });
  return out;
}

export function redactScript(code: string): string {
  const taken = new Set<string>();
  const all = code.split("\n");
  // A script that signs or encrypts can keep its key in any of its texts, however far from the call.
  const signs = CRYPTO.test(code);
  const near = spread(all);
  const lines = all
    .map((line, n) => {
      if (!signs && !near[n]) return line;
      return line
        .replace(LITERAL, (literal, at: number) => {
          const text = literal.slice(1, -1);
          const title = /(?:\btest\(|\btests\[|\bit\(|\bdescribe\()\s*$/.test(line.slice(0, at));
          if (title || HARMLESS.test(text) || isName(text)) return literal;
          taken.add(text);
          return quote(literal, REDACTED_PLACEHOLDER);
        })
        .replace(/(\/\/|\/\*|^\s*\*)(.*)$/, (_, open: string, note: string) => {
          const clean = note.replace(
            /([\w$-]+)(\s*(?::|=|\bis\b)\s*)([^\s"'`,;*]+)/g,
            (whole, name: string, sep: string) =>
              isSecretHeaderName(name) ? name + sep + REDACTED_PLACEHOLDER : whole
          );
          return open + clean;
        });
    })
    .join("\n");
  // The same text elsewhere in the script.
  const clean = [...taken]
    .filter((t) => t.length >= 6)
    .reduce((out, t) => out.split(t).join(REDACTED_PLACEHOLDER), lines);
  // `key: "X-Api-Key"` is the name of a header, not a key.
  return redactText(clean.replace(/\bkey(?=\s*:\s*["'][A-Za-z-]+["'])/g, HEADER_KEY))
    .split(HEADER_KEY)
    .join("key");
}
