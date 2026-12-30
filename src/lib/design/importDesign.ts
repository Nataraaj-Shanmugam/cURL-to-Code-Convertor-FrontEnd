/** What an import knows beside the cURL command, put on the parsed request: checks, sources, notes, flow links. */
import type { ParsedCurl } from "@/types/curl";
import type {
  Check,
  Flow,
  FlowLink,
  KeptNote,
  LinkSource,
  Place,
  Source,
  SpecRules,
  TestDesign,
} from "@/types/design";
import { locateJson } from "@/lib/codegen/bodyText";
import { bodyText, isFormUrlencoded, isMultipart, notTheSystems } from "@/lib/codegen/model";
import { isSecretName } from "@/lib/utils/redaction";
import { readAnswer, proposeChecks, shapeOf, checkKey, type Proposal } from "./answer";
import { looksLikeSignIn } from "./flows";
import { listPlaces } from "./places";
import { setValue } from "./setValue";
import { namePathPart, pathParts } from "./sources";

export interface ImportedDesign {
  /** What the source's own checks say. */
  checks?: Array<Proposal["check"]>;
  status?: number[];
  notes?: KeptNote[];
  spec?: SpecRules;
  /** A saved example or a recorded answer: read for checks, then dropped. */
  sample?: { status: number | null; headers: Array<[string, string]>; body: string };
  /** Values the request's script stores for later ones. */
  stored?: Array<{ name: string; source: LinkSource }>;
  /** Variables that the source itself marks as secret, with their values and what stands for them in `marked`. */
  secrets?: Array<{ name: string; value: string; mark: string }>;
  /** The command with those marks, and the command (`of`) it was made beside. */
  marked?: { curl: string; of: string };
  /** Variables that the source marks as secret but has no value for. */
  missingSecrets?: string[];
  /** Variables and headers the pre-request script signs. */
  signs?: string[];
}

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g;
const WHOLE = /^\{\{\s*([^{}]+?)\s*\}\}$/;

/** Postman's own variables that are new for each request, with an example of the same shape. */
const DYNAMIC: Record<string, { source: Source; example: string }> = {
  $guid: {
    source: { kind: "unique", make: "uuid" },
    example: "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
  },
  $randomUUID: {
    source: { kind: "unique", make: "uuid" },
    example: "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
  },
  $timestamp: { source: { kind: "unique", make: "seconds" }, example: "1767225600" },
  $isoTimestamp: { source: { kind: "unique", make: "now" }, example: "2026-01-01T00:00:00Z" },
  $randomEmail: { source: { kind: "unique", make: "email" }, example: "test@example.com" },
  $randomExampleEmail: { source: { kind: "unique", make: "email" }, example: "test@example.com" },
  $randomInt: { source: { kind: "unique", make: "digits", length: 3 }, example: "123" },
  $randomUserName: {
    source: { kind: "unique", make: "text", prefix: "user-" },
    example: "user-test",
  },
  $randomAlphaNumeric: {
    source: { kind: "unique", make: "text", prefix: "", length: 8 },
    example: "test1234",
  },
};
export const isDynamic = (name: string): boolean => name in DYNAMIC;

export const settingName = (name: string): string => {
  const out = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  return /^[A-Z]/.test(out) ? notTheSystems(out) : `VALUE_${out}`;
};

/** Writes `text` at a place, keeping everything else of the request. */
export function setPlace(parsed: ParsedCurl, place: Place, text: string): ParsedCurl {
  const space = place.indexOf(" ");
  const kind = place.startsWith("/") ? "body" : place.slice(0, space);
  const name = place.slice(space + 1);
  if (kind === "header") return { ...parsed, headers: { ...parsed.headers, [name]: text } };
  if (kind === "cookie") return { ...parsed, cookies: { ...parsed.cookies, [name]: text } };
  if (kind === "query") {
    const query = parsed.query_params?.[name];
    return Array.isArray(query)
      ? parsed
      : { ...parsed, query_params: { ...parsed.query_params, [name]: text } };
  }
  if (kind === "path")
    return {
      ...parsed,
      test_design: {
        ...parsed.test_design,
        pathValues: { ...parsed.test_design?.pathValues, [name]: text },
      },
    };
  if (kind === "part") return { ...parsed, form_data: { ...parsed.form_data, [name]: text } };
  return parsed;
}

