/** How curl writes and reads one `-F name=value` field. */

/** Where a modifier starts after the value: `;type=text/html`. */
export const FORM_MODIFIERS = /;[ \t]*(?=(?:type|filename|headers|encoder)=)/;

/**
 * Splits a -F value as curl does: `"quoted"` text (with \" and \\ inside) or the text up to the first ";", and what
 * follows it (the modifiers).
 */
export function readFormWord(text: string): { word: string; rest: string; quoted: boolean } {
  const quoted = /^"((?:[^"\\]|\\[\s\S])*)"/.exec(text);
  const from = quoted ? quoted[0].length : 0;
  const semicolon = text.indexOf(";", from);
  const end = semicolon < 0 ? text.length : semicolon;
  return {
    word: quoted ? quoted[1]!.replace(/\\(["\\])/g, "$1") : text.slice(0, end).trimEnd(),
    rest: text.slice(end),
    quoted: !!quoted,
  };
}

const quoteWord = (text: string) => `"${text.replace(/(["\\])/g, "\\$1")}"`;

/** Text that -F would cut, change, or read as a file name or (with "(") as the start of a nested form. */
const changedByForm = (text: string) =>
  /^[@<"(]/.test(text) || text.includes(";") || text !== text.trim();

/**
 * A text field: --form-string takes it as typed. That option has no ;type=, so a field with a type is quoted in -F.
 */
export function textField(
  name: string,
  text: string,
  type?: string
): { field: string; literal: boolean } {
  if (!type) return { field: `${name}=${text}`, literal: changedByForm(text) };
  return {
    field: `${name}=${changedByForm(text) ? quoteWord(text) : text};type=${type}`,
    literal: false,
  };
}

/** A file field (`@path`), or a text field read from a file (`<path`). */
export function fileFieldText(
  name: string,
  path: string,
  type?: string,
  sign: "@" | "<" = "@"
): string {
  const word = /^"|[;,]/.test(path) || path !== path.trim() ? quoteWord(path) : path;
  return `${name}=${sign}${word}${type ? `;type=${type}` : ""}`;
}
