/** Where a value of a request comes from: the editor's rows, the parts of its address, and equal values elsewhere. */
import type { BatchItem } from "@/types/batch";
import type { ParsedCurl } from "@/types/curl";
import type { Place, Source, UniqueKind } from "@/types/design";
import { toSegments, type FieldPath } from "@/lib/utils/fieldPath";
import { collectSecretValues } from "@/lib/utils/redaction";
import { isMultipart, isFormUrlencoded } from "@/lib/codegen/model";
import { valuesAsVariable } from "./editCases";
import { listPlaces, type PlaceInfo } from "./places";

const pointerKey = (key: string): string => key.replace(/~/g, "~0").replace(/\//g, "~1");

/** The place an editor row stands for, or null for a row that is not a value of its own (the method, a flag). */
export function placeOfPath(parsed: ParsedCurl, path: FieldPath): Place | null {
  const [section, ...rest] = toSegments(path);
  const key = rest[0];
  if (section === "data") {
    if (!rest.length || isFormUrlencoded(parsed) || isMultipart(parsed)) return null;
    return typeof parsed.data === "object" ? `/${rest.map(pointerKey).join("/")}` : null;
  }
  if (key === undefined) return null;
  switch (section) {
    case "headers":
      return rest.length === 1 ? `header ${key}` : null;
    case "cookies":
      return rest.length === 1 ? `cookie ${key}` : null;
    case "query_params": {
      const value = parsed.query_params?.[key];
      if (Array.isArray(value) && rest.length === 1) return null;
      const n = Number(rest[1] ?? 0);
      return n ? `query ${key}#${n + 1}` : `query ${key}`;
    }
    case "form_data":
      return rest.length === 1 ? `part ${key}` : null;
    default:
      return null;
  }
}

export const UNIQUE_NAMES: Record<UniqueKind, string> = {
  email: "Email address",
  text: "Text",
  digits: "Digits",
  uuid: "UUID",
  now: "Current time (ISO)",
  date: "Today's date",
  epoch: "Current time in milliseconds",
  seconds: "Current time in seconds",
  days: "A date some days from today",
};

/** The source in a few words, for the value's row. */
export function describeSource(source: Source): string {
  switch (source.kind) {
    case "fixed":
      return "Fixed";
    case "setting":
      return `Setting ${source.name}`;
    case "secret":
      return `Secret ${source.name}`;
    case "unique":
      return `New each run: ${UNIQUE_NAMES[source.make].toLowerCase()}`;
    case "custom":
      return "Your own code";
  }
}

/** What an editor row says about its value; null when the value is written into the test as it is. */
export function valueSource(
  parsed: ParsedCurl,
  path: FieldPath
): { text: string | null; secret: boolean; heldBy: string | null } | null {
  const { sources, secretNames } = parsed.test_design ?? {};
  if (!sources && !secretNames) return null;
  const place = placeOfPath(parsed, path);
  if (place === null) return null;
  const source = sources?.[place];
  const heldBy = source?.kind === "secret" ? source.name : (secretNames?.[place] ?? null);
  return source || heldBy
    ? { text: source ? describeSource(source) : null, secret: source?.kind === "secret", heldBy }
    : null;
}

/** An example of the shape a "new each run" value has; the real one is made while the test runs. */
export function uniqueExample(
  source: Extract<Source, { kind: "unique" }>,
  now = new Date()
): string {
  const random = "3f9c1a7be25d";
  const day = (by: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + by);
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      .map((n) => String(n).padStart(2, "0"))
      .join("-");
  };
  const text = (prefix: string, longest: number) => {
    const room = longest - prefix.length;
    return room < 6 ? random.slice(0, Math.max(1, longest)) : prefix + random.slice(0, room);
  };
  switch (source.make) {
    case "email":
      return `${text("test-", (source.length ?? 254) - 12)}@example.com`;
    case "text":
      return text(source.prefix ?? "test-", source.length ?? 254);
    case "digits":
      return "4817203956281740365912847"
        .slice(0, source.length ?? 10)
        .padEnd(source.length ?? 10, "7");
    case "uuid":
      return "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
    case "now":
      return now.toISOString().replace(/\.\d+Z$/, "Z");
    case "date":
      return day(0);
    case "epoch":
      return String(now.getTime());
    case "seconds":
      return String(Math.floor(now.getTime() / 1000));
    case "days":
      return day(source.days ?? 1);
  }
}

