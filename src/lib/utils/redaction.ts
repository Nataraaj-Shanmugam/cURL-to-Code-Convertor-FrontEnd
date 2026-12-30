/**
 * Secret redaction for cURL requests, parsed requests and generated code.
 *
 * Everything here is pure: inputs are never mutated and nothing touches storage or the DOM.
 *
 * What counts as a secret:
 *  - values of the Authorization, Proxy-Authorization, Cookie and Set-Cookie headers;
 *  - values of headers, query parameters, form fields and JSON body keys whose NAME matches
 *    SECRET_NAME_PATTERN (token, key, secret, password, session, auth, ...);
 *  - basic-auth credentials (`-u user:pass`, `auth_config`), proxy credentials, URL userinfo;
 *  - cookie values whose name is secret or session-like (`sid`) or whose value looks like an opaque id
 *    (settings such as `theme=dark` stay visible);
 *  - provider keys with a fixed prefix (sk_live_, ghp_, AKIA..., xoxb-, glpat-, AIza...) and webhook URLs;
 *  - every value nested under a secret-named key (`{"auth": {"p": "..."}}`);
 *  - JWT-shaped values (`eyJ...`) under any name, anywhere;
 *  - secret-named parameters in a URL query string or #fragment (`#access_token=...`);
 *  - payment data: card numbers, CVV/CVC, PAN, account numbers, IBAN, SSN (by name);
 *  - text of XML elements with a secret name (`<password>...</password>`);
 *  - the password part of a client certificate (`-E cert.pem:password`).
 *
 * The name test is a substring match, so it over-redacts on purpose (`author`, `monkey`, ...).
 * A masked harmless value costs the user one click; a leaked credential costs much more.
 */
import { findCommands } from "@/lib/curl/commands";
import type { ParsedCurl } from "@/types/curl";

/** Stored in place of a secret. Persisted/attached data uses this, so restored fields can be detected. */
export const REDACTED_PLACEHOLDER = "[REDACTED]";

/** Shown in place of a secret on screen while its value is hidden. */
export const MASK = "••••••••";

/** Header, query, form and body-key names that hold secrets. Case-insensitive substring test. */
export const SECRET_NAME_PATTERN =
  /token|key|secret|passw(?:or)?d|passphrase|passcode|pwd|session|auth|credential|bearer|jwt|signature|hmac|csrf|xsrf|verifier|cvv|cvc|(?:card|account|acct).?(?:num|no(?![a-z]))/i;

/**
 * Short secret words that would over-match as substrings (`shipping`, `design`, `compass`, `footprint`):
 * matched as whole words of the name instead (`X-Pass`, `user_pin`, `otpCode`, `?sig=`).
 */
const SECRET_NAME_WORDS = new Set([
  "pass",
  "pin",
  "otp",
  "totp",
  "hotp",
  "mfa",
  "sig",
  "pan",
  "cvn",
  "iban",
  "ssn",
]);

/** Names that contain a secret word but are not secret: the HTTP/2 `:authority` header is the host. */
const NOT_SECRET_NAMES = new Set(["authority", ":authority"]);

/**
 * Words that contain a secret word but mean something else (`authorName`, `keyword`, `monkey`). A name made only of
 * these (plus harmless words) is not secret; `author_token` still is.
 */
const NOT_SECRET_WORDS = new Set([
  "author",
  "authors",
  "authored",
  "authority",
  "keyboard",
  "keyword",
  "keywords",
  "keynote",
  "monkey",
  "donkey",
  "turkey",
  "hockey",
  "jockey",
  "whiskey",
]);

/** Cookie name words that mark a session cookie even without a secret word (`sid`, `PHPSESSID`, `connect.sid`). */
const SESSION_COOKIE_WORDS = new Set(["sid", "ssid", "sess", "sessid"]);

/** Names that are secret only on their own: the OAuth authorization `code` (`?code=...`). */
const SECRET_EXACT_NAMES = new Set(["code"]);

/**
 * Values that are credentials whatever name they sit under: a JSON Web Token (base64url `{"...` header, payload and
 * possibly empty signature) and the fixed-prefix keys of common providers (Stripe, GitHub, AWS access key ids, Slack,
 * GitLab, Google API keys, OpenAI / Anthropic style `sk-` keys).
 */
const TOKEN_PATTERN = new RegExp(
  [
    String.raw`\beyJ[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]*`,
    String.raw`\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}`,
    String.raw`\bgh[pousr]_[A-Za-z0-9]{20,}`,
    String.raw`\bgithub_pat_[A-Za-z0-9_]{20,}`,
    String.raw`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b`,
    String.raw`\bxox[abposr]-[A-Za-z0-9-]{10,}`,
    String.raw`\bglpat-[A-Za-z0-9_-]{20,}`,
    String.raw`\bAIza[0-9A-Za-z_-]{35}`,
    String.raw`\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}`,
    // Telegram bot token in the path: api.telegram.org/bot123456789:AA…/sendMessage
    String.raw`(?<=\/bot)\d{5,}:[A-Za-z0-9_-]{30,}`,
  ].join("|"),
  "g"
);

/** Incoming-webhook URLs carry their secret in the path: Slack `/services/T../B../xyz`, Discord `/api/webhooks/id/token`. */
const WEBHOOK_PATTERN =
  /(\bhooks\.slack\.com\/)((?:services|workflows|triggers)\/[A-Za-z0-9/_-]+)|(\bdiscord(?:app)?\.com\/api\/webhooks\/)([A-Za-z0-9/_-]+)/g;

const ALWAYS_SECRET_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
]);

const AUTH_SCHEMES = new Set([
  "bearer",
  "basic",
  "digest",
  "token",
  "negotiate",
  "ntlm",
  "hawk",
  "apikey",
  "api-key",
  "oauth",
  "mac",
  "aws4-hmac-sha256",
]);

const COOKIE_ATTRIBUTES = new Set([
  "path",
  "domain",
  "expires",
  "max-age",
  "samesite",
  "secure",
  "httponly",
  "partitioned",
  "priority",
]);

/** Keys inside auth_config that describe HOW to authenticate rather than WHAT the credentials are. */
const AUTH_CONFIG_SAFE_KEYS = new Set([
  "type",
  "auth_type",
  "authtype",
  "scheme",
  "method",
  "mode",
  "algorithm",
  "realm",
]);

/** Credential-ish keys inside the other *_config sections (proxy_config.proxy_user, ftp_config.user, ...). */
const CONFIG_USER_KEY = /^(?:[a-z]+_)?(?:user|username|login)$/i;

/** Client-certificate keys inside ssl_config (`cert: "client.pem:password"`). */
const CONFIG_CERT_KEY = /^(?:[a-z]+_)?cert(?:ificate)?$/i;

/** Minimum length for value-based replacement in free text, to avoid mangling code around short secrets. */
const MIN_KNOWN_SECRET_LENGTH = 6;

export interface RedactOptions {
  /** Replacement text. Defaults to REDACTED_PLACEHOLDER; pass MASK for on-screen masking. */
  placeholder?: string;
  /** Exact secret values to scrub from free text (see collectSecretValues). */
  knownSecrets?: readonly string[];
  /** Called with every secret substring that gets replaced. */
  collect?: (secret: string) => void;
}

type Sub = (secret: string) => string;

function makeSub(opts: RedactOptions): Sub {
  const placeholder = opts.placeholder ?? REDACTED_PLACEHOLDER;
  return (secret: string) => {
    if (secret.trim() === "") return secret;
    // Already redacted/masked (keeps every function idempotent).
    if (secret === REDACTED_PLACEHOLDER || secret === MASK || secret === placeholder) return secret;
    opts.collect?.(secret);
    return placeholder;
  };
}

// ── name tests ───────────────────────────────────────────────────────────────

/** `X-Hub-Signature-256` -> [x, hub, signature, 256]; `setPinCode` -> [set, pin, code]. */
function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isSecretName(name: string): boolean {
  if (NOT_SECRET_NAMES.has(name.trim().toLowerCase())) return false;
  if (SECRET_NAME_PATTERN.test(name)) {
    const words = nameWords(name);
    if (!words.some((word) => NOT_SECRET_WORDS.has(word))) return true;
    if (SECRET_NAME_PATTERN.test(words.filter((word) => !NOT_SECRET_WORDS.has(word)).join("_")))
      return true;
  }
  if (SECRET_EXACT_NAMES.has(name.trim().toLowerCase())) return true;
  return nameWords(name).some((word) => SECRET_NAME_WORDS.has(word));
}

export function isSecretHeaderName(name: string): boolean {
  return ALWAYS_SECRET_HEADERS.has(name.trim().toLowerCase()) || isSecretName(name);
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// ── value-level helpers ──────────────────────────────────────────────────────

/** Replace every string/number leaf (booleans and null stay), optionally skipping some keys. */
function mapLeaves(value: unknown, sub: Sub, safeKeys?: ReadonlySet<string>): unknown {
  if (typeof value === "string") return sub(value);
  if (typeof value === "number") return sub(String(value));
  if (Array.isArray(value)) return value.map((item) => mapLeaves(item, sub, safeKeys));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = safeKeys?.has(k.toLowerCase()) ? clone(v) : mapLeaves(v, sub, safeKeys);
    }
    return out;
  }
  return value;
}

function clone(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clone);
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = clone(v);
    return out;
  }
  return value;
}

/** Replaces every token-shaped substring (JWTs, provider keys, webhook secrets), whatever the name it sits under. */
function scrubTokens(text: string, sub: Sub): string {
  return text
    .replace(TOKEN_PATTERN, (token) => sub(token))
    .replace(
      WEBHOOK_PATTERN,
      (m, slackHost?: string, slackPath?: string, discordHost?: string, discordPath?: string) =>
        slackHost
          ? `${slackHost}${sub(slackPath ?? "")}`
          : discordHost
            ? `${discordHost}${sub(discordPath ?? "")}`
            : m
    );
}

/** scrubTokens on every string leaf. */
function scrubTokensDeep(value: unknown, sub: Sub): unknown {
  if (typeof value === "string") return scrubTokens(value, sub);
  if (Array.isArray(value)) return value.map((item) => scrubTokensDeep(item, sub));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubTokensDeep(v, sub);
    return out;
  }
  return value;
}

/**
 * A value that looks like an opaque identifier rather than a setting: long, one unbroken run of 10 or more
 * characters, or a mix of letters and digits from 8. `dark`, `en-US`, `darkmode` and `1` are settings;
 * `a8f3k2m9q1`, `123456789012` and `GA1.2.123.456` are not.
 */
