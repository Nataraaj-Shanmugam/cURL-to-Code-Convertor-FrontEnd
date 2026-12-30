import type { ParsedCurl } from "@/types/curl";
import type { SuiteDesign } from "@/types/design";
import { hostSettings } from "@/lib/codegen/hosts";
import {
  REDACTED_PLACEHOLDER,
  isSecretCookie,
  isSecretName,
  redactText,
} from "@/lib/utils/redaction";
import { chosenSecretValues, maskValues } from "./setValue";
import { openIn, secretIn, secretTexts } from "./sources";

/** apiKey and API_KEY are one name. */
const bare = (name: string) => name.replace(/[^a-z0-9]/gi, "").toUpperCase();

const decoded = (base64: string): string => {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
  } catch {
    return "";
  }
};

const encoded = (text: string): string =>
  btoa(Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join(""));

const percentDecoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The ways one secret can be typed again: the whole header, the key in it, "Basic dXNlcjpwYXNz" or its password. */
function shapesOf(text: string, encodedOnly?: ReadonlySet<string>): string[] {
  const [, scheme = "", key = ""] = /^\s*([A-Za-z][\w.-]*)\s+(\S+)\s*$/.exec(text) ?? [];
  const pair = scheme.toLowerCase() === "basic" ? decoded(key) : "";
  const at = pair.indexOf(":");
  const password = pair.slice(at + 1);
  return [
    text,
    ...(encodedOnly?.has(text) ? [] : [percentDecoded(text)]),
    text.replace(/^"(.*)"$/s, "$1"),
    ...(key ? [key] : []),
    // "KEY:" and "KEY:x" are a key and no password.
    ...(at >= 0 ? [pair, password.length < 2 ? pair.slice(0, at) : password] : []),
    ...[
      ...text.matchAll(/(?<![\w-])(?:signature|response|[\w-]{0,40}(?:key|token))="?([^",\s&]+)/gi),
    ].map((m) => m[1]!),
  ];
}

/** What -u user:password is in the header. */
const basicPair = ({ auth_config: auth }: ParsedCurl): string[] =>
  typeof auth?.user === "string" && typeof auth.password === "string"
    ? [encoded(`${auth.user}:${auth.password}`)]
    : [];

/**
 * "staging", "Password", "1" or "true" stands in many a name, and a short number is just as well a port: they say
 * nothing about the secret there.
 */
const saysNothing = (value: string) =>
  value.length < 4 || /^([a-z]{1,12}|[A-Z]{1,12}|[A-Z][a-z]{1,11}|\d{1,5})$/.test(value);

/** region=ap-south-1: a cookie of no secret name with words in it. */
const plainCookies = (parsed: ParsedCurl): Set<string> =>
  new Set(
    Object.entries(parsed.cookies ?? {}).flatMap(([name, value]) =>
      typeof value === "string" &&
      !isSecretCookie(name, "") &&
      /^[a-z]{1,12}([-_. ]([a-z]{1,12}|\d{1,3}))*$/i.test(value)
        ? [value]
        : []
    )
  );

/** tz=Asia%2FKolkata: hidden as it stands, but Asia/Kolkata is no secret where the cookie's name isn't one's. */
const ordinaryCookies = (parsed: ParsedCurl): Set<string> =>
  new Set(
    Object.entries(parsed.cookies ?? {}).flatMap(([name, value]) =>
      typeof value === "string" &&
      !isSecretCookie(name, "") &&
      !/[A-Za-z0-9_-]{16}/.test(percentDecoded(value))
        ? [value]
        : []
    )
  );

const perRequest = new WeakMap<ParsedCurl, { sent: string[]; chosen: string[] }>();
const secretsOf = (parsed: ParsedCurl) => {
  let known = perRequest.get(parsed);
  if (!known) {
    const plain = plainCookies(parsed);
    const ordinary = ordinaryCookies(parsed);
    known = {
      sent: [...secretTexts(parsed), ...basicPair(parsed)]
        .filter((text) => !plain.has(text))
        .flatMap((text) => shapesOf(text, ordinary))
        .filter((text) => !saysNothing(text)),
      chosen: chosenSecretValues(parsed)
        .flatMap((text) => shapesOf(text))
        .filter((text) => text.length > 3 && !(saysNothing(text) && !/^\d+$/.test(text))),
    };
    perRequest.set(parsed, known);
  }
  return known;
};

/** Takes the requests' own secrets out of a text of the suite, wherever they stand in it. */
function hider(suite: SuiteDesign, items: ReadonlyArray<{ parsed: ParsedCurl }>) {
  const known = items.map(({ parsed }) => secretsOf(parsed));
  const chosen = new Set(known.flatMap((k) => k.chosen));
  // What another request shows openly is no secret of a name.
  const open = openIn(items);
  const all = [...new Set([...chosen, ...known.flatMap((k) => k.sent)])].filter(
    (v) => chosen.has(v) || !open(v)
  );
  // Most suites repeat none of them, and one look at the whole text tells.
  const text = JSON.stringify(suite);
  const values = all.filter((v) =>
    /^\w+$/.test(v) ? text.includes(v) : maskValues(text, [v], REDACTED_PLACEHOLDER, true) !== text
  );
  return (words: string) =>
    values.length ? maskValues(words, values, REDACTED_PLACEHOLDER, true) : words;
}