const NEW_BY_NAME = /idempotency|request.?id|correlation|trace.?id/i;
const REFERENCE = /^(user|login).?name$|reference|(^|[^a-z])ref($|[^a-z])/i;

/** As many digits as the number has, and enough to be new each time. */
export const digitsIn = (json: string): number =>
  Math.min(15, Math.max(6, json.replace(/\D/g, "").length));

/** What a value looks like it should be made as, or null when nothing speaks for making it new. */
export function suggestUnique(info: PlaceInfo): Extract<Source, { kind: "unique" }> | null {
  if (info.type !== "text" && info.type !== "number") return null;
  const text = plainText(info.json);
  // Only digits fit where a number stands.
  if (info.type === "number")
    return NEW_BY_NAME.test(info.label) || REFERENCE.test(info.label)
      ? { kind: "unique", make: "digits", length: digitsIn(info.json) }
      : null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text))
    return { kind: "unique", make: "uuid" };
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) return { kind: "unique", make: "email" };
  if (NEW_BY_NAME.test(info.label)) return { kind: "unique", make: "uuid" };
  if (REFERENCE.test(info.label))
    return /^\d+$/.test(text)
      ? { kind: "unique", make: "digits", length: text.length }
      : { kind: "unique", make: "text", prefix: /^[A-Za-z]+[-_]?/.exec(text)?.[0] ?? "test-" };
  return null;
}

/** A JSON text as the plain text of the value. */
export const plainText = (json: string): string =>
  json.startsWith('"') ? (JSON.parse(json) as string) : json;

export function withSource(parsed: ParsedCurl, place: Place, source: Source | null): ParsedCurl {
  const { [place]: old, ...rest } = parsed.test_design?.sources ?? {};
  if (!source && !old) return parsed;
  const sources = source ? { ...rest, [place]: source } : rest;
  const { sources: _all, ...design } = parsed.test_design ?? {};
  const info =
    source?.kind === "secret" && design.cases && listPlaces(parsed).find((p) => p.place === place);
  if (info) design.cases = valuesAsVariable(design.cases!, info);
  return {
    ...parsed,
    test_design: { ...design, ...(Object.keys(sources).length && { sources }) },
  };
}

export interface SamePlace {
  item: string;
  name: string;
  place: Place;
}

/** Other places with the same value, in this request and the others. Short plain words are everywhere, so they don't count. */
export function sameValues(
  items: readonly BatchItem[],
  from: { item: string; place: Place },
  json: string,
  /** The user has ticked requests to change, so a short value under the same name is meant too. */
  asked = false
): SamePlace[] {
  const text = plainText(json);
  if (asked ? text === "" : text.length < 3 || /^(true|false|null|\d{1,2})$/.test(text)) return [];
  const label = labelKey(from.place);
  return items.flatMap((item) =>
    listPlaces(item.parsed).flatMap((p) =>
      p.type !== "object" &&
      p.type !== "list" &&
      p.type !== "file" &&
      !(item.id === from.item && p.place === from.place) &&
      plainText(p.json) === text &&
      // A short value means the same thing only under the same name.
      (text.length >= 6 || labelKey(p.place) === label)
        ? [{ item: item.id, name: item.name, place: p.place }]
        : []
    )
  );
}