function looksOpaque(value: string): boolean {
  const v = value.trim().replace(/^"(.*)"$/, "$1");
  if (v.length >= 16) return true;
  if (!/^[\w+/=.%-]+$/.test(v)) return false;
  return v.length >= 10 || (v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v));
}

/** A cookie is secret when its name says so (`token`, `sid`, `PHPSESSID`) or its value looks like an opaque id. */
export function isSecretCookie(name: string, value: unknown): boolean {
  if (isSecretName(name)) return true;
  if (nameWords(name).some((word) => SESSION_COOKIE_WORDS.has(word) || word.includes("sess")))
    return true;
  if (typeof value === "string") return looksOpaque(value);
  if (typeof value === "number") return looksOpaque(String(value));
  return value !== null && typeof value === "object";
}

export function redactAuthorizationValue(value: string, opts: RedactOptions = {}): string {
  const sub = makeSub(opts);
  // A scheme alone ("Basic " joined to an encoded value in code) holds no secret.
  if (AUTH_SCHEMES.has(value.trim().toLowerCase())) return value;
  const match = /^\s*([A-Za-z][\w.-]*)\s+([\s\S]+)$/.exec(value);
  if (match && AUTH_SCHEMES.has(match[1]!.toLowerCase()))
    return `${match[1]} ${sub(match[2]!.trim())}`;
  return sub(value);
}

/**
 * `sid=abc; theme=dark` -> `sid=<secret>; theme=dark`. Values of secret cookies (see isSecretCookie) are replaced;
 * names, settings, Set-Cookie attributes and bare tokens (file names) stay.
 */
export function redactCookieString(value: string, opts: RedactOptions = {}): string {
  const sub = makeSub(opts);
  return value
    .split(";")
    .map((segment) => {
      const eq = segment.indexOf("=");
      if (eq < 0) return segment;
      const name = segment.slice(0, eq);
      const val = segment.slice(eq + 1);
      if (COOKIE_ATTRIBUTES.has(name.trim().toLowerCase()) || val.trim() === "") return segment;
      if (!isSecretCookie(name.trim(), val.trim())) return segment;
      const lead = /^\s*/.exec(val)![0];
      return `${name}=${lead}${sub(val.trim())}`;
    })
    .join(";");
}

/**
 * Redacts userinfo (`https://user:pass@host`), secret-named query and #fragment parameters (OAuth
 * implicit flow puts `access_token` in the fragment) and JWTs inside a URL or any text.
 */