export const placeText = (json: string): string =>
  json.startsWith('"') ? (JSON.parse(json) as string) : json;

/** /users/{{userId}}: the part is a variable already, and its value is the name to look for. */
function pathVariables(parsed: ParsedCurl): ParsedCurl {
  const known = new Set((parsed.path_parameters ?? []).map(String));
  const values = Object.fromEntries(
    [...(parsed.endpoint ?? "").split("?")[0]!.matchAll(PLACEHOLDER)].flatMap(([, name]) => {
      const own = name!.replace(/^\$/, "");
      return known.has(own) ? [[own, `{{${name}}}`]] : [];
    })
  );
  return Object.keys(values).length
    ? {
        ...parsed,
        test_design: {
          ...parsed.test_design,
          pathValues: { ...parsed.test_design?.pathValues, ...values },
        },
      }
    : parsed;
}

/** {"id": {{orderId}}} is JSON only once the name has a value: it holds 0 until then, and `names` says what stood where. */
function numbersFor(parsed: ParsedCurl): { parsed: ParsedCurl; names: ReadonlyMap<Place, string> } {
  const at = new Map<Place, string>();
  const asIs = { parsed, names: new Map<Place, string>() };
  const text = typeof parsed.data === "string" ? parsed.data : "";
  if (!/^\s*[[{]/.test(text) || !text.includes("{{") || hasJsonBody(parsed)) return asIs;
  const names: string[] = [];
  const data = text.replace(
    /"(?:[^"\\]|\\.)*"|\{\{\s*([^{}]+?)\s*\}\}/g,
    (whole, name: string | undefined) => {
      if (name === undefined) return whole;
      names.push(name);
      return `"\\u0000${names.length - 1}"`;
    }
  );
  try {
    JSON.parse(data);
    for (const [place, span] of locateJson(data)) {
      const n = /^"\\u0000(\d+)"$/.exec(data.slice(span.start, span.end));
      if (n) at.set(place, names[Number(n[1])]!);
    }
    if (at.size !== names.length) return asIs;
    const filled = data.replace(/"\\u0000\d+"/g, "0");
    return {
      parsed: {
        ...parsed,
        data: filled,
        ...(typeof parsed.data_raw === "string" && { data_raw: filled }),
      },
      names: at,
    };
  } catch {
    return asIs;
  }
}

const hasJsonBody = (parsed: ParsedCurl): boolean => {
  try {
    JSON.parse(bodyText(parsed.data));
    return true;
  } catch {
    return false;
  }
};

/**
 * `{{names}}` that stand for a whole value get a source: Postman's own ones are new each run, a value the script
 * signs is made by the user's code, and any other is a setting or a secret that has to be set.
 */
