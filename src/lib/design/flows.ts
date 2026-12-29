/**
 * Flows: requests run in order as one test, with values of one answer sent on by the next. Links are looked for
 * here and offered; nothing is linked without the user.
 */
import type { ParsedCurl } from "@/types/curl";
import type { AnswerShape, Flow, FlowLink, LinkSource, Place } from "@/types/design";
import { hasRows } from "./cases";
import { requestCredentials } from "./credentials";
import { listPlaces, placeLabel, placePath } from "./places";
import { isSecretHeaderName, isSecretName } from "@/lib/utils/redaction";
import { looksLikeId, pathParts, suggestPathName } from "./sources";

export interface FlowItem {
  id: string;
  name: string;
  parsed: ParsedCurl;
}

export interface FlowIssue {
  /** The link or step it is about. */
  id: string;
  text: string;
}

/** What has to be put right before the flow can be generated. */
export function flowIssues(flow: Flow, items: readonly FlowItem[]): FlowIssue[] {
  const out: FlowIssue[] = [];
  const byId = new Map(items.map((item) => [item.id, item]));
  const nameOf = (stepId: string) => {
    const step = flow.steps.find((s) => s.id === stepId);
    return (step && byId.get(step.item)?.name) ?? "a step that is gone";
  };
  if (!flow.steps.length) out.push({ id: flow.id, text: "This flow has no steps." });
  for (const step of flow.steps)
    if (!byId.has(step.item))
      out.push({ id: step.id, text: "The request of a step is gone, or left out of the code." });
  const order = new Map(runOrder(flow).map((id, i) => [id, i]));
  for (const link of flow.links) {
    const from = order.get(link.from);
    if (from === undefined) {
      if (link.uses.length)
        out.push({ id: link.id, text: `"${link.name}" comes from a step that is no longer here.` });
      continue;
    }
    for (const use of link.uses) {
      const at = order.get(use.step);
      if (at === undefined)
        out.push({ id: link.id, text: `"${link.name}" goes to a step that is no longer here.` });
      else if (at <= from)
        out.push({
          id: link.id,
          text: `"${link.name}" is used in "${nameOf(use.step)}", which runs before "${nameOf(link.from)}" gives it.`,
        });
      else {
        const target = byId.get(flow.steps.find((s) => s.id === use.step)!.item);
        if (
          target &&
          use.place !== "auth token" &&
          !listPlaces(target.parsed).some((p) => p.place === use.place) &&
          !requestCredentials(target.parsed).places.some((p) => p.place === use.place)
        )
          out.push({
            id: link.id,
            text: `"${link.name}" goes to ${placePath(use.place)}, which "${target.name}" no longer sends.`,
          });
      }
    }
  }
  const tables = flow.steps.filter(
    (s) => s.kind === "step" && hasRows(byId.get(s.item)?.parsed.test_design?.cases)
  );
  if (tables.length > 1)
    out.push({
      id: flow.id,
      text: `Only one step can have data cases, since each good row repeats the whole flow. "${nameOf(tables[0]!.id)}" and "${nameOf(tables[1]!.id)}" both have them.`,
    });
  return out;
}

const SECRET_PATH = (path: string): boolean =>
  path.split("/").some((part) => part !== "" && !/^\d+$/.test(part) && isSecretName(part));

/** Whether a value taken from an answer has to stay out of the reports: by its name, or by where it goes. */
export function looksSecret(
  source: LinkSource,
  uses: ReadonlyArray<{ place: Place; parsed: ParsedCurl | undefined }>
): boolean {
  if (source.kind === "cookie") return true;
  if (source.kind === "header" ? isSecretHeaderName(source.name) : SECRET_PATH(source.path))
    return true;
  if (source.kind === "body" && source.item && SECRET_PATH(source.item.then)) return true;
  return uses.some(
    ({ place, parsed }) =>
      place === "auth token" ||
      (!!parsed && requestCredentials(parsed).places.some((p) => p.place === place)) ||
      (place.startsWith("/") ? SECRET_PATH(place) : isSecretName(placeLabel(place)))
  );
}

