/** Java naming and literal helpers shared by the Java emitters (REST Assured, HttpClient, Playwright Java). */
import type { BodyPiece } from "./bodyText";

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
export const commentSafe = (text: string): string =>
  text.replace(/[\r\n\u2028\u2029]+/g, " ").replace(/\\+(?=u)/g, "$&$&");

const isDigit = (ch: string | undefined) => !!ch && /\p{Nd}/u.test(ch);
const isAlpha = (ch: string | undefined) => !!ch && /\p{L}/u.test(ch);
const capitalize = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
const lstripPrefix = (text: string) => text.replace(/^[@_]+/, "");

const isUpperCase = (w: string) => w === w.toUpperCase();

/** The first word of a field name: userId stays userId, UserId -> userId, URLPath -> urlPath, ID -> id, SKUs -> skus. */
const firstWord = (word: string): string =>
  isUpperCase(word) || /^\p{Lu}+s$/u.test(word)
    ? word.toLowerCase()
    : word.replace(/^\p{Lu}+(?=\p{Lu}\p{Ll})/u, (caps) => caps.toLowerCase());
/**
 * Lowers the capitals a name starts with, also after its first letter (xAxis, x_axis -> xaxis): Jackson reads the
 * getter getXAxis as "xaxis", so a field xAxis would be sent twice.
 */
const lowerStart = (name: string): string =>
  name.replace(/^\p{L}\p{Lu}*/u, (start) => start.toLowerCase());
/** A later word: user_firstName -> userFirstName, USER_ID -> userId. */
const laterWord = (word: string): string =>
  isUpperCase(word) ? capitalize(word) : word.charAt(0).toUpperCase() + word.slice(1);

