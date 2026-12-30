/**
 * Values that an imported file calls secret, found again in a command the file does not know: another one they were
 * pasted into, or the same one after an edit. Only values are looked at, never names of fields, and never the host.
 */
import type { ParsedCurl } from "@/types/curl";
import type { Place, Source } from "@/types/design";
import { bodyText } from "@/lib/codegen/model";
import { linkName, placeText, settingName } from "./importDesign";
import { bodyKind, listPlaces } from "./places";
import { namePathPart, pathParts } from "./sources";

export interface KnownSecret {
  name: string;
  value: string;
}

/** Too short, a plain word or an address: found in another command, it is most likely not the secret. */
const saysNothing = (value: string): boolean =>
  value.length < 8 || /^[a-z]{1,15}$/i.test(value) || /^\w+:\/\/[^@?]*$/.test(value);

const plain = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The value where it is no piece of a longer word or number. */
const asWord = (value: string): string => `(?<![A-Za-z0-9])${plain(value)}(?![A-Za-z0-9])`;

export function withKnownSecrets(
  parsed: ParsedCurl,
  known: readonly KnownSecret[]
): { parsed: ParsedCurl; used: KnownSecret[] } {
  const telling = known
    .filter((s) => !saysNothing(s.value))
    .sort((a, b) => b.value.length - a.value.length)
    .map((s) => ({ ...s, word: new RegExp(asWord(s.value)) }));
  // Most commands hold none of them.
  if (!telling.length) return { parsed, used: [] };
  const used = new Set<(typeof telling)[number]>();
  const secretIn = (text: string) => {
    const secret = telling.find((s) => text.includes(s.value) && s.word.test(text));
    if (secret) used.add(secret);
    return secret;
  };

  let out = parsed;
  for (const part of pathParts(parsed)) {
    const secret = part.name ? undefined : secretIn(part.value);
    if (!secret) continue;
    const base = linkName(secret.name) + (part.value === secret.value ? "" : "Part");
    const taken = new Set((out.path_parameters ?? []).map(String));
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}${n}`;
    out = namePathPart(out, part.index, name);
  }

  const sources: Record<Place, Source> = {};
  for (const p of listPlaces(out)) {
    if (p.type !== "text" && p.type !== "number") continue;
    const text = placeText(p.json);
    const secret = secretIn(text);
    // A place that is secret by its name, or that has a source, is already looked after.
    if (!secret || p.secret || out.test_design?.sources?.[p.place]) continue;
    const name =
      text === secret.value
        ? secret.name
        : p.kind === "path"
          ? p.label
          : `${secret.name} ${p.label}`;
    sources[p.place] = { kind: "secret", name: settingName(name) };
  }
  const user = out.auth_config?.user;
  const own = typeof user === "string" ? secretIn(user) : undefined;
  if (own)
    sources["auth user"] = {
      kind: "secret",
      name: settingName(user === own.value ? own.name : `${own.name} user`),
    };
  if (Object.keys(sources).length)
    out = {
      ...out,
      test_design: { ...out.test_design, sources: { ...sources, ...out.test_design?.sources } },
    };

  // A body that is only text has no places: the name goes in, and the ready list says what is missing.
  if (bodyKind(out) === "text") {
    const before = bodyText(out.data);
    if (secretIn(before)) {
      const data = withNames(before, [...used]);
      out = { ...out, data, ...(out.data_raw !== undefined && { data_raw: data }) };
    }
  }
  return { parsed: out, used: [...used].map(({ name, value }) => ({ name, value })) };
}

/** The text with {{name}} for each of these values. */
export const withNames = (text: string, secrets: readonly KnownSecret[]): string =>
  secrets.reduce(
    (now, { name, value }) =>
      saysNothing(value) || !now.includes(value)
        ? now
        : now.replace(
            // Not a field's name ("password": …, password=…), and not a host.
            new RegExp(`${asWord(value)}(?!\\\\*["']?\\s*[:=])`, "g"),
            (whole, at: number) =>
              /:\/\/[^\s/?#'"@]*$/.test(now.slice(Math.max(0, at - 300), at)) &&
              !/^[^\s/?#'"]*@/.test(now.slice(at + whole.length, at + whole.length + 300))
                ? whole
                : `{{${name}}}`
          ),
    text
  );