/** The same for an address of the API: which host it is, the requests show anyway. */
const safeAddress = (address: string, safe: (text: string) => string): string => {
  const [origin = ""] = /^https?:\/\/[^/?#@\s]+(?=[/?#]|$)/i.exec(address) ?? [];
  return origin + safe(address.slice(origin.length));
};

/** What the user typed as words (names, tags, the form of their framework) without secrets. */
function safeWords(suite: SuiteDesign, safe: (text: string) => string): SuiteDesign {
  /** The value a step waits for is JSON, and stays JSON. */
  const safeJson = (json: string) => {
    const text = safe(json);
    return text === json || json.startsWith('"') ? text : JSON.stringify(REDACTED_PLACEHOLDER);
  };
  const deep = (value: unknown): unknown =>
    typeof value === "string"
      ? safe(value)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [safe(k), deep(v)]))
        : value;
  const words = {
    name: safe(suite.name),
    flows: suite.flows.map((flow) => ({
      ...flow,
      name: safe(flow.name),
      ...(flow.tags && { tags: flow.tags.map(safe) }),
      steps: flow.steps.map((s) =>
        s.wait ? { ...s, wait: { ...s.wait, value: safeJson(s.wait.value) } } : s
      ),
      links: flow.links.map((link) => ({
        ...link,
        source:
          link.source.kind === "body" && link.source.item
            ? {
                ...link.source,
                item: { ...link.source.item, value: safeJson(link.source.item.value) },
              }
            : link.source,
        uses: link.uses.map((use) => ({
          ...use,
          ...(use.before && { before: safe(use.before) }),
          ...(use.after && { after: safe(use.after) }),
        })),
      })),
    })),
    environments: suite.environments.map((e) => ({
      name: safe(e.name),
      values: Object.fromEntries(Object.entries(e.values).map(([name, v]) => [safe(name), v])),
    })),
    hosts: Object.fromEntries(
      Object.entries(suite.hosts).map(([address, setting]) => [
        safeAddress(address, safe),
        deep(setting),
      ])
    ) as SuiteDesign["hosts"],
    framework: deep(suite.framework) as SuiteDesign["framework"],
    ...(suite.collections && {
      collections: Object.fromEntries(
        Object.entries(suite.collections).map(([id, imported]) => [
          id,
          Object.fromEntries(
            Object.entries(imported).map(([name, held]) => [
              safe(name),
              Object.fromEntries(Object.entries(held).map(([k, v]) => [safe(k), v])),
            ])
          ),
        ])
      ),
    }),
  };
  const same = Object.entries(words).every(
    ([key, value]) => JSON.stringify(value) === JSON.stringify(suite[key as keyof SuiteDesign])
  );
  return same ? suite : { ...suite, ...words };
}

/**
 * The suite's own data without secrets, for anything that leaves the page's memory. The environments table is for
 * settings; a token typed there under a secret's name is left out, and so is a setting that became a secret since. One
 * hidden in a longer text is masked. A host keeps its values whatever it is called: AUTH_BASE_URL is an address.
 */
export function safeSuite(
  given: SuiteDesign,
  items: ReadonlyArray<{ parsed: ParsedCurl }>
): SuiteDesign {
  const safe = hider(given, items);
  const suite = safeWords(given, safe);
  const hosts = new Set(
    hostSettings(
      items.map((i) => i.parsed.base_url || ""),
      suite.hosts
    ).values()
  );
  const secrets = new Set(
    items.flatMap((i) =>
      Object.values(i.parsed.test_design?.sources ?? {}).flatMap((s) =>
        s.kind === "secret" ? [s.name] : []
      )
    )
  );
  // The user can have made one of these values a secret since, under another name. It is one in every environment.
  const hides = secretIn(items);
  const secretNames = new Set([...secrets].map(bare));
  for (const values of [
    ...suite.environments.map((e) => e.values),
    ...Object.values(suite.collections ?? {}).flatMap((imported) => Object.values(imported)),
  ])
    for (const [name, value] of Object.entries(values))
      if (hides(value)) secretNames.add(bare(name));
  let changed = false;
  const environments = suite.environments.map((environment) => {
    const values = Object.fromEntries(
      Object.entries(environment.values).flatMap(([name, value]) => {
        const address = hosts.has(name) || /^https?:\/\//i.test(value);
        if (!hosts.has(name) && (secretNames.has(bare(name)) || (isSecretName(name) && !address))) {
          changed = true;
          return [];
        }
        const shown = redactText(value);
        const text = hosts.has(name) ? safeAddress(shown, safe) : safe(shown);
        if (text !== value) changed = true;
        return [[name, text]];
      })
    );
    return { ...environment, values };
  });
  const collections =
    suite.collections &&
    Object.fromEntries(
      Object.entries(suite.collections).map(([id, imported]) => [
        id,
        Object.fromEntries(
          Object.entries(imported).map(([environment, values]) => [
            environment,
            Object.fromEntries(
              Object.entries(values).filter(([name, value]) => {
                const kept = !secretNames.has(bare(name)) && safe(redactText(value)) === value;
                if (!kept) changed = true;
                return kept;
              })
            ),
          ])
        ),
      ])
    );
  return changed ? { ...suite, environments, ...(collections && { collections }) } : suite;
}