export function redactUrlString(text: string, opts: RedactOptions = {}): string {
  const sub = makeSub(opts);
  const out = text
    .replace(
      /(:\/\/)([^/\s?#'"]+)@/g,
      (_m, scheme: string, userinfo: string) => `${scheme}${sub(userinfo)}@`
    )
    // A cmd-escaped `^&` / closing `^"` ends the value; the caret is kept.
    .replace(
      /([?&#])([^=&#\s'"]+)=((?:[^&#\s'"^]|\^(?![&"]))*)/g,
      (m, sep: string, name: string, val: string) => {
        if (!val) return m;
        if (isSecretName(safeDecode(name))) return `${sep}${name}=${sub(val)}`;
        // An address inside the address: ?next=https%3A%2F%2Fx.io%2F%3Ftoken%3D...
        return /%3A%2F%2F/i.test(val) ? `${sep}${name}=${redactEncodedValue(val, opts)}` : m;
      }
    );
  return scrubTokens(out, sub);
}

/**
 * A proxy address: like redactUrlString, but curl also takes a proxy with no scheme (`-x bob:pw@host:3128`),
 * whose userinfo has no `://` before it.
 */
export function redactProxyString(text: string, opts: RedactOptions = {}): string {
  const sub = makeSub(opts);
  const bare = /^(\s*)([^\s/@:]+(?::[^\s/@]*)?)@(?=[^\s@/])/.exec(text);
  const out =
    bare && !text.includes("://")
      ? `${bare[1]}${sub(bare[2]!)}@${text.slice(bare[0].length)}`
      : text;
  return redactUrlString(out, opts);
}

/**
 * Splits an unquoted header value from what follows it on the same line in a shell command, so that a
 * rule redacting the value keeps the URL and the flags after it (`Authorization: Bearer abc https://x.com`).
 */
function splitShellValue(value: string): [string, string] {
  const cut = /(?<!\s)\s+(?=(?:https?:\/\/|-{1,2}[A-Za-z]))/.exec(value);
  return cut ? [value.slice(0, cut.index), value.slice(cut.index)] : [value, ""];
}

/** Redacts one header value according to the header's name. Non-secret headers only get their URLs scrubbed. */
export function redactHeaderValue(name: string, value: unknown, opts: RedactOptions = {}): unknown {
  const sub = makeSub(opts);
  const lower = name.trim().toLowerCase();
  if (typeof value !== "string")
    return isSecretHeaderName(name) ? mapLeaves(value, sub) : clone(value);
  if (lower === "cookie" || lower === "set-cookie") return redactCookieString(value, opts);
  if (lower === "authorization" || lower === "proxy-authorization")
    return redactAuthorizationValue(value, opts);
  if (isSecretName(name)) return sub(value);
  return redactUrlString(value, opts);
}

/** A value of a harmless name that is a document or an address of its own: JSON, XML or a URL. */
function redactNestedValue(text: string, opts: RedactOptions): string {
  if (/^\s*[{[<]/.test(text)) return redactBodyString(text, opts);
  return text.includes("://") ? redactUrlString(text, opts) : text;
}

/** redactNestedValue for a percent-encoded value; one without a secret is returned as it is. */
function redactEncodedValue(value: string, opts: RedactOptions): string {
  const text = safeDecode(value);
  const next = redactNestedValue(text, opts);
  if (next === text) return value;
  // Keep a value typed without encoding (-d 'payload={"a":1}') readable, and the placeholder findable.
  if (text === value) return next;
  const placeholder = opts.placeholder ?? REDACTED_PLACEHOLDER;
  return next.split(placeholder).map(encodeURIComponent).join(placeholder);
}

function redactFormEncoded(body: string, opts: RedactOptions): string {
  const sub = makeSub(opts);
  return body
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      if (eq < 0) return pair;
      const name = pair.slice(0, eq);
      const val = pair.slice(eq + 1);
      if (!name.trim() || !val || val.startsWith("@")) return pair;
      if (!isSecretName(safeDecode(name.trim()))) return `${name}=${redactEncodedValue(val, opts)}`;
      return `${name}=${sub(val)}`;
    })
    .join("&");
}

/** How deep stringified JSON inside JSON is unwrapped before giving up. */
const MAX_NESTED_JSON_DEPTH = 4;

/** `{ name: "Authorization", value: "Bearer x" }` (HAR / Postman header lists): the name of the value. */
function pairName(value: Record<string, unknown>): string | undefined {
  if (!("value" in value)) return undefined;
  const name = value.name ?? value.key;
  return typeof name === "string" ? name : undefined;
}

function redactJsonValue(value: unknown, sub: Sub, opts: RedactOptions, depth = 0): unknown {
  if (typeof value === "string") {
    // A string leaf can itself be JSON (`{"payload": "{\"token\": ...}"}`) or carry `password: "..."` text.
    const trimmed = value.trim();
    if (depth < MAX_NESTED_JSON_DEPTH && (trimmed.startsWith("{") || trimmed.startsWith("["))) {
      return redactBodyStringAt(value, opts, depth + 1);
    }
    // Every free-text pattern needs one of these characters (JWTs are caught by redactSection).
    return /[:=("'@<]/.test(value) ? redactText(value, opts) : value;
  }
  if (Array.isArray(value)) return value.map((item) => redactJsonValue(item, sub, opts, depth));
  if (isPlainObject(value)) {
    const name = pairName(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (isSecretName(k)) out[k] = mapLeaves(v, sub);
      else if (k === "value" && name !== undefined && isSecretHeaderName(name))
        out[k] = redactHeaderValue(name, v, opts);
      else out[k] = redactJsonValue(v, sub, opts, depth);
    }
    return out;
  }
  return value;
}

/** A request body held as a string: JSON, url-encoded form, or anything else. */
export function redactBodyString(body: string, opts: RedactOptions = {}): string {
  return redactBodyStringAt(body, opts, 0);
}

/** Whether a body, or one value of it, holds a secret; also as YAML lines (`password: x`). */
export function holdsSecret(text: string): boolean {
  if (redactBodyString(text) !== text) return true;
  return [...text.matchAll(/^[ \t-]*["']?([\w.][\w.-]*)["']?[ \t]*:[ \t]+\S/gm)].some((m) => isSecretName(m[1]!));
}

const JSON_TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const HELD = "\\u0000";

/**
 * JSON text whose numbers and number-like names survive JSON.parse: 10.00, a 20-digit ID and `"5":` before `"a":`
 * become marked strings, which `released` turns back.
 */
const held = (json: string): string =>
  json.replace(JSON_TOKEN, (token, text?: string, colon?: string) => {
    if (text !== undefined)
      return colon && /^"(?:0|[1-9]\d*)"$/.test(text) ? `"${HELD}${text.slice(1)}${colon}` : token;
    return String(Number(token)) === token ? token : `"${HELD}n${token}"`;
  });

const released = (json: string): string =>
  json.replace(/"\\u0000n([-+.\deE]+)"/g, "$1").replace(/"\\u0000(\d+)"/g, '"$1"');

function redactBodyStringAt(body: string, given: RedactOptions, depth: number): string {
  const opts: RedactOptions = given.collect
    ? { ...given, collect: (secret) => given.collect!(secret.replace(/^\0n/, "")) }
    : given;
  const sub = makeSub(opts);
  const trimmed = body.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(held(trimmed)) as unknown;
      const redacted = redactJsonValue(parsed, sub, opts, depth);
      if (JSON.stringify(redacted) === JSON.stringify(parsed)) return body;
      return released(JSON.stringify(redacted, null, body.includes("\n") ? 2 : 0));
    } catch {
      // {user: a, password: x} is YAML; what JSON would quote, redactText finds.
      const yaml = !depth && !GRAPHQL.test(body);
      return redactText(yaml ? redactYamlPairs(body, sub, (quote, held) => !quote && !held.startsWith("$")) : body, opts);
    }
  }
  if (/^&*[^=\s&]+=/.test(trimmed)) return scrubTokens(redactFormEncoded(body, opts), sub);
  return redactText(depth ? body : redactYamlLines(body, sub), opts);
}

/** GraphQL sent as text: `token: $token) {` is no YAML line. */
const GRAPHQL =
  /^(?:\s|#[^\n]*\n)*(?:\{\s*\w+(?:\s*:\s*\w+)?\s*[({]|(?:query|mutation|subscription|fragment)(?:\s+\w+(?:\s+on\s+\w+)?)?(?:\s|#[^\n]*\n)*[{(@])/;
const YAML_LINE = /^([ \t-]*)(["']?)([\w.][\w.-]*)\2[ \t]*:(?:[ \t]+(.*))?$/;
/** `password: x` inside `{…}` on one line. */
const YAML_PAIR =
  /([{,]\s*(["']?)(\w[\w.-]*)\2[ \t]*:[ \t]+)("(?:[^"\\]|\\.)*"|'[^']*'|\[[^[\]]*\]|[^,{}[\]"'\s][^,{}[\]]*)/g;

/** One YAML value, between its quotes when it has them. */
const hideValue = (text: string, sub: Sub): string => {
  const [, quote = "", inner = text] = /^(["'])(.*)\1$/.exec(text) ?? [];
  return inner ? quote + sub(inner) + quote : text;
};

const redactYamlPairs = (text: string, sub: Sub, only: (quote: string, held: string) => boolean = () => true): string =>
  text.replace(YAML_PAIR, (pair, before: string, quote: string, name: string, held: string) =>
    isSecretName(name) && only(quote, held) ? before + hideValue(held.trimEnd(), sub) : pair
  );

/** `password: x` in a YAML body, with the lines that belong to it. */
function redactYamlLines(body: string, sub: Sub): string {
  if (GRAPHQL.test(body))
    return body.replace(/(\w{1,80})([ \t]{0,9}:[ \t]{0,9})"""([^"]+)"""/g, (all, name: string, colon: string, held: string) =>
      isSecretName(name) ? `${name}${colon}"""${sub(held)}"""` : all
    );
  /** The secret name the next lines belong to: how deep it stands, and whether its value is text, a list or `{…}`. */
  let open: { deep: number; text: boolean; list: boolean; flow: boolean } | null = null;
  /** How deep `name: DB_PASSWORD` stood: the secret is the `value:` beside it. */
  let named = -1;
  const line = (own: string, next: string): string => {
    const words = own.trimStart();
    if (!words) return own;
    const deep = own.length - words.length;
    if (open && !open.text && words.startsWith("#")) return own;
    if (open && (deep > open.deep || (open.list && deep === open.deep && /^-( |$)/.test(words)))) {
      if (open.text) return own.slice(0, deep) + sub(words);
      const [, before = "", value = ""] =
        /^([ \t]*(?:-[ \t]+)*(?:(?:"[^"]*"|'[^']*'|\w[\w.-]*)[ \t]*:(?:[ \t]+|$))?)(.*)$/.exec(own) ?? [];
      if (/^(?:-|[|>][-+\d]*|[[\]{}]+,?)?$/.test(value)) return own;
      return open.flow && value.endsWith(",")
        ? `${before + hideValue(value.slice(0, -1), sub)},`
        : before + hideValue(value, sub);
    }
    open = null;
    const [, indent = "", , name = "", value = ""] = YAML_LINE.exec(own) ?? [];
    if (deep < named) named = -1;
    const beside = name === "value" && indent.length === named && !indent.includes("-");
    if (name === "name" || name === "key")
      named = isSecretHeaderName(value.replace(/^(["'])(.*)\1$/, "$2")) ? indent.length : -1;
    if (!name || !(beside || isSecretName(name))) return redactYamlPairs(own, sub);
    // &name and !!str stand before the value, *name says it is elsewhere.
    const nested = next.length - next.trimStart().length > indent.length;
    const said = value.replace(/^(?:[&!]\S*[ \t]+)+/, "").replace(/^(?:&[\w-]+|!!?\w+)$/, (mark) => (nested ? "" : mark));
    if (said.startsWith("*")) return own;
    const none = !said || said.startsWith("#");
    const text = /^[|>][-+\d]*(?:[ \t]+#.*)?$/.test(said);
    const flow = said === "{" || said === "[";
    open = { deep: indent.length, text, list: none, flow };
    return none || text || flow ? own : own.slice(0, own.length - said.length) + hideValue(said, sub);
  };
  return body
    .split("\n")
    .map((whole, i, all) => {
      const own = whole.trimEnd();
      return line(own, all[i + 1] ?? "") + whole.slice(own.length);
    })
    .join("\n");
}

// ── free text (raw cURL, generated code) ─────────────────────────────────────

function matchingKnownSecrets(
  text: string,
  secrets: readonly string[],
  placeholder: string
): string {
  const variants = new Set<string>();
  for (const secret of secrets) {
    if (secret.length < MIN_KNOWN_SECRET_LENGTH || secret === placeholder) continue;
    variants.add(secret);
    variants.add(JSON.stringify(secret).slice(1, -1));
    variants.add(encodeURIComponent(secret));
  }
  let out = text;
  for (const variant of [...variants].sort((a, b) => b.length - a.length)) {
    if (variant.length >= MIN_KNOWN_SECRET_LENGTH && out.includes(variant))
      out = out.split(variant).join(placeholder);
  }
  return out;
}

/**
 * Finds adjacent string literals separated by `:`, `,` or `=` (name/value pairs) and redacts values of
 * secret names. A value split into literals joined with `+` (`"Bearer " + "abc"`) is judged, and
 * replaced, as one literal.
 */
function redactLiteralPairs(
  text: string,
  literal: RegExp,
  quoteLength: number,
  opts: RedactOptions
): string {
  const tokens = [...text.matchAll(literal)].map((m) => ({
    start: m.index!,
    end: m.index! + m[0].length,
  }));
  if (tokens.length < 2) return text;
  const inner = (t: { start: number; end: number }) =>
    text.slice(t.start + quoteLength, t.end - quoteLength);
  let out = "";
  let cursor = 0;
  for (let i = 0; i + 1 < tokens.length; i++) {
    const a = tokens[i]!;
    const b = tokens[i + 1]!;
    const sep = text.slice(a.end, b.start);
    if (a.start < cursor || !/^\s*[:,=]\s*$/.test(sep)) continue;
    // After `"key": "value"` the value is never the next pair's name ({"subject":"Forgot password","priority":…}).
    const keyValue = /[:=]/.test(sep);
    const name = inner(a);
    if (!isSecretHeaderName(name)) {
      if (keyValue) i++;
      continue;
    }
    let last = i + 1;
    while (
      last + 1 < tokens.length &&
      /^\s*\+\s*$/.test(text.slice(tokens[last]!.end, tokens[last + 1]!.start))
    )
      last++;
    const value = tokens
      .slice(i + 1, last + 1)
      .map(inner)
      .join("");
    const replaced = value ? redactHeaderValue(name, value, opts) : value;
    if (typeof replaced !== "string" || replaced === value) {
      if (keyValue) i = last;
      continue;
    }
    out += text.slice(cursor, b.start + quoteLength) + replaced;
    cursor = tokens[last]!.end - quoteLength;
    i = last - 1;
  }
  return out + text.slice(cursor);
}

/**
 * `"auth": { "user": "a", "p": "b" }`: every string literal VALUE inside an object or array that sits
 * under a secret-named key is redacted, whatever its own key is.
 */
function redactSecretContainers(
  text: string,
  literal: RegExp,
  quoteLength: number,
  sub: Sub
): string {
  const tokens = [...text.matchAll(literal)].map((m) => ({
    start: m.index!,
    end: m.index! + m[0].length,
  }));
  const values: { start: number; end: number }[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i]!;
    const open = /^\s*:\s*[{[]/.exec(text.slice(t.end, t.end + 64));
    if (!open || !isSecretName(text.slice(t.start + quoteLength, t.end - quoteLength))) {
      i++;
      continue;
    }
    let pos = t.end + open[0].length;
    let depth = 1;
    let j = i + 1;
    while (pos < text.length && depth > 0) {
      while (j < tokens.length && tokens[j]!.start < pos) j++;
      const next = tokens[j];
      if (next && next.start === pos) {
        if (!/^\s*:/.test(text.slice(next.end, next.end + 16))) values.push(next);
        pos = next.end;
        j++;
        continue;
      }
      const ch = text[pos];
      if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") depth--;
      pos++;
    }
    i = j;
  }
  if (values.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const v of values) {
    const value = text.slice(v.start + quoteLength, v.end - quoteLength);
    out += text.slice(cursor, v.start + quoteLength) + sub(value);
    cursor = v.end - quoteLength;
  }
  return out + text.slice(cursor);
}

const ARG_START = String.raw`(?:^|[\s;&|])`;
/** The $ of $'...', bash's quotes with escapes, which goes with what stands before the value. */
const ANSI_MARK = String.raw`(?:\$(?='))?`;
const QUOTED_OR_BARE = String.raw`(?:'((?<=\$')(?:[^'\\]|\\.)*|(?<!\$')[^']*)'|"((?:[^"\\]|\\.)*)"|((?!\^)(?:[^\s'"\\]|\\.)+))`;
/**
 * A text that runs into a line break or another flag (`-H 'A: b -H 'X-Api-Key: k'`) is a quote the user never
 * closed, not one argument: the "closing" quote is the next argument's opening one.
 */
const ARG_RUN_ON = String.raw`\r?\n|\s-{1,2}[A-Za-z]`;
const ARG_END = String.raw`(?=[ \t]|\r?\n|$)`;
const QUOTED_HEADER = String.raw`(?:'((?<=\$')(?:[^'\\\r\n]|\\.)*(?=')|(?:(?!${ARG_RUN_ON})[^'])*|[^'\r\n]*(?='${ARG_END}))'|"((?:(?!${ARG_RUN_ON})(?:[^"\\]|\\.))*|(?:[^"\\\r\n]|\\.)*(?="${ARG_END}))")`;

/** Re-emits a matched shell argument with `inner` swapped in, keeping its original quoting. */
function rebuildArg(
  prefix: string,
  single: string | undefined,
  double: string | undefined,
  bare: string | undefined,
  next: string
): string {
  if (single !== undefined) return `${prefix}'${next}'`;
  if (double !== undefined) return `${prefix}"${next}"`;
  void bare;
  return `${prefix}${next}`;
}

/**
 * `cert.pem:password` (curl -E / --cert): the part after the first unescaped colon. A Windows drive
 * letter (`C:\\certs\\a.pem`) and a PKCS#11 URI are not a password separator.
 */
function redactCertArg(arg: string, sub: Sub): string {
  if (/^pkcs11:/i.test(arg)) return arg;
  for (let i = 0; i < arg.length; i++) {
    if (arg[i] === "\\") {
      i++;
      continue;
    }
    if (arg[i] !== ":") continue;
    if (i === 1 && /^[A-Za-z]:[\\/]/.test(arg)) continue;
    const pass = arg.slice(i + 1);
    return pass ? `${arg.slice(0, i + 1)}${sub(pass)}` : arg;
  }
  return arg;
}

/** curl --variable `name=value`: the value when the name is secret (`%ENV` imports and `name@file` stay). */
function redactVariableArg(arg: string, sub: Sub): string {
  const eq = arg.indexOf("=");
  if (arg.startsWith("%") || eq <= 0) return arg;
  const name = arg.slice(0, eq);
  const value = arg.slice(eq + 1);
  return value && !name.includes("@") && isSecretName(name) ? `${name}=${sub(value)}` : arg;
}

/** curl --url-query `name=value` (a leading `+` means "already encoded"). */
function redactUrlQueryArg(arg: string, opts: RedactOptions): string {
  const plus = arg.startsWith("+") ? "+" : "";
  return `${plus}${redactFormEncoded(arg.slice(plus.length), opts)}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Replaces each secret inside `escaped`, a quoted argument whose characters may each carry the shell's
 * escape character (`^` for cmd, `` ` `` for PowerShell). The secrets were found in the unescaped text.
 */
function scrubEscaped(
  escaped: string,
  secrets: readonly string[],
  escapeChar: string,
  placeholder: string
): string {
  const esc = escapeRegExp(escapeChar);
  let out = escaped;
  for (const secret of [...new Set(secrets)].sort((a, b) => b.length - a.length)) {
    if (!secret || secret === placeholder) continue;
    const pattern = [...secret].map((c) => `${esc}?${escapeRegExp(c)}`).join("");
    out = out.replace(new RegExp(pattern, "g"), placeholder);
  }
  return out;
}

/**
 * Chrome's "Copy as cURL (cmd)": every argument is `^"..."^"` with each special character escaped by
 * `^` (and `"` written `^\\^"`). Each such argument is redacted as the plain argument it stands for
 * (judged by the flag before it), then the secrets found are replaced in the escaped text, so the
 * command keeps its cmd quoting.
 */
const CMD_ARG =
  /(^|[\s;&|])(?:(-[A-Za-z]|--[a-z][\w-]*)(\s+|=))?\^"((?:\^\\\^"|\^[^"]|[^^\r\n])*)\^"/g;

function redactCmdArgs(text: string, opts: RedactOptions, placeholder: string): string {
  if (!text.includes('^"')) return text;
  return text.replace(
    CMD_ARG,
    (
      m: string,
      _start: string,
      flag: string | undefined,
      sep: string | undefined,
      inner: string
    ) => {
      const plain = inner.replace(/\^(.)/g, "$1");
      const found: string[] = [];
      redactText(`curl ${flag ? `${flag}${sep}` : ""}"${plain}"`, {
        ...opts,
        knownSecrets: undefined,
        collect: (s) => found.push(s),
      });
      if (found.length === 0) return m;
      found.forEach((s) => opts.collect?.(s));
      return `${m.slice(0, m.length - inner.length - 2)}${scrubEscaped(inner, found, "^", placeholder)}^"`;
    }
  );
}

/**
 * Chrome's "Copy as PowerShell": `-Body "{\`"password\`":\`"v\`"}"` (quotes escaped with a backtick)
 * and `New-Object System.Net.Cookie("name", "value", "/", "host")`.
 */
function redactPowerShell(
  text: string,
  opts: RedactOptions,
  sub: Sub,
  placeholder: string
): string {
  if (!/-Body\b|System\.Net\.Cookie/i.test(text)) return text;
  return text
    .replace(
      /(System\.Net\.Cookie\s*\(\s*(?:"(?:[^"`]|`.)*"|'(?:[^']|'')*')\s*,\s*)(?:"((?:[^"`]|`.)*)"|'((?:[^']|'')*)')/gi,
      (_m, head: string, double?: string, single?: string) =>
        double !== undefined ? `${head}"${sub(double)}"` : `${head}'${sub(single ?? "")}'`
    )
    .replace(/((?:^|\s)-Body\s+)"((?:[^"`]|`.)*)"/gi, (m: string, head: string, inner: string) => {
      const found: string[] = [];
      redactBodyString(inner.replace(/`(.)/g, "$1"), {
        ...opts,
        knownSecrets: undefined,
        collect: (s) => found.push(s),
      });
      if (found.length === 0) return m;
      found.forEach((s) => opts.collect?.(s));
      return `${head}"${scrubEscaped(inner, found, "`", placeholder)}"`;
    });
}

const DATA_FLAGS = String.raw`-d|--data|--data-raw|--data-binary|--data-ascii|--data-urlencode|--json|-F|--form|--form-string`;
const UNCLOSED_FLAGS = String.raw`(-H|--header|--proxy-header|-[uU]|--user|--proxy-user|-b|--cookie|--oauth2-bearer|--pass|--proxy-pass|-x|--proxy|${DATA_FLAGS})`;

/** A line's end in a body, and in the ways bash, cmd and PowerShell write one. */
const LINE_END = String.raw`(?:\r?\n|\\r\\n|\\n|\^\r?\n\r?\n|${"`"}r${"`"}n)`;
/** One field of a form that was written out by hand: name="password", an empty line, the value. */
const FORM_FIELD = new RegExp(
  `(\\bname=[\\\\^\`]*"([^"\\\\^\`\\r\\n]+)[\\\\^\`]*"(?:${LINE_END}Content-[^\\\\^\`\\r\\n]*)*${LINE_END}{2})([\\s\\S]*?)(?=${LINE_END}--)`,
  "gi"
);

/**
 * `-H 'X-Api-Key: abc https://x.com` (the quote never closes): curl would not run it, so the patterns above,
 * which need the closing quote, never see the value. The value runs to the end of the line, or to the URL or
 * next flag that the user most likely meant to follow it.
 */
function redactUnclosedArgs(text: string, opts: RedactOptions, sub: Sub): string {
  const re = new RegExp(String.raw`(${ARG_START}${UNCLOSED_FLAGS}(?:\s+|=)?\$?\^?)(['"])`, "g");
  let out = "";
  let cursor = 0;
  for (const m of text.matchAll(re)) {
    const start = m.index + m[0].length;
    if (start < cursor) continue;
    const quote = m[3]!;
    const rest = text.slice(start);
    const close = quote === "'" ? rest.indexOf("'") : rest.search(/(?:^|[^\\])(?:\\\\)*"/);
    // Closed when nothing before the closing quote looks like the next argument, or the quote ends the argument.
    const closed =
      close >= 0 &&
      (!new RegExp(ARG_RUN_ON).test(rest.slice(0, close + 1)) ||
        (!/\r?\n/.test(rest.slice(0, close)) &&
          new RegExp(`^${ARG_END}`).test(rest.slice(close + 1))));
    if (closed) continue;
    const lineEnd = rest.search(/\r?\n/);
    const line = lineEnd < 0 ? rest : rest.slice(0, lineEnd);
    const [value, tail] = splitShellValue(line);
    const flag = m[2]!;
    let next = value;
    if (/^(?:-H|--header|--proxy-header)$/.test(flag)) {
      const colon = value.indexOf(":");
      if (colon > 0) {
        const name = value.slice(0, colon);
        const raw = value.slice(colon + 1);
        const lead = /^\s*/.exec(raw)![0];
        next = `${name}:${lead}${String(redactHeaderValue(name, raw.trim(), opts))}`;
      }
    } else if (/^(?:-[uU]|--user|--proxy-user)$/.test(flag)) {
      const colon = value.indexOf(":");
      next =
        colon < 0 ? sub(value) : `${sub(value.slice(0, colon))}:${sub(value.slice(colon + 1))}`;
    } else if (flag === "-b" || flag === "--cookie") {
      next = value.includes("=") ? redactCookieString(value, opts) : value;
    } else if (flag === "-x" || flag === "--proxy") {
      next = redactProxyString(value, opts);
    } else if (new RegExp(`^(?:${DATA_FLAGS})$`).test(flag)) {
      const lead = value.trimStart();
      next =
        lead.startsWith("{") || lead.startsWith("[")
          ? redactBodyString(value, opts)
          : lead.startsWith("@")
            ? value
            : redactFormEncoded(value, opts);
    } else {
      next = sub(value);
    }
    if (next === value) continue;
    out += text.slice(cursor, start) + next + tail;
    cursor = start + line.length;
  }
  return out + text.slice(cursor);
}

/**
 * Redacts secrets in free text: a raw cURL command, generated REST Assured code, or JSON.
 * Pattern-based, plus exact-value scrubbing when `knownSecrets` is given.
 */
export function redactText(text: string, opts: RedactOptions = {}): string {
  if (!text) return text;
  const placeholder = opts.placeholder ?? REDACTED_PLACEHOLDER;
  const sub = makeSub(opts);
  let out = opts.knownSecrets?.length
    ? matchingKnownSecrets(text, opts.knownSecrets, placeholder)
    : text;

  // Windows shells (Chrome's "Copy as cURL (cmd)" and "Copy as PowerShell").
  out = redactCmdArgs(out, opts, placeholder);
  out = redactPowerShell(out, opts, sub, placeholder);

  out = out.replace(FORM_FIELD, (whole, lead: string, name: string, value: string) =>
    value && isSecretName(name) ? lead + String(sub(value)) : whole
  );

  // curl -H / --header '<Name>: <value>'
  out = out.replace(
    new RegExp(
      `(${ARG_START}(?:-H(?:\\s+|=)?|--header(?:\\s+|=)|--proxy-header(?:\\s+|=))\\$?)${QUOTED_HEADER}`,
      "g"
    ),
    (m: string, prefix: string, single?: string, double?: string) => {
      const header = single ?? double ?? "";
      const colon = header.indexOf(":");
      if (colon < 0) return m;
      const name = header.slice(0, colon);
      const rawValue = header.slice(colon + 1);
      const lead = /^\s*/.exec(rawValue)![0];
      const redacted = redactHeaderValue(name, rawValue.trim(), opts);
      const quote = single !== undefined ? "'" : '"';
      return `${prefix}${quote}${name}:${lead}${String(redacted)}${quote}`;
    }
  );

  // curl -H Name:value with no quotes (spaces escaped: -H Authorization:\ Bearer\ abc)
  out = out.replace(
    new RegExp(
      String.raw`(${ARG_START}(?:-H(?:\s+|=)?|--header(?:\s+|=)|--proxy-header(?:\s+|=))\$?)((?:[^\s'"\\]|\\.)+)`,
      "g"
    ),
    (m: string, prefix: string, arg: string) => {
      const header = arg.replace(/\\(.)/g, "$1");
      const colon = header.indexOf(":");
      if (colon <= 0) return m;
      const name = header.slice(0, colon);
      const value = header.slice(colon + 1).trim();
      const redacted = String(redactHeaderValue(name, value, opts));
      return redacted === value ? m : `${prefix}${name}:${redacted.replace(/ /g, "\\ ")}`;
    }
  );

  // A secret flag whose quote is never closed, the likeliest reason a command fails to parse.
  out = redactUnclosedArgs(out, opts, sub);

  // Header lines outside -H arguments (raw HTTP, logs).
  out = out
    .replace(
      /((?:proxy-)?authorization[ \t]*:[ \t]*)((?:[^\r\n'"^]|\^(?!"))+)/gi,
      (m: string, head: string, value: string) => {
        const [v, tail] = splitShellValue(value);
        // One credential per header: once it is masked (by -H handling above), the line is done.
        if (v.includes(placeholder)) return m;
        return `${head}${redactAuthorizationValue(v, opts)}${tail}`;
      }
    )
    .replace(
      /((?:set-)?cookie[ \t]*:[ \t]*)((?:[^\r\n'"^]|\^(?!"))+)/gi,
      (_m: string, head: string, value: string) => {
        const [v, tail] = splitShellValue(value);
        return `${head}${redactCookieString(v, opts)}${tail}`;
      }
    );

  // curl -b / --cookie (short form may be attached: -bsid=x)
  out = out.replace(
    new RegExp(`(${ARG_START}(?:-b(?:\\s+|=)?|--cookie(?:\\s+|=))${ANSI_MARK})${QUOTED_OR_BARE}`, "g"),
    (m: string, prefix: string, single?: string, double?: string, bare?: string) => {
      const inner = single ?? double ?? bare ?? "";
      if (!inner.includes("=")) return m; // a cookie jar file name
      return rebuildArg(prefix, single, double, bare, redactCookieString(inner, opts));
    }
  );

  // curl -x / --proxy `user:pass@host` (curl takes it with or without a scheme)
  out = out.replace(
    new RegExp(`(${ARG_START}(?:-x(?:\\s+|=)?|--proxy(?:\\s+|=))${ANSI_MARK})${QUOTED_OR_BARE}`, "g"),
    (m: string, prefix: string, single?: string, double?: string, bare?: string) => {
      const inner = single ?? double ?? bare ?? "";
      const next = redactProxyString(inner, opts);
      return next === inner ? m : rebuildArg(prefix, single, double, bare, next);
    }
  );

  // curl -u / --user / --proxy-user (short forms may be attached: -ubob:pw)
  out = out.replace(
    new RegExp(
      `(${ARG_START}(?:-[uU](?:\\s+|=)?|--user(?:\\s+|=)|--proxy-user(?:\\s+|=))${ANSI_MARK})${QUOTED_OR_BARE}`,
      "g"
    ),
    (m: string, prefix: string, single?: string, double?: string, bare?: string) => {
      const inner = single ?? double ?? bare ?? "";
      // `-Uri`, `-UseBasicParsing`, `-UserAgent`: PowerShell parameters, not curl's attached -u/-U.
      if (/-[uU]$/.test(prefix) && bare !== undefined && /^(?:ri|se[A-Za-z]*)$/i.test(bare))
        return m;
      const colon = inner.indexOf(":");
      const next =
        colon < 0 ? sub(inner) : `${sub(inner.slice(0, colon))}:${sub(inner.slice(colon + 1))}`;
      return rebuildArg(prefix, single, double, bare, next);
    }
  );

  // curl --oauth2-bearer / --pass / --proxy-pass
  out = out.replace(
    new RegExp(
      `(${ARG_START}(?:--oauth2-bearer|--pass|--proxy-pass)(?:\\s+|=)${ANSI_MARK})${QUOTED_OR_BARE}`,
      "g"
    ),
    (_m: string, prefix: string, single?: string, double?: string, bare?: string) =>
      rebuildArg(prefix, single, double, bare, sub(single ?? double ?? bare ?? ""))
  );

  // curl -E / --cert / --proxy-cert `file:password` (-E may be attached; `-ErrorAction` has no colon)
  out = out.replace(
    new RegExp(
      `(${ARG_START}(?:-E(?:\\s+|=)?|--cert(?:\\s+|=)|--proxy-cert(?:\\s+|=))${ANSI_MARK})${QUOTED_OR_BARE}`,
      "g"
    ),
    (m: string, prefix: string, single?: string, double?: string, bare?: string) => {
      const inner = single ?? double ?? bare ?? "";
      const next = redactCertArg(inner, sub);
      return next === inner ? m : rebuildArg(prefix, single, double, bare, next);
    }
  );

  // curl --url-query `name=value` / --variable `name=value`
  out = out.replace(
    new RegExp(`(${ARG_START}(--url-query|--variable)(?:\\s+|=)${ANSI_MARK})${QUOTED_OR_BARE}`, "g"),
    (m: string, prefix: string, flag: string, single?: string, double?: string, bare?: string) => {
      const inner = single ?? double ?? bare ?? "";
      const next =
        flag === "--variable" ? redactVariableArg(inner, sub) : redactUrlQueryArg(inner, opts);
      return next === inner ? m : rebuildArg(prefix, single, double, bare, next);
    }
  );

  // curl -d / --data* / -F with url-encoded or name=value content, quoted or not (JSON bodies are handled by the
  // literal pairs below)
  out = out.replace(
    new RegExp(
      `(${ARG_START}(?:-d|--data|--data-raw|--data-binary|--data-ascii|--data-urlencode|--json|-F|--form|--form-string)(?:\\s+|=)${ANSI_MARK})${QUOTED_OR_BARE}`,
      "g"
    ),
    (m: string, prefix: string, single?: string, double?: string, bare?: string) => {
      const inner = single ?? double ?? bare ?? "";
      const lead = inner.trimStart();
      if (lead.startsWith("{") || lead.startsWith("[") || lead.startsWith("@")) return m;
      const next = redactFormEncoded(inner, opts);
      return next === inner ? m : rebuildArg(prefix, single, double, bare, next);
    }
  );

  // REST Assured: .cookie("name", "value"), .cookies("a", "b", ...)
  out = out.replace(
    /(\.cookies?\s*\()([^()]*)(\))/g,
    (_m, open: string, args: string, close: string) => {
      let index = 0;
      let name = "";
      const next = args.replace(/"(?:[^"\\]|\\.)*"/g, (literal) => {
        const inner = literal.slice(1, -1);
        if (index++ % 2 === 0) {
          name = inner;
          return literal;
        }
        return isSecretCookie(name, inner) ? `"${sub(inner)}"` : literal;
      });
      return `${open}${next}${close}`;
    }
  );

  // REST Assured: .basic("user", "pass"), .digest(...), .oauth2("token"), ...
  out = out.replace(
    /(\.(?:basic|digest|ntlm|oauth2|oauth)\s*\()([^()]*)(\))/g,
    (_m, open: string, args: string, close: string) => {
      const next = args.replace(
        /"(?:[^"\\]|\\.)*"/g,
        (literal) => `"${sub(literal.slice(1, -1))}"`
      );
      return `${open}${next}${close}`;
    }
  );

  // Basic sign-in built in code: Buffer.from("user:" + "pass"), encodeToString(("user:" + "pass")...)
  out = out.replace(
    /((?:Buffer\.from|encodeToString)\(\(?")((?:[^"\\\r\n]|\\.)*?)(:"\s*\+\s*")((?:[^"\\\r\n]|\\.)*)"/g,
    (_m, open: string, user: string, join: string, pass: string) =>
      `${open}${sub(user)}${join}${sub(pass)}"`
  );

  // pytest / requests: auth=("user", "pass")
  out = out.replace(
    /(\bauth\s*=\s*\()([^()]*)(\))/g,
    (_m, open: string, args: string, close: string) => {
      const next = args.replace(
        /"((?:[^"\\\r\n]|\\.)*)"|'((?:[^'\\\r\n]|\\.)*)'/g,
        (_literal: string, dq?: string, sq?: string) =>
          dq !== undefined ? `"${sub(dq)}"` : `'${sub(sq ?? "")}'`
      );
      return `${open}${next}${close}`;
    }
  );

  // Setter / builder calls with one literal argument: setPassword("v"), .apiKey("v"), .sessionId("v")
  out = out.replace(
    /(\b([A-Za-z_$][\w$]*)\s*\(\s*")((?:[^"\\\r\n]|\\.)*)("\s*\))/g,
    (m: string, open: string, method: string, value: string, close: string) =>
      value && isSecretName(method) ? `${open}${sub(value)}${close}` : m
  );

  // Unquoted names: GraphQL / JS `password: "v"`, Java `String token = "v"`
  out = out.replace(
    /(^|[^\w"'\\$-])([A-Za-z_][\w-]*)(\s*[:=]\s*")((?:[^"\\\r\n]|\\.)*)"/g,
    (m: string, pre: string, name: string, sep: string, value: string, at: number, all: string) => {
      if (!value || !isSecretHeaderName(name)) return m;
      // Inside a string literal the quote after `=` closes it, and what follows is code, not a value:
      // "a=1; JSESSIONID=" + env("JSESSIONID")
      if (/^\s*\+/.test(value) && insideDoubleQuotes(all, at + pre.length)) return m;
      const next = String(redactHeaderValue(name, value, opts));
      return next === value ? m : `${pre}${name}${sep}${next}"`;
    }
  );

  // Everything inside an object/array under a secret-named key: {"auth": {"u": "a", "p": "b"}}
  out = redactSecretContainers(out, /\\"(?:[^"\\\r\n]|\\(?!"))*\\"/g, 2, sub);
  out = redactSecretContainers(out, /"(?:[^"\\\r\n]|\\.)*"/g, 1, sub);

  // "Name": "value" / "Name", "value" / "Name"="value" pairs: JSON bodies, .header(..), .queryParam(..),
  // Map.of(..), PowerShell @{"Name"="value"}
  out = redactLiteralPairs(out, /\\"(?:[^"\\\r\n]|\\(?!"))*\\"/g, 2, opts);
  out = redactLiteralPairs(out, /"(?:[^"\\\r\n]|\\.)*"/g, 1, opts);
  out = redactLiteralPairs(out, /'(?:[^'\\\r\n]|\\.)*'/g, 1, opts);

  // XML element text: <password>v</password>, <ns:Token>v</ns:Token> (leaf elements only)
  if (out.includes("</")) {
    out = out.replace(
      /<([A-Za-z_][\w.:-]*)(\s[^<>]*)?>([^<>]+)<\/\1\s*>/g,
      (m: string, tag: string, attrs: string | undefined, body: string) => {
        if (!body.trim() || !isSecretName(tag.slice(tag.lastIndexOf(":") + 1))) return m;
        const lead = /^\s*/.exec(body)![0];
        const trail = /\s*$/.exec(body)![0];
        return `<${tag}${attrs ?? ""}>${lead}${sub(body.trim())}${trail}</${tag}>`;
      }
    );
  }

  // URLs: userinfo and secret query parameters
  return redactUrlString(out, opts);
}

/** The value of an assignment: one quoted string, or a bare word with quoted pieces that hold no space (ab'cd'ef). */
const PIECE = String.raw`(?:\\.|\^(?!["&])|[^\s"'\\;&|)^]|'[^'\s]*'|"[^"\s]*")`;
const VALUE = String.raw`(?:\$'(?:\\.|[^'\\])*'|'[^']*'(?:\\''[^']*')*|"(?:\\.|[^"\\])*")${PIECE}*|${PIECE}+|["'][^\n]*`;
/** TOKEN=abc, TOKEN+=abc, and PowerShell's $token = "abc". */
const ASSIGNED = String.raw`(?:([A-Za-z_]\w*)\+?=|\$(?:\w+:)?([A-Za-z_]\w*)[ \t]*=[ \t]*(?=["']))(${VALUE})`;
/** Before a command: anywhere outside quotes (docker run --env=TOKEN=abc). Quoted text is matched to be stepped over. */
const LEAD_ASSIGNMENT = new RegExp(
  String.raw`(?<=^|[\s;&|(=\]])${ASSIGNED}|((?<!\w)'[^'\n]*'|"(?:\\.|[^"\\\n])*")`,
  "g"
);
/** The same in or after a command's arguments, whose quoted values can have several lines. */
const LATER_ASSIGNMENT = new RegExp(
  String.raw`(?<=^|[\s;&|\]])${ASSIGNED}|('[^']*'|"(?:\\.|[^"\\])*")`,
  "g"
);
/** ${TOKEN:-abc}, and ConvertTo-SecureString "abc". */
const DEFAULT_VALUE = /(\$\{([A-Za-z_]\w*):?[-=])([^}\n$]+)(?=\})/g;
const SECURE_STRING = /(ConvertTo-SecureString\s+(?:-String\s+)?(["']))([^"'\n]+)(?=\2)/gi;
/** A value taken from somewhere else: $TOKEN, "${TOKEN}", $(command), `command`, $env:TOKEN. */
const VARIABLE = /^"?(?:`|\$(?:\w+(?::\w+)?"?$|\{[^}]*\}"?$|\())/;

/** Secrets assigned to a name: in what stands before a command, or in the lines of a script after it. */
function redactAssignments(text: string, opts: RedactOptions, later = false): string {
  const sub = makeSub(opts);
  const marks = [opts.placeholder ?? REDACTED_PLACEHOLDER, REDACTED_PLACEHOLDER];
  /** The value redacted, in the quotes it has; as it is when it holds no secret of its own. */
  const redact = (name: string, value: string): string => {
    const bare = value.replace(/["']/g, "");
    if (!isSecretName(name) || VARIABLE.test(value) || marks.includes(bare)) return value;
    if (marks.some((mark) => value.includes(mark)) && /\s/.test(value)) return value;
    const quoted = /^(\$?(["']))([\s\S]*)\2$/.exec(value);
    return quoted && !quoted[3]!.includes(quoted[2]!)
      ? `${quoted[1]}${sub(quoted[3]!)}${quoted[2]}`
      : sub(bare);
  };
  const assignment = (m: string, name?: string, psName?: string, value?: string): string => {
    // -F key=@cert.pem names a file.
    if (value !== undefined && later && /^["']?[@<]/.test(value)) return m;
    if (value !== undefined)
      return m.slice(0, m.length - value.length) + redact((name ?? psName)!, value);
    if (later) return m;
    // sh -c 'TOKEN=abc curl ...' holds lines of a script, docker run -e 'TOKEN=abc' one assignment.
    const inner = m.slice(1, -1);
    if (/\bcurl\s/.test(inner)) return m[0] + redactAssignments(inner, opts) + m[0];
    const own = /^([A-Za-z_]\w*)=([\s\S]+)$/.exec(inner);
    return own ? `${m[0]}${own[1]}=${redact(own[1]!, own[2]!)}${m[0]}` : m;
  };
  return text
    .replace(DEFAULT_VALUE, (_m, before: string, name: string, value: string) => before + redact(name, value))
    .replace(SECURE_STRING, (_m, before: string, _quote, value: string) => before + sub(value))
    .replace(later ? LATER_ASSIGNMENT : LEAD_ASSIGNMENT, assignment);
}

/** Redacts a raw cURL command, or a text with several and lines of a script between them. */
export function redactCurlString(curl: string, opts: RedactOptions = {}): string {
  // By pattern first: what follows only adds to it. Known values last: "Bearer $token" makes $token one, and
  // without its name $token = "abc" would stay.
  const { knownSecrets, ...patterns } = opts;
  const redacted = redactAroundCommands(redactText(curl, patterns), patterns);
  return knownSecrets?.length ? redactText(redacted, opts) : redacted;
}

function redactAroundCommands(text: string, opts: RedactOptions): string {
  const pieces = findCommands(text);
  if (!pieces.length) return /^\s*[-"'^]/.test(text) ? text : redactAssignments(text, opts);
  let out = "";
  let done = 0;
  pieces.forEach(({ args, end }, i) => {
    out += redactAssignments(text.slice(done, args), opts);
    done = end ?? pieces[i + 1]?.start ?? text.length;
    out += redactAssignments(text.slice(args, done), opts, true);
  });
  return out + redactAssignments(text.slice(done), opts);
}

// ── parsed requests ──────────────────────────────────────────────────────────

const URL_FIELDS = new Set(["url", "base_url", "endpoint", "path_template", "referer", "proxy"]);
const CONFIG_SECTIONS = new Set([
  "proxy_config",
  "network_config",
  "ssl_config",
  "transfer_config",
  "protocol_config",
  "output_config",
  "ftp_config",
  "mail_config",
]);

function redactKeyedRecord(value: unknown, sub: Sub, opts: RedactOptions): unknown {
  if (!isPlainObject(value)) return clone(value);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (isSecretName(k)) out[k] = mapLeaves(v, sub);
    else out[k] = typeof v === "string" ? redactNestedValue(v, opts) : clone(v);
  }
  return out;
}

function redactConfigSection(value: unknown, opts: RedactOptions, sub: Sub): unknown {
  if (Array.isArray(value)) return value.map((item) => redactConfigSection(item, opts, sub));
  if (!isPlainObject(value))
    return typeof value === "string" ? redactUrlString(value, opts) : value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (CONFIG_CERT_KEY.test(k) && typeof v === "string") out[k] = redactCertArg(v, sub);
    else if (/^proxy$/i.test(k) && typeof v === "string") out[k] = redactProxyString(v, opts);
    else
      out[k] =
        isSecretName(k) || CONFIG_USER_KEY.test(k)
          ? mapLeaves(v, sub)
          : redactConfigSection(v, opts, sub);
  }
  return out;
}

/**
 * One argument of a raw argument list (`all_options: ["-u", "bob:pw"]`), judged by the flag before it.
 * Undefined when `flag` is not a flag whose argument can hold a secret.
 */
function redactFlagArgument(
  flag: string,
  arg: string,
  opts: RedactOptions,
  sub: Sub
): string | undefined {
  switch (flag) {
    case "-u":
    case "-U":
    case "--user":
    case "--proxy-user": {
      const colon = arg.indexOf(":");
      return colon < 0 ? sub(arg) : `${sub(arg.slice(0, colon))}:${sub(arg.slice(colon + 1))}`;
    }
    case "--oauth2-bearer":
    case "--pass":
    case "--proxy-pass":
      return sub(arg);
    case "-x":
    case "--proxy":
      return redactProxyString(arg, opts);
    case "-E":
    case "--cert":
    case "--proxy-cert":
      return redactCertArg(arg, sub);
    case "--variable":
      return redactVariableArg(arg, sub);
    case "--url-query":
      return redactUrlQueryArg(arg, opts);
    case "-H":
    case "--header":
    case "--proxy-header": {
      const colon = arg.indexOf(":");
      if (colon < 0) return undefined;
      const value = arg.slice(colon + 1);
      const lead = /^\s*/.exec(value)![0];
      return `${arg.slice(0, colon)}:${lead}${String(redactHeaderValue(arg.slice(0, colon), value.trim(), opts))}`;
    }
    case "-b":
    case "--cookie":
      return arg.includes("=") ? redactCookieString(arg, opts) : arg;
    case "-d":
    case "--data":
    case "--data-raw":
    case "--data-binary":
    case "--data-ascii":
    case "--data-urlencode":
    case "--json":
    case "-F":
    case "--form":
    case "--form-string":
      return redactBodyString(arg, opts);
    default:
      return undefined;
  }
}

function redactGeneric(value: unknown, opts: RedactOptions, sub: Sub): unknown {
  if (typeof value === "string") return redactText(value, opts);
  if (Array.isArray(value)) {
    return value.map((item, i) => {
      const flag = value[i - 1];
      if (typeof item === "string" && typeof flag === "string") {
        const redacted = redactFlagArgument(flag, item, opts, sub);
        if (redacted !== undefined) return redacted;
      }
      return redactGeneric(item, opts, sub);
    });
  }
  if (isPlainObject(value)) {
    const name = pairName(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (isSecretName(k)) out[k] = mapLeaves(v, sub);
      else if (k === "value" && name !== undefined && isSecretHeaderName(name))
        out[k] = redactHeaderValue(name, v, opts);
      else out[k] = redactGeneric(v, opts, sub);
    }
    return out;
  }
  return value;
}

function redactPathParameter(item: unknown, sub: Sub): unknown {
  if (!isPlainObject(item)) return clone(item);
  const name = String(item.name ?? item.key ?? "");
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item))
    out[k] = k === "value" && isSecretName(name) ? mapLeaves(v, sub) : clone(v);
  return out;
}

/** A bad value the app itself offers for a password or a token: not a secret, and worth keeping. */
const VISIBLY_WRONG = /^$|^\s+$|wrong|invalid|not-a|no-such|^test[-_ ]?\w{0,8}$/i;

/** A made-up credential such as "not-a-valid-token": it can be shown, saved and written into a test. */
export const isVisiblyWrong = (text: string): boolean => VISIBLY_WRONG.test(text);

/**
 * The design around a request holds names, not values, but a user can type a real password into a data case or an
 * expected value. A value under a secret name, or at a place the user keeps in a variable, is replaced unless it is
 * visibly a wrong one; so is the same text in the names and ids of rows.
 */
function redactDesign(value: unknown, opts: RedactOptions, sub: Sub): unknown {
  const sources = isPlainObject(value) && isPlainObject(value.sources) ? value.sources : {};
  const chosen = (place: string) => (sources[place] as { kind?: string } | undefined)?.kind === "secret";
  const parts = (place: string) => place.replace(/^\w+ /, "").replace(/#\d+$/, "").split("/").map((p) => p.replace(/^@|\[\d+\]$/g, ""));
  const secretPlace = (place: string) => chosen(place) || parts(place).some(isSecretName);
  /** Texts that were taken out of values, for the names and ids that repeat them. */
  const taken = new Set<string>();
  const plain = (text: string, place: string, name = parts(place).pop()!): string => {
    if (VISIBLY_WRONG.test(text)) return text;
    let out = text;
    if (chosen(place)) out = sub(text);
    else if (place.startsWith("header ")) out = String(redactHeaderValue(name, text, opts));
    else if (place.startsWith("cookie ")) out = redactCookieString(`${name}=${text}`, opts).slice(name.length + 1);
    else if (secretPlace(place)) out = sub(text);
    if (out !== text) taken.add(text);
    return out;
  };
  const scrub = (json: string, place: string): string => {
    if (/^[[{]/.test(json)) return redactBodyString(json, opts);
    if (/^-?\d/.test(json)) return secretPlace(place) ? JSON.stringify(plain(json, place)) : json;
    if (!json.startsWith('"')) return json;
    try {
      return JSON.stringify(plain(JSON.parse(json) as string, place));
    } catch {
      return json;
    }
  };
  /** An id lists the row's changes: `bad:[["/pin",{"json":"1234"}]]`. */
  const inId = (id: string): string => {
    const at = id.indexOf(":[");
    if (at < 0) return id;
    try {
      const set = JSON.parse(id.slice(at + 1)) as Array<[string, { json?: string }]>;
      const clean = set.map(([place, v]) => [place, typeof v.json === "string" ? { ...v, json: scrub(v.json, place) } : v]);
      return `${id.slice(0, at + 1)}${JSON.stringify(clean)}`;
    } catch {
      return id;
    }
  };
  const walk = (node: unknown, place: string): unknown => {
    if (Array.isArray(node)) return node.map((item) => walk(item, place));
    if (!isPlainObject(node)) return clone(node);
    const here =
      typeof node.place === "string" ? node.place : typeof node.path === "string" ? node.path : place;
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => {
        // A rule of the API's spec: its samples of a secret can be the very value the request was filled with.
        if ((k === "example" || k === "enum") && typeof node.place === "string") {
          const samples = (Array.isArray(v) ? v : [v]).map(String);
          return [k, samples.some((x) => scrub(x, here) !== x) ? undefined : clone(v)];
        }
        if ((k === "json" || (k === "value" && node.kind === "equals")) && typeof v === "string")
          return [k, scrub(v, here)];
        if (k === "value" && node.kind === "header" && typeof v === "string")
          return [k, plain(v, `header ${String(node.name)}`)];
        if (k === "value" && node.kind === "xmlEquals" && typeof v === "string")
          return [k, plain(v, `xml ${here}`)];
        if ((k === "contains" || (k === "text" && (node.kind === "contains" || "title" in node))) && typeof v === "string")
          return [k, redactText(v, opts)];
        if (k === "values" && node.kind === "oneOf" && Array.isArray(v))
          return [k, v.map((x) => scrub(String(x), here))];
        if (k === "deleted" && Array.isArray(v)) return [k, v.map((id) => inId(String(id)))];
        if (k === "id" && typeof v === "string") return [k, inId(v)];
        if (k === "dismissed" && Array.isArray(v))
          return [k, v.map((x) => redactDismissed(String(x), here, scrub))];
        if (k === "pathValues" && isPlainObject(v))
          return [k, Object.fromEntries(Object.entries(v).map(([name, x]) => [name, plain(String(x), `path ${name}`)]))];
        return [k, walk(v, here)];
      })
    );
  };
  const out = walk(value, "");
  if (!taken.size) return out;
  // Longest first, and a name that was cut ("LIVEpassw…") by what is left of it.
  const texts = [...taken].filter((t) => t.length >= 3).sort((x, y) => y.length - x.length);
  const placeholder = opts.placeholder ?? REDACTED_PLACEHOLDER;
  const clean = (text: string) =>
    texts.reduce((name, t) => {
      if (name.includes(t)) return name.split(t).join(placeholder);
      const cut = /(\S{4,})…/.exec(name)?.[1];
      const start = cut && [...cut].findIndex((_, i) => cut.length - i >= 4 && t.startsWith(cut.slice(i)));
      return cut && start !== undefined && Number(start) >= 0
        ? name.replace(`${cut}…`, `${cut.slice(0, Number(start))}${placeholder}`)
        : name;
    }, text);
  const names = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(names);
    if (!isPlainObject(node)) return node;
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => [
        k,
        (k === "name" || k === "label") && typeof v === "string" && !("kind" in node) ? clean(v) : names(v),
      ])
    );
  };
  return names(out);
}

/** A suggestion that was turned down is kept as a case value in JSON. */
function redactDismissed(text: string, place: string, scrub: (json: string, place: string) => string): string {
  try {
    const value = JSON.parse(text) as { json?: unknown };
    return typeof value.json === "string" ? JSON.stringify({ ...value, json: scrub(value.json, place) }) : text;
  } catch {
    return text;
  }
}

/** Redacts one top-level section of a parsed request (`headers`, `cookies`, `data`, ...). */
function redactSection(key: string, value: unknown, opts: RedactOptions): unknown {
  if (value === null || value === undefined) return value;
  // A JWT is a secret whatever name it sits under.
  return scrubTokensDeep(redactSectionByName(key, value, opts), makeSub(opts));
}

function redactSectionByName(key: string, value: unknown, opts: RedactOptions): unknown {
  const sub = makeSub(opts);

  if (key === "headers") {
    if (!isPlainObject(value)) return redactGeneric(value, opts, sub);
    const out: Record<string, unknown> = {};
    for (const [name, v] of Object.entries(value)) out[name] = redactHeaderValue(name, v, opts);
    return out;
  }
  if (key === "cookies") {
    if (typeof value === "string") return redactCookieString(value, opts);
    if (!isPlainObject(value)) return mapLeaves(value, sub);
    const out: Record<string, unknown> = {};
    for (const [name, v] of Object.entries(value))
      out[name] = isSecretCookie(name, v) ? mapLeaves(v, sub) : clone(v);
    return out;
  }
  if (key === "query_params" || key === "form_data") return redactKeyedRecord(value, sub, opts);
  if (key === "data" || key === "raw_data" || key === "data_raw") {
    if (typeof value === "string") return redactBodyString(value, opts);
    return redactJsonValue(value, sub, opts);
  }
  if (URL_FIELDS.has(key)) {
    if (typeof value !== "string") return clone(value);
    return key === "proxy" ? redactProxyString(value, opts) : redactUrlString(value, opts);
  }
  if (key === "path_parameters") {
    if (Array.isArray(value)) return value.map((item) => redactPathParameter(item, sub));
    return isPlainObject(value)
      ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactPathParameter(v, sub)]))
      : clone(value);
  }
  if (key === "test_design") return redactDesign(value, opts, sub);
  if (key === "auth_config" || key === "auth") return mapLeaves(value, sub, AUTH_CONFIG_SAFE_KEYS);
  if (CONFIG_SECTIONS.has(key)) return redactConfigSection(value, opts, sub);
  return redactGeneric(value, opts, sub);
}

/** The address repeats the value of a part that is a variable ({token}): it goes out there too when it is a secret. */
function hidePathSecrets(parsed: ParsedCurl, out: Record<string, unknown>, opts: RedactOptions): void {
  const { path_template: template, endpoint } = parsed;
  if (!template || !endpoint) return;
  const sources = parsed.test_design?.sources ?? {};
  const own = template.split(/[?#]/)[0]!.split("/");
  const sub = makeSub(opts);
  const path = endpoint.split(/[?#]/)[0]!;
  const shown = path.split("/");
  if (own.length !== shown.length) return;
  const next = shown.map((part, i) => {
    const name = /^\{([^{}]+)\}$/.exec(own[i]!)?.[1] ?? /^:([A-Za-z_][\w.-]*)$/.exec(own[i]!)?.[1];
    return name && part !== own[i] && (sources[`path ${name}`]?.kind === "secret" || isSecretName(name)) ? sub(safeDecode(part)) : part;
  });
  if (next.join("/") === path) return;
  const swap = (value: unknown) =>
    typeof value === "string" ? value.replace(path, () => next.join("/")) : value;
  for (const key of ["endpoint", "url"]) if (key in out) out[key] = swap(out[key]);
}

/** A copy of the parsed request with every secret value replaced. Keys, structure and non-secret values stay. */
export function redactParsedCurl<T extends ParsedCurl>(parsed: T, opts: RedactOptions = {}): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed as unknown as Record<string, unknown>)) {
    out[key] = redactSection(key, value, opts);
  }
  hidePathSecrets(parsed, out, opts);
  // A webhook's secret is its path, which the host-less endpoint fields don't show as a webhook on their own.
  const host = webhookHost(parsed);
  if (host) {
    const sub = makeSub(opts);
    for (const key of ["endpoint", "path_template"]) {
      const value = out[key];
      if (typeof value !== "string" || !value.startsWith("/")) continue;
      const scrubbed = scrubTokens(host + value, sub);
      if (scrubbed.startsWith(host)) out[key] = scrubbed.slice(host.length);
    }
  }
  return out as unknown as T;
}

/**
 * Redacts a single editor field given its dot path (`headers.Authorization`, `data.user.password`, `url`).
 * Returns the value unchanged when it is not secret.
 */
export function redactFieldValue(path: string, value: unknown, opts: RedactOptions = {}): unknown {
  const firstDot = path.indexOf(".");
  const root = firstDot < 0 ? path : path.slice(0, firstDot);
  const rest = firstDot < 0 ? "" : path.slice(firstDot + 1);
  if (!rest) return redactSection(root, value, opts);

  // Body paths nest (`data.a.b[0]`), and so do the parser's config groups (`proxy_config.basic.proxy`, whose keys
  // never contain dots); every other section is a flat record whose keys may contain dots.
  const keys =
    root === "data" || root === "raw_data"
      ? rest.split(/[.[\]]+/).filter(Boolean)
      : CONFIG_SECTIONS.has(root)
        ? rest.split(".")
        : [rest];
  let wrapped: unknown = value;
  for (let i = keys.length - 1; i >= 0; i--) wrapped = { [keys[i]!]: wrapped };

  let result: unknown = redactSection(root, wrapped, opts);
  for (const k of keys) {
    if (!isPlainObject(result)) return value;
    result = result[k];
  }
  return result;
}

/** True when masking this field would change what is shown. */
export function isSecretField(path: string, value: unknown): boolean {
  if (value === null || value === undefined) return false;
  return (
    JSON.stringify(redactFieldValue(path, value, { placeholder: MASK })) !== JSON.stringify(value)
  );
}

/**
 * Why a field is masked, in plain words ("the name looks like a secret"), for the editor to show beside the mask.
 * Only meaningful for a field that isSecretField reports as secret.
 */
export function secretReason(path: string, value: unknown): string {
  const firstDot = path.indexOf(".");
  const root = firstDot < 0 ? path : path.slice(0, firstDot);
  const rest = firstDot < 0 ? "" : path.slice(firstDot + 1);
  const name =
    rest
      .split(/[.[\]]+/)
      .filter(Boolean)
      .pop() ?? root;
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  const hasToken = (t: string) =>
    new RegExp(TOKEN_PATTERN.source).test(t) || new RegExp(WEBHOOK_PATTERN.source).test(t);

  if (root === "auth" || root === "auth_config") return "sign-in details are always hidden";
  if (root === "headers" && ALWAYS_SECRET_HEADERS.has(name.trim().toLowerCase())) {
    return name.toLowerCase().includes("cookie")
      ? "cookies often carry a session"
      : "this header carries credentials";
  }
  if (URL_FIELDS.has(name))
    return hasToken(text) ? "the address holds a token" : "the address holds a password or key";
  if (isSecretName(name)) return "the name looks like a secret";
  if (
    root === "cookies" &&
    nameWords(name).some((word) => SESSION_COOKIE_WORDS.has(word) || word.includes("sess"))
  ) {
    return "the name looks like a session cookie";
  }
  if (hasToken(text)) return "the value looks like a token or key";
  if (root === "cookies") return "the value looks like a random ID";
  return "it looks like a password, token or key";
}

// ── discovery ────────────────────────────────────────────────────────────────

export interface SecretField {
  /** Stable id for this field (JSON of its key path). */
  id: string;
  path: string[];
  /** Human-readable path, e.g. `headers.Authorization`. */
  label: string;
}

function walkDiff(original: unknown, masked: unknown, path: string[], found: SecretField[]): void {
  if (Array.isArray(original) && Array.isArray(masked)) {
    original.forEach((item, i) => walkDiff(item, masked[i], [...path, String(i)], found));
    return;
  }
  if (isPlainObject(original) && isPlainObject(masked)) {
    for (const k of Object.keys(original)) walkDiff(original[k], masked[k], [...path, k], found);
    return;
  }
  if (original !== masked && path.length > 0)
    found.push({
      id: JSON.stringify(path),
      path,
      // data_raw is the backend's text copy of the body: call it what the user knows it as.
      label: path[0] === "data_raw" ? ["Raw body", ...path.slice(1)].join(".") : path.join("."),
    });
}

/** Every leaf of the request whose value is secret. */
export function listSecretFields(
  parsed: ParsedCurl,
  masked: ParsedCurl = redactParsedCurl(parsed, { placeholder: MASK })
): SecretField[] {
  const found: SecretField[] = [];
  walkDiff(parsed, masked, [], found);
  return found;
}

/**
 * The request with secrets masked, except the fields whose ids are in `revealed`. `hidden` is the masked request where
 * more than the usual rules hide something.
 */
export function maskParsedCurl(
  parsed: ParsedCurl,
  revealed: ReadonlySet<string> = new Set(),
  hidden: ParsedCurl = redactParsedCurl(parsed, { placeholder: MASK })
): ParsedCurl {
  const masked = structuredClone(hidden) as unknown as Record<string, unknown>;
  if (revealed.size === 0) return masked as unknown as ParsedCurl;
  for (const field of listSecretFields(parsed, hidden)) {
    if (!revealed.has(field.id)) continue;
    let from: unknown = parsed;
    let to: unknown = masked;
    for (let i = 0; i < field.path.length - 1; i++) {
      const k = field.path[i]!;
      from = (from as Record<string, unknown>)[k];
      to = (to as Record<string, unknown>)[k];
    }
    const last = field.path[field.path.length - 1]!;
    (to as Record<string, unknown>)[last] = (from as Record<string, unknown>)[last];
  }
  return masked as unknown as ParsedCurl;
}

/** The secret substrings in a request, longest first, for scrubbing generated code. */
export function collectSecretValues(parsed: ParsedCurl): string[] {
  return redactParsedCurlWithSecrets(parsed).secrets;
}

/** The passwords in a proxy section: the userinfo of `proxy` URLs and the part after the first colon of `proxy_user`. */
function proxyPasswords(section: unknown): string[] {
  const out: string[] = [];
  const walk = (value: unknown, key: string): void => {
    if (Array.isArray(value)) value.forEach((item) => walk(item, key));
    else if (isPlainObject(value)) for (const [k, v] of Object.entries(value)) walk(v, k);
    else if (typeof value === "string") {
      const pairs: string[] = [];
      if (/^proxy$/i.test(key)) {
        const userinfo = /^(?:[A-Za-z][\w+.-]*:\/\/)?([^/\s]*)@[^@]*$/.exec(value.trim())?.[1];
        if (userinfo) pairs.push(userinfo, safeDecode(userinfo));
      } else if (CONFIG_USER_KEY.test(key)) pairs.push(value, safeDecode(value));
      for (const pair of pairs) {
        const colon = pair.indexOf(":");
        if (colon >= 0 && colon < pair.length - 1) out.push(pair.slice(colon + 1));
      }
    }
  };
  walk(section, "");
  return out;
}

/** redactParsedCurl and collectSecretValues in one walk of the request. */
export function redactParsedCurlWithSecrets<T extends ParsedCurl>(
  parsed: T,
  opts: RedactOptions = {}
): { redacted: T; secrets: string[] } {
  const found = new Set<string>();
  const redacted = redactParsedCurl(parsed, {
    ...opts,
    collect: (secret) => {
      found.add(secret);
      opts.collect?.(secret);
    },
  });
  // Proxy userinfo and --proxy-user are masked as one user:pass piece, but generated code passes the password
  // on its own (proxyAuthenticator("pu", "pw")), so it is a known secret by itself too.
  for (const pw of proxyPasswords(parsed.proxy_config)) found.add(pw);
  const secrets = [...found]
    .filter((s) => s.length >= MIN_KNOWN_SECRET_LENGTH)
    .sort((a, b) => b.length - a.length);
  return { redacted, secrets };
}

/**
 * A raw cURL command (any shell: bash, cmd, PowerShell) redacted for storage or display: by pattern,
 * and by value with the secrets of its parsed request, which catches shapes the patterns miss.
 */
export function redactCurlForRequest(
  curl: string,
  parsed: ParsedCurl | null | undefined,
  opts: RedactOptions = {}
): string {
  const knownSecrets = parsed ? collectSecretValues(parsed) : [];
  return redactCurlString(curl, {
    ...opts,
    knownSecrets: [...knownSecrets, ...(opts.knownSecrets ?? [])],
  });
}

// ── redaction markers ────────────────────────────────────────────────────────

/** How many redacted values (occurrences of the placeholder) a value contains. */
export function countRedactions(value: unknown): number {
  if (typeof value === "string") return value.split(REDACTED_PLACEHOLDER).length - 1;
  if (Array.isArray(value)) return value.reduce<number>((n, item) => n + countRedactions(item), 0);
  if (isPlainObject(value))
    return Object.values(value).reduce<number>((n, item) => n + countRedactions(item), 0);
  return 0;
}

/** Backend bookkeeping fields: copies of the body, never shown or edited, so they never need re-entry. */
export const INTERNAL_FIELDS: readonly string[] = ["data_raw", "data_type", "form_data_literal", "data_binary_files"];

/** Redactions in the fields the user can see and edit (internal copies of the body are not counted). */
export function countVisibleRedactions(parsed: unknown): number {
  if (!isPlainObject(parsed)) return countRedactions(parsed);
  return visibleFields(parsed).reduce<number>((n, [, value]) => n + countRedactions(value), 0);
}

/**
 * The top-level fields the editor offers for editing. The parser's notes are read only, and the whole URL is not a
 * row where its parts are there (it is rebuilt from them), so neither can be entered again.
 */
export function visibleFields(parsed: Record<string, unknown>): Array<[string, unknown]> {
  const hasParts = !!parsed.base_url && !!parsed.endpoint;
  return Object.entries(parsed).filter(
    ([key]) => !INTERNAL_FIELDS.includes(key) && key !== "warnings" && !(key === "url" && hasParts)
  );
}

export function containsRedaction(value: unknown): boolean {
  return countRedactions(value) > 0;
}

/** True for a leaf value that is (or contains) the persisted redaction placeholder. */
export function isRedactedValue(value: unknown): boolean {
  return typeof value === "string" && value.includes(REDACTED_PLACEHOLDER);
}

/** True when an odd number of unescaped `"` come before `index` on its line. */
function insideDoubleQuotes(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf("\n", index - 1) + 1;
  let open = false;
  for (let i = lineStart; i < index; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (c === '"') open = !open;
  }
  return open;
}

/** The Slack or Discord webhook host of a parsed request, when its URL is one. */
function webhookHost(parsed: ParsedCurl): string | undefined {
  const fields = parsed as unknown as Record<string, unknown>;
  for (const key of ["url", "base_url"]) {
    const value = fields[key];
    if (typeof value !== "string") continue;
    const host = /^(?:[A-Za-z][\w+.-]*:\/\/)?(?:[^/@\s]*@)?([^/:?#\s]+)/
      .exec(value)?.[1]
      ?.toLowerCase();
    if (host === "hooks.slack.com") return "hooks.slack.com";
    if (host === "discord.com" || host === "discordapp.com" || host === "www.discord.com")
      return "discord.com";
  }
  return undefined;
}
