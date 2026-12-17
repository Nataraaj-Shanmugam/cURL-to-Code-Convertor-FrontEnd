/** Java naming and literal helpers shared by the Java emitters (REST Assured, HttpClient, Playwright Java). */

export const JAVA_KEYWORDS: ReadonlySet<string> = new Set([
  "abstract",
  "assert",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "continue",
  "default",
  "do",
  "double",
  "else",
  "enum",
  "extends",
  "final",
  "finally",
  "float",
  "for",
  "goto",
  "if",
  "implements",
  "import",
  "instanceof",
  "int",
  "interface",
  "long",
  "native",
  "new",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "short",
  "static",
  "strictfp",
  "super",
  "switch",
  "synchronized",
  "this",
  "throw",
  "throws",
  "transient",
  "try",
  "void",
  "volatile",
  "while",
  "true",
  "false",
  "null",
]);

/** Case-insensitive, as the 3.0 back end checked (so "Class" is treated as a keyword too). */
export const isJavaKeyword = (name: string): boolean => JAVA_KEYWORDS.has(name.toLowerCase());

/** ASCII letters, digits and underscores only; starts with a letter; keywords get a trailing underscore. */
export function sanitizeJavaName(name: string, isField = true): string {
  let out = name.replace(/[^a-zA-Z0-9_]/g, "");
  if (!out || !/[a-zA-Z]/.test(out[0]!)) out = (isField ? "field" : "Class") + (out || "Name");
  if (isJavaKeyword(out)) out += "_";
  return out;
}

/** A quoted Java string literal. JSON escapes are valid Java escapes. */
export const javaString = (text: string): string => JSON.stringify(text);

/** The inside of a Java string literal. */
export const javaEscape = (text: string): string => (text ? JSON.stringify(text).slice(1, -1) : "");

/** Text for a // comment: no line breaks, so it cannot end the comment early. */
export const commentSafe = (text: string): string => text.replace(/[\r\n\u2028\u2029]+/g, " ");

const isDigit = (ch: string | undefined) => !!ch && /\p{Nd}/u.test(ch);
const isAlpha = (ch: string | undefined) => !!ch && /\p{L}/u.test(ch);
const capitalize = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
const lstripPrefix = (text: string) => text.replace(/^[@_]+/, "");

/** first_name -> firstName; any character that cannot be in an identifier separates words. */
export function toCamelCase(text: string): string {
  const words = lstripPrefix(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (!words.length) return "field";
  return (
    words
      .map((word, idx) => {
        if (idx === 0) return isDigit(word[0]) ? `n${word.toLowerCase()}` : word.toLowerCase();
        return isDigit(word[0]) ? `N${capitalize(word)}` : capitalize(word);
      })
      .join("") || "field"
  );
}

/** user_profile -> UserProfile; inner capitals are kept (userInfo -> UserInfo). */
export function toPascalCase(text: string): string {
  const words = lstripPrefix(text).replace(/[_-]/g, " ").split(/\s+/).filter(Boolean);
  return words
    .map((word) =>
      isDigit(word[0]) ? `N${capitalize(word)}` : word[0]!.toUpperCase() + word.slice(1)
    )
    .join("");
}

/** A class name: separators dropped, a leading digit prefixed, keywords suffixed. */
export function sanitizeClassName(name: string): string {
  let pascal = lstripPrefix(name).replace(/-/g, " ");
  if (pascal && isDigit(pascal[0])) pascal = `Class${pascal}`;
  if (!pascal) return "GeneratedClass";
  return sanitizeJavaName(pascal, false);
}

/** A valid, non-keyword field name for `key`, unique within `used` (which it updates). */
export function fieldIdentifier(key: string, used: Set<string>): string {
  let name = toCamelCase(key);
  if (!(isAlpha(name[0]) || name[0] === "_" || name[0] === "$")) name = `n${name}`;
  if (isJavaKeyword(name)) name += "_";
  let candidate = name;
  for (let n = 2; used.has(candidate); n++) candidate = `${name}${n}`;
  used.add(candidate);
  return candidate;
}

/** API_TOKEN -> apiToken: a local variable name for an environment variable. */
export function envVarLocal(envName: string): string {
  const name = toCamelCase(envName.toLowerCase());
  return isJavaKeyword(name) ? `${name}_` : name;
}