function resolvePlaceholders(
  parsed: ParsedCurl,
  imported: ImportedDesign,
  captured: ReadonlySet<string>
): ParsedCurl {
  const secrets = imported.secrets ?? [];
  const isSecret = (name: string) =>
    isSecretName(name) || !!imported.missingSecrets?.includes(name);
  // A secret in the address becomes a variable part of it; /reset-{{key}} as a whole, since no name stands for a piece.
  const addressed = secrets.reduce((now, { name, mark }) => {
    // The same secret can stand in two parts; each is a variable of its own.
    for (const part of pathParts(now).filter((p) => !p.name && p.value.includes(mark))) {
      const base = linkName(name) + (part.value === mark ? "" : "Part");
      const taken = new Set((now.path_parameters ?? []).map(String));
      let own = base;
      for (let n = 2; taken.has(own); n++) own = `${base}${n}`;
      now = namePathPart(now, part.index, own);
    }
    return now;
  }, pathVariables(parsed));
  const { parsed: filled, names } = numbersFor(addressed);
  let out = filled;
  const sources: Record<Place, Source> = { ...parsed.test_design?.sources };
  const signs = new Set((imported.signs ?? []).map((s) => s.toLowerCase()));
  for (const p of listPlaces(filled)) {
    const bare = names.get(p.place);
    if (bare !== undefined) {
      sources[p.place] = DYNAMIC[bare]?.source ?? {
        kind: p.secret || isSecret(bare) ? "secret" : "setting",
        name: settingName(bare),
        ...(!(p.secret || isSecret(bare)) && { required: true }),
      };
      continue;
    }
    if (p.type === "object" || p.type === "list" || p.type === "file") continue;
    const text = placeText(p.json);
    if (p.kind === "header" && signs.has(p.label.toLowerCase())) {
      sources[p.place] = { kind: "custom" };
      continue;
    }
    const bearer = /^(Bearer |Basic |Token )(\{\{[^{}]+\}\})$/i.exec(text);
    const secret = secrets.find((s) => text.includes(s.mark));
    if (secret) {
      out = setValue(
        out,
        p.place,
        secrets.reduce(
          (json, s) =>
            json
              .split(s.mark)
              .join(p.json.startsWith('"') ? JSON.stringify(s.value).slice(1, -1) : s.value),
          p.json
        )
      );
      // A longer text around the secret is another value, and needs a variable of its own.
      const name =
        text === secret.mark
          ? secret.name
          : p.kind === "path"
            ? p.label
            : `${secret.name} ${p.label}`;
      if (!p.secret) sources[p.place] = { kind: "secret", name: settingName(name) };
      continue;
    }
    const name = WHOLE.exec(bearer ? bearer[2]! : text)?.[1];
    if (!name || captured.has(name)) continue;
    const dynamic = DYNAMIC[name];
    if (dynamic) {
      sources[p.place] = dynamic.source;
      if (p.kind !== "body") out = setPlace(out, p.place, dynamic.example);
      else out = { ...out, data: bodyText(out.data).split(`{{${name}}}`).join(dynamic.example) };
    } else if (signs.has(name.toLowerCase()) && p.kind === "header")
      sources[p.place] = { kind: "custom" };
    else if (p.secret || isSecret(name))
      sources[p.place] = { kind: "secret", name: settingName(name) };
    else sources[p.place] = { kind: "setting", name: settingName(name), required: true };
  }
  if (secrets.length) out = withoutMarks(out, secrets, sources);
  // A name that is itself a secret variable has gone back to {{name}}.
  const named = Object.fromEntries(
    Object.entries(sources).map(([place, source]) => [
      secrets.reduce((now, s) => now.split(s.mark).join(`{{${s.name}}}`), place),
      source,
    ])
  );
  return Object.keys(sources).length
    ? { ...out, test_design: { ...out.test_design, sources: named } }
    : out;
}

/**
 * The marks that are left, once every place has its value. A sign-in takes the values. Where a secret has no place of
 * its own (a host, a body that is only text, a name) it goes back to {{name}}: the ready list then says what is
 * missing, and the value stays out of the code and the saved copy.
 */
function withoutMarks(
  parsed: ParsedCurl,
  secrets: NonNullable<ImportedDesign["secrets"]>,
  sources: Record<Place, Source>
): ParsedCurl {
  const put = (text: string, by: (s: (typeof secrets)[number]) => string) =>
    secrets.reduce((now, s) => now.split(s.mark).join(by(s)), text);
  const user = parsed.auth_config?.user;
  const own = typeof user === "string" && secrets.find((s) => user.includes(s.mark));
  if (own)
    sources["auth user"] = {
      kind: "secret",
      name: settingName(user === own.mark ? own.name : `${own.name} user`),
    };
  const auth =
    parsed.auth_config &&
    Object.fromEntries(
      Object.entries(parsed.auth_config).map(([key, value]) => [
        key,
        typeof value === "string" ? put(value, (s) => s.value) : value,
      ])
    );
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return put(value, (s) => `{{${s.name}}}`);
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [put(k, (s) => `{{${s.name}}}`), walk(v)])
      );
    return value;
  };
  return { ...(walk(parsed) as ParsedCurl), ...(auth && { auth_config: auth }) };
}

let count = 0;
export const newId = (kind: string): string =>
  `${kind}${Date.now().toString(36)}${(++count).toString(36)}`;