/** first_name -> firstName; any character that cannot be in an identifier separates words. */
export function toCamelCase(text: string): string {
  const words = lstripPrefix(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (!words.length) return "field";
  return words
    .map((word, idx) => {
      if (idx === 0) return isDigit(word[0]) ? `n${word}` : firstWord(word);
      return isDigit(word[0]) ? `N${laterWord(word)}` : laterWord(word);
    })
    .join("")
    .replace(/^\p{Lu}/u, (first) => first.toLowerCase());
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
  let name = lowerStart(toCamelCase(key));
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

/**
 * Reads a secret: the environment first, then a .env file in the folder the tests run from (Maven and Gradle run
 * them from the project folder). Java 8 compatible, and fully qualified so it needs no imports.
 */
const ENV = [
  "    /**",
  "     * Reads a secret from an environment variable, or from a .env file in the folder the tests run from",
  "     * (copy .env.example to .env and fill it in; keep .env out of version control).",
  "     */",
  "    private static String env(String name) {",
  "        String value = System.getenv(name);",
  "        if (value == null || value.isEmpty()) {",
  "            value = dotEnv().get(name);",
  "        }",
  "        if (value == null || value.isEmpty()) {",
  '            throw new IllegalStateException("Set the " + name + " environment variable or add it to a .env file");',
  "        }",
  "        // A line break at the end comes from the file or command that set it, and no header can carry one.",
  '        return value.replaceAll("[\\\\r\\\\n]+$", "");',
  "    }",
];

const SETTING = [
  "    /** A setting that changes by environment: an environment variable or a line of .env, or else the default. */",
  "    private static String setting(String name, String fallback) {",
  "        String value = System.getenv(name);",
  "        if (value == null || value.isEmpty()) {",
  "            value = dotEnv().get(name);",
  "        }",
  "        return value == null || value.isEmpty() ? fallback : value.trim();",
  "    }",
];

const DOT_ENV = [
  "    private static java.util.Map<String, String> dotEnvValues;",
  "",
  "    /** The NAME=value lines of .env, read once; empty when there is no .env file. */",
  "    private static synchronized java.util.Map<String, String> dotEnv() {",
  "        if (dotEnvValues == null) {",
  "            dotEnvValues = new java.util.HashMap<>();",
  '            java.nio.file.Path file = java.nio.file.Paths.get(".env");',
  "            if (java.nio.file.Files.isRegularFile(file)) {",
  "                try {",
  "                    for (String line : java.nio.file.Files.readAllLines(file, java.nio.charset.StandardCharsets.UTF_8)) {",
  '                        String entry = line.replace("\\uFEFF", "").trim();',
  '                        if (entry.matches("export\\\\s.*")) {',
  "                            entry = entry.substring(7).trim();",
  "                        }",
  "                        int eq = entry.indexOf('=');",
  '                        if (entry.startsWith("#") || eq < 1) {',
  "                            continue;",
  "                        }",
  "                        String value = entry.substring(eq + 1).trim();",
  "                        // \"quoted\" or 'quoted' (an optional # comment after it), else up to a # comment",
  "                        java.util.regex.Matcher quoted = java.util.regex.Pattern",
  '                                .compile("^([\\"\'])(.*?)\\\\1(\\\\s+#.*)?$").matcher(value);',
  '                        value = quoted.matches() ? quoted.group(2) : value.replaceAll("(^|\\\\s+)#.*$", "");',
  "                        dotEnvValues.put(entry.substring(0, eq).trim(), value);",
  "                    }",
  "                } catch (java.io.IOException e) {",
  '                    throw new IllegalStateException("Could not read .env", e);',
  "                }",
  "            }",
  "        }",
  "        return dotEnvValues;",
  "    }",
];

const JSON_TEXT = [
  "    /** A value inside a JSON string, with its quotes and line breaks escaped. */",
  "    private static String jsonText(String value) {",
  "        StringBuilder out = new StringBuilder();",
  "        for (char c : value.toCharArray()) {",
  "            if (c == '\"' || c == '\\\\') {",
  "                out.append('\\\\').append(c);",
  "            } else if (c < ' ') {",
  '                out.append(String.format("\\\\u%04x", (int) c));',
  "            } else {",
  "                out.append(c);",
  "            }",
  "        }",
  "        return out.toString();",
  "    }",
];

const FORM_TEXT = [
  "    /** A value of a form body, encoded. */",
  "    private static String formText(String value) {",
  "        try {",
  '            return java.net.URLEncoder.encode(value, "UTF-8");',
  "        } catch (java.io.UnsupportedEncodingException e) {",
  "            throw new IllegalStateException(e);",
  "        }",
  "    }",
];

const XML_TEXT = [
  "    /** A value inside an XML element or attribute, escaped. */",
  "    private static String xmlText(String value) {",
  '        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\\"", "&quot;");',
  "    }",
];

const HELPERS: Array<[RegExp, string[]]> = [
  [/\benv\("/, ENV],
  [/\bsetting\("/, SETTING],
  [/\b(?:env|setting)\("/, DOT_ENV],
  [/\bjsonText\(/, JSON_TEXT],
  [/\bformText\(/, FORM_TEXT],
  [/\bxmlText\(/, XML_TEXT],
];

const STRING = /"(?:\\.|[^"\\])*"/g;

/** The helper methods that `code` (methods of one class) calls, each after an empty line. */
export function javaHelpers(code: string): string[] {
  // A call reads env("NAME"), so the text of every string is dropped but its quotes stay.
  const calls = code.replace(STRING, '""');
  return HELPERS.flatMap(([used, lines]) => (used.test(calls) ? ["", ...lines] : []));
}

/** Everything a class with secrets needs to read them: env() and .env. */
export const JAVA_ENV_HELPER = [...ENV, "", ...DOT_ENV];

/** A Java expression for a body's text with a value put in at each hole. */
export function javaPieces<V>(
  pieces: ReadonlyArray<BodyPiece<V>>,
  text: (literal: string) => string,
  value: (v: V) => string
): string {
  return pieces
    .map((p) =>
      typeof p === "string"
        ? text(p)
        : p.encoding === "raw"
          ? value(p.value)
          : `${p.encoding}Text(${value(p.value)})`
    )
    .join(" + ");
}