/** The same for a link of a flow; ticked by the user, or plain to see. */
export const linkIsSecret = (
  flow: Flow,
  link: FlowLink,
  items: ReadonlyMap<string, { parsed: ParsedCurl }>
): boolean =>
  !!link.secret ||
  looksSecret(
    link.source,
    link.uses.map(({ step, place }) => ({
      place,
      parsed: items.get(flow.steps.find((s) => s.id === step)?.item ?? "")?.parsed,
    }))
  );

/** Steps in the order they run: sign-ins first, clean-ups last. */
const runOrder = (flow: Flow): string[] =>
  [
    ...flow.steps.filter((s) => s.kind === "signIn"),
    ...flow.steps.filter((s) => s.kind === "step" || s.kind === "wait"),
    ...flow.steps.filter((s) => s.kind === "cleanUp"),
  ].map((s) => s.id);

/** An answer as the user pasted it: read for links and then forgotten. */
export interface PastedAnswer {
  /** JSON Pointer → the value as text ("8812"). */
  values: Array<{ path: string; text: string }>;
  headers: Array<[string, string]>;
}

export interface LinkOffer {
  /** Parts of an address that hold the value as plain text: linking makes them variables first. */
  parts?: Array<{ item: string; index: number; name: string }>;
  link: Omit<FlowLink, "id">;
  /** 1 the same credential, 2 the same name and value, 3 the same long value anywhere. */
  rank: 1 | 2 | 3;
  /** The path has to be typed: no answer shows where the token stands. */
  pathGuessed: boolean;
}

const SIGN_IN_PATH = /(^|[/_-])(log-?in|sign-?in|token|auth|oauth2?|sessions?)([/_-]|$)/i;
const LINK_NAME = /(id|number|no|code|ref|reference|key|uuid)$/i;
const TOKEN_PATH = /(^|[/_])(access_?token|id_?token|token|jwt|bearer)$/i;

/** Whether a request looks like a sign-in: a password in it, or its address says so. */
export function looksLikeSignIn(parsed: ParsedCurl): boolean {
  if (!["POST", "PUT", "GET"].includes(parsed.method.toUpperCase())) return false;
  const path = parsed.path_template || parsed.endpoint || "";
  return (
    (parsed.method.toUpperCase() !== "GET" && SIGN_IN_PATH.test(path)) ||
    listPlaces(parsed).some(
      (p) => p.kind !== "header" && /pass(word|wd|code)?$|client_?secret$/i.test(p.label)
    )
  );
}

export interface LinkStep extends FlowItem {
  step: string;
  answer?: PastedAnswer;
  /** Names and types of an answer pasted before. */
  shape?: AnswerShape;
}

/** The first part of the address that is this value as plain text and looks like an ID: 8812 in /orders/8812. */
function plainParts(parsed: ParsedCurl, text: string): Array<{ index: number; name: string }> {
  const all = pathParts(parsed);
  const part = all.find((p) => p.name === null && p.value === text && looksLikeId(p.value));
  return part ? [{ index: part.index, name: suggestPathName(all, part) }] : [];
}