const labelKey = (place: Place): string =>
  place
    .split(/[ /]/)
    .pop()!
    .replace(/#\d+$/, "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toLowerCase();

// ── the address ──────────────────────────────────────────────────────────────

export interface PathPart {
  index: number;
  text: string;
  /** The name of a part that is a variable. */
  name: string | null;
  value: string;
}

const nameOf = (part: string): string | null =>
  /^\{([^{}]+)\}$/.exec(part)?.[1] ?? /^:([A-Za-z_][\w.-]*)$/.exec(part)?.[1] ?? null;

export function pathParts(parsed: ParsedCurl): PathPart[] {
  const values = parsed.test_design?.pathValues ?? {};
  return (parsed.path_template || parsed.endpoint || "").split("/").flatMap((text, index) => {
    if (!text) return [];
    const name = nameOf(text);
    return [{ index, text, name, value: name ? (values[name] ?? "") : decode(text) }];
  });
}

const decode = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** /users/123/orders and 123 → userId, from the part before it. */
export function suggestPathName(parts: readonly PathPart[], part: PathPart): string {
  const before = parts[parts.indexOf(part) - 1];
  const word = before && !before.name ? before.text.replace(/[^A-Za-z]/g, "") : "";
  const base = word ? `${word.replace(/ies$/, "y").replace(/(?<=[^s])s$/, "")}Id` : "id";
  const name = base[0]!.toLowerCase() + base.slice(1);
  const taken = new Set(parts.map((p) => p.name));
  if (!taken.has(name)) return name;
  let n = 2;
  while (taken.has(`${name}${n}`)) n++;
  return `${name}${n}`;
}

/** Whether a part looks like an ID: a number, a UUID, or letters with digits. */
export const looksLikeId = (text: string): boolean =>
  /^\d+$/.test(text) ||
  /^[0-9a-f-]{20,}$/i.test(text) ||
  (/\d{3}/.test(text) && !/^v\d+$/i.test(text));

/** The part becomes a variable that keeps its text as the value. */
export function namePathPart(parsed: ParsedCurl, index: number, name: string): ParsedCurl {
  const own = (parsed.path_template || parsed.endpoint || "").split("/");
  const given = own[index];
  if (!given) return parsed;
  const old = nameOf(given);
  const { [old ?? ""]: oldValue, ...values } = parsed.test_design?.pathValues ?? {};
  own[index] = `{${name}}`;
  const names = (parsed.path_parameters ?? []).map(String).filter((n) => n !== old && n !== name);
  return {
    ...parsed,
    path_template: own.join("/"),
    path_parameters: [...names, name],
    test_design: {
      ...parsed.test_design,
      pathValues: { ...values, [name]: old ? (oldValue ?? "") : decode(given) },
    },
  };
}

/** The part is plain text again, with the variable's value. */
export function fixPathPart(parsed: ParsedCurl, index: number): ParsedCurl {
  const own = (parsed.path_template || "").split("/");
  const name = nameOf(own[index] ?? "");
  if (!name) return parsed;
  const { [name]: value = "", ...values } = parsed.test_design?.pathValues ?? {};
  if (!value) return parsed;
  own[index] = encodeURIComponent(value);
  return {
    ...parsed,
    path_template: own.join("/"),
    path_parameters: (parsed.path_parameters ?? []).filter((n) => String(n) !== name),
    test_design: { ...withSource(parsed, `path ${name}`, null).test_design, pathValues: values },
  };
}

export const setPathValue = (parsed: ParsedCurl, name: string, value: string): ParsedCurl => ({
  ...parsed,
  test_design: {
    ...parsed.test_design,
    pathValues: { ...parsed.test_design?.pathValues, [name]: value },
  },
});

/**
 * Keeps the address, its template and the values of its variables telling the same story after an edit: a new value
 * shows in the address, and an address typed by hand gives the variables their new values, or drops the ones it no
 * longer has.
 */
export function syncPath(before: ParsedCurl, after: ParsedCurl): ParsedCurl {
  const template = after.path_template;
  // A whole address typed as the endpoint is split into its parts first.
  if (!template || /^https?:\/\//i.test(after.endpoint ?? "")) return after;
  const values = after.test_design?.pathValues;
  if (after.endpoint !== before.endpoint && template === before.path_template) {
    const own = template.split("/");
    // {{id}}, as Postman writes a variable, is {id} here.
    const typed = (after.endpoint ?? "")
      .split(/[?#]/)[0]!
      .replace(/\{\{\s*\$?([^{}]+?)\s*\}\}/g, "{$1}")
      .split("/");
    const fits =
      own.length === typed.length &&
      // Another name typed over a variable is another variable.
      own.every((part, i) => {
        const [name, now] = [nameOf(part), nameOf(typed[i]!)];
        return name === null ? part === typed[i] : now === null || now === name;
      });
    if (!fits) {
      // The other variables stay where their value still stands.
      const given = new Set(typed.map(nameOf));
      const parts = typed.map((part, i) => {
        const name = own.length === typed.length ? nameOf(own[i]!) : null;
        return name &&
          !given.has(name) &&
          values?.[name] &&
          encodeURIComponent(values[name]) === part
          ? own[i]!
          : part;
      });
      const names = parts.flatMap((part) => nameOf(part) ?? []);
      return {
        ...after,
        path_template: parts.join("/"),
        path_parameters: names,
        ...(values && {
          test_design: {
            ...after.test_design,
            pathValues: Object.fromEntries(
              Object.entries(values).filter(
                ([n]) => names.includes(n) && !typed.some((p) => nameOf(p) === n)
              )
            ),
          },
        }),
      };
    }
    const next: Record<string, string> = { ...values };
    own.forEach((part, i) => {
      const name = nameOf(part);
      if (!name) return;
      if (nameOf(typed[i]!) === null) next[name] = decode(typed[i]!);
      else delete next[name];
    });
    return values || Object.keys(next).length
      ? { ...after, test_design: { ...after.test_design, pathValues: next } }
      : after;
  }
  if (
    after.endpoint === before.endpoint &&
    (values !== before.test_design?.pathValues || template !== before.path_template)
  ) {
    const endpoint = template
      .split("/")
      .map((part) => {
        const name = nameOf(part);
        const value = name ? values?.[name] : undefined;
        return value ? encodeURIComponent(value) : part;
      })
      .join("/");
    return endpoint === after.endpoint ? after : { ...after, endpoint };
  }
  return after;
}

/**
 * What a request sends as a secret, as it stands there: "Bearer key", a password. A user name is none, unless there is
 * no real password with it: some APIs take their key as "key:" or "key:x".
 */
export const secretTexts = (parsed: ParsedCurl): string[] => {
  const { user, password } = (parsed.auth_config ?? {}) as { user?: unknown; password?: unknown };
  const alone = typeof password !== "string" || password.length < 2;
  return [
    ...collectSecretValues(parsed).filter((text) => text !== user),
    ...[password, alone ? user : ""].filter((text) => typeof text === "string"),
    ...listPlaces(parsed).flatMap((p) => (p.secret ? [plainText(p.json)] : [])),
  ].filter(Boolean);
};

/** A shorter text, a number or a yes stands in too many places to say anything. */
const telling = (text: string) => text.length > 5 && !/^\d{1,6}$/.test(text);

/** The words of "sid=key; theme=dark" that can be a key. */
const wordsOf = (text: string): string[] =>
  [
    ...text.split(/[\s:;,"'<>&?]+/).flatMap((word) => [word, word.slice(word.indexOf("=") + 1)]),
    ...text.split(/[\s:;,"'<>&?=/]+/),
  ].filter(telling);

/** A "code" or "key" by that name alone: a one-time code, or just as well the code of a product, a project's key. */
export const maybeSecret = ({ label }: PlaceInfo) => /^(code|key)$/i.test(label);

/** The places whose value anyone may read. A "code" is one when the user made it a setting. */
export const openPlaces = (parsed: ParsedCurl): PlaceInfo[] =>
  listPlaces(parsed).filter((p) =>
    p.secret
      ? maybeSecret(p) && parsed.test_design?.sources?.[p.place]?.kind === "setting"
      : !p.holds
  );

interface Known {
  /** In a place that sounds like one. */
  sent: ReadonlySet<string>;
  /** Kept in a variable. */
  chosen: ReadonlySet<string>;
  /** In a place that everyone sees. */
  open: ReadonlySet<string>;
}
const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

const secretsOf = new WeakMap<ParsedCurl, Known>();

function secretsIn(parsed: ParsedCurl): Known {
  const before = secretsOf.get(parsed);
  if (before) return before;
  // What the user chose can be a longer text with the key in it.
  const chosen = listPlaces(parsed).filter(
    (p) => parsed.test_design?.sources?.[p.place]?.kind === "secret"
  );
  const known = {
    sent: new Set(
      secretTexts(parsed)
        .map((text) => text.trim())
        .filter(telling)
    ),
    chosen: new Set(
      chosen.flatMap((p) => {
        const text = plainText(p.json);
        return [text.trim(), ...wordsOf(text)].filter(telling);
      })
    ),
    open: new Set([
      ...(parsed.endpoint ?? "").split("/").map(decoded),
      ...openPlaces(parsed).map((p) => plainText(p.json).trim()),
    ]),
  };
  secretsOf.set(parsed, known);
  return known;
}

/** Whether a value stands in one of these requests where everyone sees it. */
export const openIn = (items: ReadonlyArray<{ parsed: ParsedCurl }>) => {
  const all = items.map(({ parsed }) => secretsIn(parsed).open);
  return (value: string): boolean => all.some((open) => open.has(value.trim()));
};

/**
 * Whether a value is a secret in one of these requests. A text that also stands openly in one is only a secret when it
 * is kept in a variable: "PROD-1001" can be some other request's "code".
 */
export const secretIn = (items: ReadonlyArray<{ parsed: ParsedCurl }>) => {
  const all = items.map(({ parsed }) => secretsIn(parsed));
  return (value: string): boolean => {
    const text = value.trim();
    return (
      all.some((known) => known.chosen.has(text)) ||
      (all.some((known) => known.sent.has(text)) && !all.some((known) => known.open.has(text)))
    );
  };
};
