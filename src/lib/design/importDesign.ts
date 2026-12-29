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
import { bodyText, isFormUrlencoded, isMultipart } from "@/lib/codegen/model";
import { isSecretName } from "@/lib/utils/redaction";
import { readAnswer, proposeChecks, shapeOf, checkKey, type Proposal } from "./answer";
import { looksLikeSignIn } from "./flows";
import { listPlaces } from "./places";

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
  $timestamp: { source: { kind: "unique", make: "epoch" }, example: "1767225600000" },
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
  return /^[A-Z]/.test(out) ? out : `VALUE_${out}`;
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

const placeText = (json: string): string =>
  json.startsWith('"') ? (JSON.parse(json) as string) : json;

/**
 * `{{names}}` that stand for a whole value get a source: Postman's own ones are new each run, a value the script
 * signs is made by the user's code, and any other is a setting or a secret that has to be set.
 */
function resolvePlaceholders(
  parsed: ParsedCurl,
  imported: ImportedDesign,
  captured: ReadonlySet<string>
): ParsedCurl {
  let out = parsed;
  const sources: Record<Place, Source> = { ...parsed.test_design?.sources };
  const signs = new Set((imported.signs ?? []).map((s) => s.toLowerCase()));
  for (const p of listPlaces(parsed)) {
    if (p.type === "object" || p.type === "list" || p.type === "file") continue;
    const text = placeText(p.json);
    if (p.kind === "header" && signs.has(p.label.toLowerCase())) {
      sources[p.place] = { kind: "custom" };
      continue;
    }
    const bearer = /^(Bearer |Basic |Token )(\{\{[^{}]+\}\})$/i.exec(text);
    const name = WHOLE.exec(bearer ? bearer[2]! : text)?.[1];
    if (!name || captured.has(name)) continue;
    const dynamic = DYNAMIC[name];
    if (dynamic) {
      sources[p.place] = dynamic.source;
      if (p.kind !== "body") out = setPlace(out, p.place, dynamic.example);
      else out = { ...out, data: bodyText(out.data).split(`{{${name}}}`).join(dynamic.example) };
    } else if (signs.has(name.toLowerCase()) && p.kind === "header")
      sources[p.place] = { kind: "custom" };
    else if (p.secret || isSecretName(name))
      sources[p.place] = { kind: "secret", name: settingName(name) };
    else sources[p.place] = { kind: "setting", name: settingName(name), required: true };
  }
  return Object.keys(sources).length
    ? { ...out, test_design: { ...out.test_design, sources } }
    : out;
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
        : !body.trim() && status !== null
          ? { status, headers, kind: "empty" as const, body: "" }
          : null;
    if (answer) {
      if (status !== null && !design.status) design.status = [status];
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
  const uses = items.map(({ parsed }) =>
    listPlaces(parsed).flatMap((p) => {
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