/** Links worth offering between the steps, best first. */
export function findLinks(steps: readonly LinkStep[]): LinkOffer[] {
  const offers: LinkOffer[] = [];
  const taken = new Set<string>();
  const names = new Set<string>();
  const nameFor = (wanted: string): string => {
    const words = wanted
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean);
    const base =
      words
        .map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()))
        .join("") || "value";
    const safe = /^[a-z]/.test(base) ? base : `value${base}`;
    let out = safe;
    for (let n = 2; names.has(out); n++) out = `${safe}${n}`;
    names.add(out);
    return out;
  };
  const useKey = (step: string, place: Place) => `${step} ${place}`;

  // 1. One credential shared by later requests, taken from the request that signs in.
  steps.forEach((from, i) => {
    if (!looksLikeSignIn(from.parsed)) return;
    const uses = steps.slice(i + 1).flatMap((to) => tokenUses(to));
    const fresh = uses.filter((u) => !taken.has(useKey(u.step, u.place)));
    if (!fresh.length) return;
    fresh.forEach((u) => taken.add(useKey(u.step, u.place)));
    const known =
      from.answer?.values.find((v) => TOKEN_PATH.test(v.path)) ??
      from.shape?.fields.find((f) => TOKEN_PATH.test(f.path));
    offers.push({
      rank: 1,
      pathGuessed: !known,
      link: {
        name: nameFor("signInToken"),
        from: from.step,
        secret: true,
        source: { kind: "body", path: known?.path ?? "/access_token" },
        uses: fresh.map(({ step, place, before }) => ({ step, place, ...(before && { before }) })),
      },
    });
  });

  // 2 and 3. A value of an earlier answer that a later request sends.
  steps.forEach((from, i) => {
    const sources: Array<{ source: LinkSource; text: string; name: string }> = [
      ...(from.answer?.values ?? []).map(({ path, text }) => ({
        source: { kind: "body" as const, path },
        text,
        name: path.split("/").pop() ?? "",
      })),
      ...(from.answer?.headers ?? []).flatMap(([name, value]) => headerSources(name, value)),
    ];
    for (const { source, text, name } of sources) {
      const link = (rank: 2 | 3) => {
        const parts: NonNullable<LinkOffer["parts"]> = [];
        const uses = steps.slice(i + 1).flatMap((to) => [
          ...(rank === 2 ? plainParts(to.parsed, text) : []).flatMap(({ index, name: part }) => {
            const place: Place = `path ${part}`;
            if (taken.has(useKey(to.step, place))) return [];
            if (!parts.some((p) => p.item === to.id))
              parts.push({ item: to.id, index, name: part });
            return [{ step: to.step, place }];
          }),
          ...listPlaces(to.parsed).flatMap((p) => {
            if (p.type === "object" || p.type === "list" || p.type === "file") return [];
            const own = p.json.startsWith('"') ? (JSON.parse(p.json) as string) : p.json;
            if (taken.has(useKey(to.step, p.place)) || !own) return [];
            if (own !== text) return [];
            const named = p.kind === "path" || LINK_NAME.test(p.label);
            return (rank === 2 ? named : text.length >= 8)
              ? [{ step: to.step, place: p.place }]
              : [];
          }),
        ]);
        if (!uses.length) return;
        uses.forEach((u) => taken.add(useKey(u.step, u.place)));
        const useName = placeLabel(uses[0]!.place);
        offers.push({
          rank,
          pathGuessed: false,
          ...(parts.length && { parts }),
          link: {
            name: nameFor(/^(id|value|\d+)$/i.test(name) ? useName : name),
            from: from.step,
            ...(looksSecret(
              source,
              uses.map(({ step, place }) => ({
                place,
                parsed: steps.find((s) => s.step === step)?.parsed,
              }))
            ) && { secret: true }),
            source,
            uses,
          },
        });
      };
      if (!text || /^(true|false|null|0|1)$/.test(text)) continue;
      link(2);
      link(3);
    }
  });
  return offers.sort((a, b) => a.rank - b.rank);
}

/** The bearer token, API key or session cookie a step sends, which a sign-in can supply. */
function tokenUses(to: LinkStep): Array<{ step: string; place: Place; before: string }> {
  const { places } = requestCredentials(to.parsed);
  const headers = new Set(Object.keys(to.parsed.headers ?? {}).map((h) => h.toLowerCase()));
  return places
    .filter((c) => /^bearer /i.test(c.before) || c.place === "header Authorization")
    .filter((c) => !/^basic /i.test(c.before))
    .map((c) =>
      headers.has("authorization")
        ? { step: to.step, place: c.place, before: c.before }
        : { step: to.step, place: "auth token", before: "" }
    );
}

function headerSources(
  name: string,
  value: string
): Array<{ source: LinkSource; text: string; name: string }> {
  if (name.toLowerCase() === "set-cookie") {
    const m = /^\s*([^=;]+)=([^;]*)/.exec(value);
    return m
      ? [{ source: { kind: "cookie", name: m[1]!.trim() }, text: m[2]!, name: m[1]!.trim() }]
      : [];
  }
  return [{ source: { kind: "header", name }, text: value, name }];
}