/** The parsed request with everything the import knows about it. */
export function withImportedDesign(
  parsed: ParsedCurl,
  imported: ImportedDesign | undefined,
  captured: ReadonlySet<string> = new Set()
): ParsedCurl {
  if (!imported) return parsed;
  let out = resolvePlaceholders(parsed, imported, captured);
  const checks = [...(imported.checks ?? [])];
  const design: TestDesign = { ...out.test_design };
  if (imported.spec) design.spec = imported.spec;
  if (imported.status?.length) design.status = imported.status;
  if (imported.sample) {
    const { status, headers, body } = imported.sample;
    const read = body.trim() ? readAnswer(body) : null;
    const answer =
      read && "answer" in read
        ? { ...read.answer, status, headers }
        : // A recording can lack the text of an answer that had one: only these never have any.
          !body.trim() && status !== null && [204, 205, 304].includes(status)
          ? { status, headers, kind: "empty" as const, body: "" }
          : null;
    if (status !== null && !design.status) design.status = [status];
    if (answer) {
      const known = new Set(checks.map(checkKey));
      const about = new Set(
        checks.flatMap((c) => ("path" in c ? [`${c.kind}${c.path}`] : [c.kind]))
      );
      for (const { check, ticked } of proposeChecks(answer, { parsed: out, spec: design.spec }))
        if (
          ticked &&
          !known.has(checkKey(check)) &&
          !about.has("path" in check ? `${check.kind}${check.path}` : check.kind)
        )
          checks.push(check);
      design.answer = shapeOf(answer);
    }
  }
  if (checks.length) design.checks = checks.map((c) => ({ ...c, id: newId("c") }) as Check);
  if (imported.notes?.length) design.notes = imported.notes;
  if (Object.keys(design).length) out = { ...out, test_design: design };
  return out;
}

/**
 * A flow from values one request stores and later ones send as {{name}}. Everything between the first and the last
 * of those requests stays outside unless it takes part.
 */
export function flowFromStored(
  name: string,
  items: ReadonlyArray<{ id: string; parsed: ParsedCurl; stored?: ImportedDesign["stored"] }>
): Flow | null {
  const stored = new Set(items.flatMap((i) => (i.stored ?? []).map((s) => s.name)));
  const uses = items.map(({ parsed }) =>
    listPlaces(parsed).flatMap((p) => {
      // A name without quotes in a JSON body became a setting of its own.
      const source = parsed.test_design?.sources?.[p.place];
      const bare =
        p.type === "number" &&
        (source?.kind === "setting" || source?.kind === "secret") &&
        [...stored].find((name) => settingName(name) === source.name);
      if (bare) return [{ place: p.place, name: bare, before: "", after: "" }];
      if (p.type !== "text") return [];
      const text = placeText(p.json);
      const found = [...text.matchAll(PLACEHOLDER)];
      return found.length === 1
        ? [
            {
              place: p.place,
              name: found[0]![1]!,
              before: text.slice(0, found[0]!.index),
              after: text.slice(found[0]!.index + found[0]![0].length),
            },
          ]
        : [];
    })
  );
  const steps = new Set<number>();
  const links: FlowLink[] = [];
  const ids = items.map(() => newId("s"));
  items.forEach(({ stored }, i) =>
    (stored ?? []).forEach(({ name: variable, source }) => {
      const found = uses.flatMap((list, j) =>
        j > i ? list.filter((u) => u.name === variable).map((u) => ({ ...u, at: j })) : []
      );
      if (!found.length || links.some((l) => l.name === linkName(variable))) return;
      steps.add(i);
      found.forEach((u) => steps.add(u.at));
      links.push({
        id: newId("l"),
        name: linkName(variable),
        from: ids[i]!,
        source,
        ...(isSecretName(variable) && { secret: true }),
        uses: found.map((u) => ({
          step: ids[u.at]!,
          place: u.place,
          ...(u.before && { before: u.before }),
          ...(u.after && { after: u.after }),
        })),
      });
    })
  );
  if (!links.length) return null;
  const order = [...steps].sort((a, b) => a - b);
  const first = items[order[0]!]!;
  return {
    id: newId("f"),
    name,
    links,
    steps: order.map((i, n) => ({
      id: ids[i]!,
      item: items[i]!.id,
      kind:
        n === 0 && looksLikeSignIn(first.parsed)
          ? "signIn"
          : items[i]!.parsed.method.toUpperCase() === "DELETE" && n === order.length - 1
            ? "cleanUp"
            : "step",
    })),
  };
}

export const linkName = (name: string): string => {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const out = words
    .map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w.toLowerCase()))
    .join("");
  return /^[a-z]/.test(out) ? out : `value${out}`;
};

/** Whether a request's body can hold values apart: a form or multipart body, or JSON. */
export const hasFields = (parsed: ParsedCurl): boolean =>
  isFormUrlencoded(parsed) || isMultipart(parsed) || /^[[{]/.test(bodyText(parsed.data).trim());
