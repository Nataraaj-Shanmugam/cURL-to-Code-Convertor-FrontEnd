/**
 * A suite, worked out once for every language: which host settings, credentials and shared values there are, what
 * each request sends, its rows and checks, and the steps of each flow. The emitters only write it down.
 */
import type { ParsedCurl } from "@/types/curl";
import type {
  CaseRow,
  Check,
  Flow,
  FlowLink,
  KeptNote,
  LogChoice,
  Place,
  SetupChoice,
  SuiteDesign,
} from "@/types/design";
import { expandCases, hasRows } from "@/lib/design/cases";
import { requestCredentials } from "@/lib/design/credentials";
import { flowIssues, linkIsSecret } from "@/lib/design/flows";
import { listPlaces } from "@/lib/design/places";
import { rejectedStatus } from "@/lib/design/status";
import { isSecretCookie, isSecretHeaderName, isSecretName } from "@/lib/utils/redaction";
import { formPairs, locateXml, type BodyHole, type BodyPiece, type Span } from "../bodyText";
import { hostSettings, isOpenHost } from "../hosts";
import { isJavaKeyword } from "../java";
import {
  buildRequestModel,
  envName,
  hasSecret,
  valText,
  type Certificate,
  type Proxy,
  type RequestModel,
  type SecretPart,
  type Val,
} from "../model";
import { numbered } from "../places";
import { mergeVal, requestContentType } from "../targets/common";
import type { TargetId } from "../targets/info";
import type { BodyValue } from "../values";

export interface SuiteItem {
  id: string;
  /** The request's title in the list. */
  name: string;
  /** A valid Java identifier; each language writes it its own way. */
  methodName: string;
  parsed: ParsedCurl;
  statusCode: string;
}

export interface SuiteSettings {
  target: TargetId;
  framework: "testng" | "junit5";
  javaVersion: "8" | "11" | "17" | "21";
  secretsAsEnv: boolean;
  setup: SetupChoice;
  layout: "single" | "perRequest";
  log: LogChoice;
  className: string;
  project: { groupId: string; artifactId: string; version: string };
  /** A GitHub Actions file. */
  workflow: boolean;
  allure: boolean;
  /** REST Assured: request bodies as classes in models/. */
  pojos: boolean;
  assertStatus: boolean;
  /** Tags of every test, beside the request's own. */
  tags: string[];
}

export interface SuiteJob {
  items: SuiteItem[];
  suite: SuiteDesign;
  settings: SuiteSettings;
}

export interface Entry {
  /** With #2 for the second value of one name. */
  key: string;
  value: Val;
  /** A placeholder: the request came with no value. */
  todo?: boolean;
}

export interface FilePart {
  key: string;
  path: string;
  mime: string;
}

/** A piece of an XML body: text, a value put in, or an element or attribute that rows can change or leave out. */
export type XmlPiece =
  BodyPiece<Val> | { place: Place; before: string; inner: XmlPiece[]; after: string };

export type PlanBody =
  | { kind: "none" }
  | {
      kind: "json";
      text: string;
      value: BodyValue;
      pieces: Array<BodyPiece<Val>>;
      holes: ReadonlyMap<string, BodyHole<Val>>;
    }
  | { kind: "form"; entries: Entry[] }
  | { kind: "xml"; pieces: XmlPiece[] }
  | { kind: "text"; pieces: Array<BodyPiece<Val>> }
  | { kind: "file"; pieces: Array<{ file: boolean; text: string }> }
  | { kind: "parts"; parts: Array<(Entry & { mime: string | null }) | FilePart> };

export interface Rows {
  rows: CaseRow[];
  expected: number[];
}

export interface PlannedRequest {
  id: string;
  title: string;
  name: string;
  method: string;
  /** With {name} for each path value. */
  path: string;
  pathValues: Entry[];
  query: Entry[];
  headers: Entry[];
  cookies: Entry[];
  /** The functions that return the request's credentials. */
  credentials: Credentials;
  /** A sign-in the library itself does: digest or NTLM. */
  auth: RequestModel["auth"];
  connection: Connection;
  body: PlanBody;
  /** Form values a check compares with, where the body itself is written as it was pasted. */
  compared: Entry[];
  signed: boolean;
  status: number[];
  tags: string[];
  accepted: Rows | null;
  rejected: Rows | null;
  /** Rows of both lists come from this file when there are many: "create-account.json". */
  dataFile: string | null;
  checks: Check[];
  /** The JSON Schema files the checks read, by status. */
  schemas: Record<string, string>;
  notes: KeptNote[];
}

/** What one function returns: the credentials of one kind, by name. */
export interface CredentialGroup {
  kind: "headers" | "query" | "cookies";
  /** credentials, queryCredentials, cookieCredentials; the second of a kind ends in 2. */
  name: string;
  entries: Entry[];
  basic: { user: Val; password: Val } | null;
}

/** A request's credentials, by where they go. */
export interface Credentials {
  headers: CredentialGroup | null;
  query: CredentialGroup | null;
  cookies: CredentialGroup | null;
}

export interface Connection {
  /** A valid function name: base, auth, baseRedirects. */
  name: string;
  setting: string;
  baseUrl: string;
  /** The setting has no default. */
  required: boolean;
  headers: Entry[];
  query: Entry[];
  insecure: boolean;
  connectMs: number | null;
  maxMs: number | null;
  proxy: Proxy | null;
  /** Null follows as many as the library allows. */
  redirects: number | null;
  certificate: Certificate | null;
  /** "" for the first certificate, "_2" for the second: CLIENT_CERT, CLIENT_CERT_2. */
  certificateSuffix: string;
}

export interface Capture {
  name: string;
  link: FlowLink;
  /** The variable's name in messages, when it is a secret: SIGN_IN_TOKEN. */
  secret: string | null;
  /** From a header or a cookie: text, not a JSON value. */
  text: boolean;
}

export interface PlannedStep {
  kind: "signIn" | "step" | "wait" | "cleanUp";
  title: string;
  /** A valid Java identifier, unique in the flow: createOrder. */
  name: string;
  request: PlannedRequest;
  captures: Capture[];
  wait?: { path: string; value: string; everySeconds: number; upToSeconds: number };
}

export interface PlannedFlow {
  name: string;
  title: string;
  tags: string[];
  signIn: PlannedStep[];
  /** In order; a clean-up step stands right after the step that makes what it removes. */
  steps: PlannedStep[];
  /** The step with a case table, when there is one. */
  cased: PlannedStep | null;
}

export interface SuitePlan {
  settings: SuiteSettings;
  suite: SuiteDesign;
  /** The tests outside flows. */
  requests: PlannedRequest[];
  flows: PlannedFlow[];
  connections: Connection[];
  credentials: CredentialGroup[];
  /** Environment variables without a default, in first-use order. */
  secrets: string[];
  /** Settings with their default; null for one that has to be set. */
  settingsList: Array<{ name: string; value: string | null }>;
  schemas: Record<string, unknown>;
  signedHeaders: string[];
  /** Files the tests read, beside the ones in the project. */
  files: string[];
  warnings: string[];
  /** What this language leaves out, and why. */
  left: string[];
}

/** More rows than this in one list go to a data file. */
export const INLINE_ROWS = 25;

/** A request that can't be generated, by its name. */
export class SuitePlanError extends Error {
  constructor(
    readonly item: string,
    message: string
  ) {
    super(`${item}: ${message}`);
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const camel = (text: string): string => {
  const words = text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  const name = words.map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w)).join("");
  return /^[a-z]/.test(name) ? name : `step${name}`;
};

/**
 * Whether the tests read or write JSON. The JDK has no parser of its own, so the HttpClient project gets one (Jackson)
 * for this, and only then; the other languages have theirs with the library that sends the requests.
 */
export function readsJson(plan: SuitePlan): boolean {
  if (plan.settings.target !== "java-httpclient") return true;
  // An object or a list is written with the parser also where no JSON body takes it.
  const reads = (json: boolean, rows: Rows | null) =>
    rows?.rows.some((row) =>
      row.set.some(
        ({ place, value }) =>
          /^(\/|$)/.test(place) && (json || ("json" in value && /^\s*[[{]/.test(value.json)))
      )
    );
  return (
    allRequests(plan).some(
      (r) =>
        r.dataFile ||
        reads(r.body.kind === "json", r.accepted) ||
        reads(r.body.kind === "json", r.rejected) ||
        r.checks.some(({ kind }) => !TEXT_CHECKS.has(kind) && !XML_CHECKS.has(kind))
    ) ||
    plan.flows.some((f) =>
      [...f.signIn, ...f.steps].some(
        (s) => s.kind === "wait" || s.captures.some((c) => c.link.source.kind === "body")
      )
    )
  );
}

export function planSuite(job: SuiteJob): SuitePlan {
  const { settings, suite } = job;
  const registry: SecretPart[] = [];
  const hosts = hostSettings(
    job.items.map((item) => item.parsed.base_url || ""),
    suite.hosts
  );
  const plan: SuitePlan = {
    settings,
    suite,
    requests: [],
    flows: [],
    connections: [],
    credentials: [],
    secrets: [],
    settingsList: [],
    schemas: {},
    signedHeaders: [],
    files: [],
    warnings: [],
    left: [],
  };
  const items = new Map(job.items.map((item) => [item.id, item]));
  const pattern = settings.setup === "framework" ? suite.framework.namePattern.trim() : "";
  const names = uniqueNames(
    job.items.map(({ methodName }) => {
      const name = pattern.replace("{name}", methodName).replace(/[^A-Za-z0-9_]/g, "_");
      return pattern.includes("{name}") && /^[A-Za-z_]/.test(name) ? name : methodName;
    }),
    job.items.map(({ parsed }) => hasRows(parsed.test_design?.cases))
  );
  const nameOf = new Map(job.items.map((item, i) => [item.id, names[i]!]));

  const flows = suite.flows;
  for (const flow of flows) {
    const issue = flowIssues(flow, [...items.values()])[0];
    if (issue) throw new SuitePlanError(flow.name, issue.text);
  }
  const inFlow = new Set(
    flows.flatMap((f) => f.steps.map((s) => s.item).filter((id) => !f.alsoAlone?.includes(id)))
  );

  // Models first: what is shared depends on every request, those of flows included.
  interface Draft {
    item: SuiteItem;
    model: RequestModel;
    captures: ReadonlyMap<Place, Val>;
    step?: PlannedStep;
    /** Places a row of the request changes. */
    varied: Set<Place>;
    accepted: Rows | null;
    rejected: Rows | null;
  }
  const drafts: Draft[] = [];
  const draft = (item: SuiteItem, captures: ReadonlyMap<Place, Val>, step?: PlannedStep) => {
    const model = buildRequestModel(item.parsed, {
      secrets: settings.secretsAsEnv ? "env" : "inline",
      registry,
      hosts,
      certificates: true,
      readsFiles: true,
      captures,
    });
    if (!step) model.warnings.forEach((w) => plan.warnings.push(prefixed(job, item, w)));
    if (
      model.connectMs &&
      settings.setup !== "framework" &&
      settings.target.startsWith("playwright")
    )
      plan.warnings.push(
        prefixed(
          job,
          item,
          "--connect-timeout is not set: Playwright has one timeout for the whole request (taken from --max-time)."
        )
      );
    const rows = rowsOf(item, suite, settings, plan, !step || step.kind === "step");
    drafts.push({ item, model, captures, step, ...rows });
  };
  job.items.filter((item) => !inFlow.has(item.id)).forEach((item) => draft(item, new Map()));
  for (const flow of flows) {
    const planned = planFlow(flow, items);
    plan.flows.push(planned.flow);
    for (const { step, captures } of planned.steps) {
      const item = items.get(step.request.id)!;
      if (inFlow.has(item.id))
        buildRequestModel(item.parsed, {
          secrets: "inline",
          certificates: true,
          readsFiles: true,
        }).warnings.forEach((w) => plan.warnings.push(prefixed(job, item, w)));
      draft(item, captures, step);
    }
  }

  // ── what every request of a host has in common ──
  const lists = drafts.map((d) => splitCredentials(d.model));
  const shared = new Map<string, { headers: Entry[]; query: Entry[] }>();
  for (const setting of new Set(drafts.map((d) => d.model.baseSetting))) {
    const own = drafts.flatMap((d, i) => (d.model.baseSetting === setting ? [i] : []));
    const common = (kind: "headers" | "query", prefix: string): Entry[] =>
      own.length < 2 || settings.setup !== "shared"
        ? []
        : lists[own[0]!]![kind].filter(
            (entry) =>
              entry.value.every((p) => typeof p === "string" || p.from?.kind === "setting") &&
              own.every(
                (i) =>
                  lists[i]![kind].some((e) => same(e, entry)) &&
                  !drafts[i]!.varied.has(`${prefix} ${entry.key}`)
              )
          );
    shared.set(setting, { headers: common("headers", "header"), query: common("query", "query") });
  }

  const connectionOf = (model: RequestModel): Connection => {
    const base: Omit<Connection, "name" | "headers" | "query" | "certificateSuffix"> = {
      setting: model.baseSetting,
      baseUrl: model.baseUrl,
      required: !!suite.hosts[model.baseUrl]?.required || isOpenHost(model.baseUrl),
      insecure: model.insecure,
      connectMs: model.connectMs,
      maxMs: model.maxMs,
      proxy: model.proxy,
      redirects: model.followRedirects
        ? model.maxRedirects === null || model.maxRedirects < 0
          ? null
          : model.maxRedirects
        : 0,
      certificate: model.certificate,
    };
    const known = plan.connections.find((c) =>
      (Object.keys(base) as Array<keyof typeof base>).every((k) => same(c[k], base[k]))
    );
    if (known) return known;
    const connection = {
      ...base,
      name: "",
      certificateSuffix: "",
      ...shared.get(model.baseSetting)!,
    };
    plan.connections.push(connection);
    return connection;
  };
  const NAMES = {
    headers: "credentials",
    query: "queryCredentials",
    cookies: "cookieCredentials",
  } as const;
  const groupOf = (
    kind: CredentialGroup["kind"],
    entries: Entry[],
    basic: CredentialGroup["basic"] = null
  ): CredentialGroup | null => {
    if (!entries.length && !basic) return null;
    const ofKind = plan.credentials.filter((g) => g.kind === kind);
    const known = ofKind.find((g) => same(g.entries, entries) && same(g.basic, basic));
    if (known) return known;
    const made = {
      kind,
      name: `${NAMES[kind]}${ofKind.length ? ofKind.length + 1 : ""}`,
      entries,
      basic,
    };
    plan.credentials.push(made);
    return made;
  };

  drafts.forEach((d, i) => {
    const { item, model } = d;
    if (settings.setup === "framework" && !d.step) {
      const flags = [
        model.insecure && "-k",
        model.proxy && "-x",
        model.certificate && "--cert",
        (model.connectMs || model.maxMs) && "the time limits",
      ].filter(Boolean);
      if (flags.length)
        plan.left.push(
          `${item.name}: ${flags.join(", ")}. Your own client decides how it connects, so set ${flags.length > 1 ? "these" : "this"} there.`
        );
    }
    const list = lists[i]!;
    const common = shared.get(model.baseSetting)!;
    const design = item.parsed.test_design;
    const own = (entries: Entry[], from: Entry[]) =>
      entries.filter((e) => !from.some((s) => same(s, e)));
    // A token taken from an answer can't come from a function that knows nothing of the flow.
    const captured = (entries: Entry[]) => entries.filter((e) => hasCapture(e.value));
    const plain = (entries: Entry[]) => entries.filter((e) => !hasCapture(e.value));
    const signIn = list.credentials;
    const credentials: Credentials = {
      headers: groupOf("headers", plain(signIn.headers), signIn.basic),
      query: groupOf("query", plain(signIn.query)),
      cookies: groupOf("cookies", plain(signIn.cookies)),
    };
    const checks = checksOf(design?.checks ?? [], settings.target);
    if (checks.length < (design?.checks?.length ?? 0) && !d.step)
      plan.left.push(
        `${item.name}: ${count((design?.checks?.length ?? 0) - checks.length, "check")} that read${(design?.checks?.length ?? 0) - checks.length === 1 ? "s" : ""} the answer's XML.`
      );
    const compared = formEntries(model).filter((e) =>
      checks.some((c) => c.kind === "sent" && c.place === `form ${e.key}`)
    );
    // One that is new in every run is made once, so the body has to take it from there.
    const fresh = compared.filter((e) =>
      e.value.some((p) => typeof p !== "string" && p.from?.kind === "unique")
    );
    const body = planBody(model, new Set([...d.varied, ...fresh.map((e) => `form ${e.key}`)]));
    const request: PlannedRequest = {
      id: item.id,
      title: item.name,
      name: nameOf.get(item.id)!,
      method: model.method,
      path: model.endpoint,
      pathValues: model.pathParams.map((name) => {
        const val = model.pathVals[name];
        const given = model.pathValues[name];
        return val
          ? { key: name, value: val }
          : given
            ? { key: name, value: [given] }
            : { key: name, value: [`${name}Value`], todo: true };
      }),
      query: [...own(list.query, common.query), ...captured(list.credentials.query)],
      headers: [...own(list.headers, common.headers), ...captured(list.credentials.headers)],
      cookies: [...list.cookies, ...captured(list.credentials.cookies)],
      credentials,
      auth: model.auth && model.auth.type !== "basic" ? model.auth : null,
      connection: connectionOf(model),
      body,
      compared: body.kind === "text" ? compared : [],
      signed: model.signed,
      status: design?.status?.length ? design.status : [Number(item.statusCode) || 200],
      tags: [...new Set([...settings.tags, ...(design?.tags ?? [])])],
      accepted: d.accepted,
      rejected: d.rejected,
      dataFile: [d.accepted, d.rejected].some((rows) => rows && rows.rows.length > INLINE_ROWS)
        ? `${kebab(nameOf.get(item.id)!)}.json`
        : null,
      checks,
      schemas: {},
      notes: d.step ? [] : (design?.notes ?? []),
    };
    for (const check of checks)
      if (check.kind === "schema" && design?.spec?.responses?.[check.status]) {
        const file = `${kebab(request.name)}-${check.status.toLowerCase()}.json`;
        request.schemas[check.status] = file;
        plan.schemas[file] = design.spec.responses[check.status];
      }
    request.checks = checks.filter(
      (c) =>
        (c.kind !== "schema" || request.schemas[c.status]) &&
        (c.kind !== "sent" || sendsApart(request, c.place))
    );
    const lost = checks.filter((c) => c.kind === "sent" && !request.checks.includes(c)).length;
    const note = `${item.name}: ${count(lost, "check")} that compare${lost === 1 ? "s" : ""} the answer with a value the test doesn't hold on its own.`;
    // A request can stand in a flow and alone.
    if (lost && !plan.left.includes(note)) plan.left.push(note);
    for (const name of model.signedHeaders)
      if (!plan.signedHeaders.includes(name)) plan.signedHeaders.push(name);
    if (request.body.kind === "file")
      request.body.pieces.forEach((p) => p.file && plan.files.push(p.text));
    if (request.body.kind === "parts")
      for (const p of request.body.parts)
        if ("path" in p) plan.files.push(p.path);
        else
          for (const v of p.value)
            if (typeof v !== "string" && v.from?.kind === "file") plan.files.push(v.from.path);
    for (const rows of [d.accepted, d.rejected])
      for (const row of rows?.rows ?? [])
        for (const { value } of row.set) if ("file" in value) plan.files.push(value.file);
    if (request.body.kind === "parts") {
      const guessed = new Map(
        model.parts.flatMap((p, i) => {
          const planned = (request.body as Extract<PlanBody, { kind: "parts" }>).parts[i]!;
          return p.kind === "file" && !p.mime && "path" in planned
            ? [[`part ${planned.key}`, planned.mime] as const]
            : [];
        })
      );
      for (const rows of [d.accepted, d.rejected])
        for (const row of rows?.rows ?? []) row.set = withFileTypes(row.set, guessed);
    }
    if (d.step) d.step.request = request;
    else plan.requests.push(request);
  });
  plan.files = [...new Set(plan.files)];

  nameConnections(plan.connections);
  collectNames(plan);
  const theirs = plan.connections.filter((c) => hostIsTheirs(plan, c));
  if (theirs.length && theirs.length < plan.connections.length)
    plan.left.push(
      `Your own client is taken to be the one for ${theirs[0]!.baseUrl}, which most requests go to. The tests give the address of every other host.`
    );
  return plan;
}

const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`;

const prefixed = (job: SuiteJob, item: SuiteItem, text: string): string =>
  job.items.length > 1 ? `${item.name}: ${text}` : text;

const kebab = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "request";

/** Methods every Java class has, and the one a flow's class signs in with. */
const TAKEN = /^(notify|notifyAll|wait|toString|hashCode|getClass|clone|finalize|signIn)$/;

/**
 * Two requests can't have one test name, in any of the ways a language writes it. A request with rows also gives
 * its name to its tables, its second test and its helpers.
 */
function uniqueNames(given: readonly string[], rows: readonly boolean[] = []): string[] {
  const used = new Set<string>();
  const formsOf = (name: string, more: boolean) =>
    (more
      ? ["", "Rows", "Rejects", "Rejected", "RejectedRows", "Body"].map((end) => name + end)
      : [name]
    )
      .concat(more ? [`send ${name}`] : [])
      .map(kebab);
  return given.map((name, i) => {
    const base = TAKEN.test(name) ? `${name}Request` : name || "request";
    let out = base;
    const clash = () => formsOf(out, !!rows[i]).some((f) => used.has(f));
    for (let n = 2; clash(); n++) out = `${base}${n}`;
    formsOf(out, !!rows[i]).forEach((f) => used.add(f));
    return out;
  });
}

export const hasCapture = (value: Val): boolean =>
  value.some((p) => typeof p !== "string" && p.from?.kind === "capture");

// ── parts of a request ───────────────────────────────────────────────────────

/** The request's values with the credentials apart, so a row can leave those out. */
function splitCredentials(m: RequestModel) {
  const headers: Entry[] = [];
  const cookies: Entry[] = [];
  const credentials = {
    headers: [] as Entry[],
    query: [] as Entry[],
    cookies: [] as Entry[],
    basic: null as CredentialGroup["basic"],
  };
  const type = requestContentType(m);
  if (type) headers.push({ key: "Content-Type", value: [type] });
  let authorized = false;
  for (const [name, value] of m.headers) {
    const lower = name.toLowerCase();
    // The library counts what it sends: a length from the command is wrong as soon as a value changes.
    if (lower === "content-length" || lower === "transfer-encoding") continue;
    if (lower === "cookie") {
      const pairs = splitCookies(value);
      if (pairs) {
        for (const pair of pairs)
          (isSecretCookie(pair.key, valText(pair.value)) || hasSecret(pair.value)
            ? credentials.cookies
            : cookies
          ).push(pair);
        continue;
      }
    }
    authorized ||= lower === "authorization";
    (isSecretHeaderName(name) || hasSecret(value) ? credentials.headers : headers).push({
      key: name,
      value,
    });
  }
  if (m.bearer && !authorized)
    credentials.headers.push({ key: "Authorization", value: mergeVal(["Bearer ", ...m.bearer]) });
  else if (m.auth?.type === "basic" && !authorized)
    credentials.basic = { user: m.auth.user, password: m.auth.password };
  for (const [name, value] of m.cookies)
    (isSecretCookie(name, valText(value)) || hasSecret(value) ? credentials.cookies : cookies).push(
      { key: name, value }
    );
  const keys = numbered(m.query.map(([name]) => name));
  const query: Entry[] = [];
  m.query.forEach(([name, value], i) =>
    (isSecretName(name) || hasSecret(value) ? credentials.query : query).push({
      key: keys[i]!,
      value,
    })
  );
  return { headers, query, cookies, credentials };
}

/** "sid=" + SID + "; theme=dark" as its cookies; null for a header that isn't pairs. */
function splitCookies(value: Val): Entry[] | null {
  const out: Entry[] = [];
  let open: Array<string | SecretPart> = [];
  const close = (): boolean => {
    const [first, ...rest] = open;
    open = [];
    if (first === undefined) return true;
    if (typeof first !== "string") return false;
    const eq = first.indexOf("=");
    if (eq < 1) return !first.trim() && !rest.length;
    out.push({ key: first.slice(0, eq).trim(), value: mergeVal([first.slice(eq + 1), ...rest]) });
    return true;
  };
  for (const piece of value) {
    if (typeof piece !== "string") {
      open.push(piece);
      continue;
    }
    const parts = piece.split(/;\s*/);
    for (const [i, part] of parts.entries()) {
      if (i && !close()) return null;
      if (part) open.push(part);
    }
  }
  return close() ? out : null;
}

/** The types curl knows by a file's name; it sends any other as application/octet-stream. */
const FILE_TYPES: Readonly<Record<string, string>> = {
  gif: "image/gif",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  svg: "image/svg+xml",
  txt: "text/plain",
  htm: "text/html",
  html: "text/html",
  pdf: "application/pdf",
  xml: "application/xml",
};
const fileType = (path: string): string =>
  FILE_TYPES[/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? ""] ?? "application/octet-stream";

/** Another file goes out with its own type, as curl does it; one that was given with ;type= stays. */
const withFileTypes = (set: CaseRow["set"], guessed: ReadonlyMap<Place, string>): CaseRow["set"] =>
  set.map((change) => {
    const mime = guessed.get(change.place);
    if (!mime || !("file" in change.value) || change.value.file.includes(";type=")) return change;
    const own = fileType(change.value.file);
    return own === mime
      ? change
      : { ...change, value: { file: `${change.value.file};type=${own}` } };
  });

/** Whether the test has the value at this place in a variable, for a check that compares the answer with it. */
function sendsApart(r: PlannedRequest, place: Place): boolean {
  if (/^(\/|$)/.test(place)) return r.body.kind === "json";
  const has = (kind: string, list: readonly Entry[]) =>
    list.some((e) => place === `${kind} ${e.key}`);
  return (
    has("path", r.pathValues) ||
    has("query", r.query) ||
    has("header", r.headers) ||
    has("cookie", r.cookies) ||
    has("form", r.body.kind === "form" ? r.body.entries : r.compared)
  );
}

const APART = /^(form|xml|part) /;

function formEntries({ form, body }: RequestModel): Entry[] {
  if (!form || body.kind === "none" || body.kind === "files") return [];
  const pairs = formPairs(body.text).filter((pair) => pair.rawName);
  const keys = numbered(pairs.map((pair) => pair.name));
  return pairs.map((pair, i) => ({
    key: keys[i]!,
    value: body.cuts?.find((c) => c.span.start === pair.span.start)?.hole.value ?? [pair.value],
  }));
}

function planBody(m: RequestModel, varied: ReadonlySet<Place>): PlanBody {
  const b = m.body;
  if (m.multipart && m.parts.length) {
    const keys = numbered(m.parts.map((p) => p.name));
    return {
      kind: "parts",
      parts: m.parts.map((p, i) =>
        p.kind === "file"
          ? { key: keys[i]!, path: p.path, mime: p.mime ?? fileType(p.path) }
          : { key: keys[i]!, value: p.value, mime: p.mime }
      ),
    };
  }
  if (b.kind === "none") return b;
  if (b.kind === "files") return { kind: "file", pieces: b.pieces };
  const pieces = b.pieces ?? [b.text];
  const changes = [...varied].some((p) => APART.test(p));
  if (m.form) {
    // Each pair apart, so a row can change it; the values are encoded again when the test runs.
    return changes ? { kind: "form", entries: formEntries(m) } : { kind: "text", pieces };
  }
  if (b.value !== undefined && b.value !== null && typeof b.value === "object")
    return { kind: "json", text: b.text, value: b.value, pieces, holes: b.holes ?? new Map() };
  if (m.detectedFormat === "xml" && changes)
    return { kind: "xml", pieces: xmlPieces(b.text, b.cuts ?? [], varied) };
  return { kind: "text", pieces };
}

/** The body's text with an element or attribute apart wherever a row changes it or leaves it out. */
function xmlPieces(
  text: string,
  cuts: ReadonlyArray<{ span: Span; hole: BodyHole<Val> }>,
  varied: ReadonlySet<Place>
): XmlPiece[] {
  const spots = locateXml(text).filter((spot) => varied.has(`xml ${spot.path}`));
  const between = (start: number, end: number, skip?: string): XmlPiece[] => {
    const out: XmlPiece[] = [];
    let at = start;
    const plain = (to: number) => {
      for (const { span, hole } of [...cuts].sort((a, b) => a.span.start - b.span.start)) {
        if (span.start < at || span.end > to) continue;
        if (span.start > at) out.push(text.slice(at, span.start));
        out.push(hole);
        at = span.end;
      }
      if (to > at) out.push(text.slice(at, to));
      at = to;
    };
    for (const spot of spots) {
      if (spot.path === skip || spot.outer.start < at || spot.outer.end > end) continue;
      plain(spot.outer.start);
      out.push({
        place: `xml ${spot.path}`,
        before: text.slice(spot.outer.start, spot.inner.start),
        inner: between(spot.inner.start, spot.inner.end, spot.path),
        after: text.slice(spot.inner.end, spot.outer.end),
      });
      at = spot.outer.end;
    }
    plain(end);
    return out;
  };
  return between(0, text.length);
}

// ── rows and checks ──────────────────────────────────────────────────────────

const NO_ROWS = { varied: new Set<Place>(), accepted: null, rejected: null };

function rowsOf(
  item: SuiteItem,
  suite: SuiteDesign,
  settings: SuiteSettings,
  plan: SuitePlan,
  wanted: boolean
): { varied: Set<Place>; accepted: Rows | null; rejected: Rows | null } {
  const design = item.parsed.test_design;
  const table = design?.cases;
  if (!wanted || !table || !hasRows(table)) return NO_ROWS;
  const status = design.status?.length ? design.status : [Number(item.statusCode) || 200];
  const expanded = expandCases(table, {
    places: listPlaces(item.parsed),
    status,
    badValueStatus: rejectedStatus(design, suite),
    nullable: new Set((design.spec?.fields ?? []).filter((f) => f.nullable).map((f) => f.place)),
    credentials: requestCredentials(item.parsed).places,
  });
  if (expanded.problem) throw new SuitePlanError(item.name, expanded.problem);
  let { accepted, rejected } = expanded;
  if (settings.setup === "framework" && suite.framework.addsCredentials) {
    const before = rejected.length;
    rejected = rejected.filter((row) => !row.id.startsWith("bad:access:"));
    if (rejected.length < before)
      plan.left.push(
        `${item.name}: ${count(before - rejected.length, "access case")}. Your framework adds the credentials, so a test can't leave them out.`
      );
  }
  // One row with nothing changed is the request itself: a plain test.
  if (accepted.length === 1 && !accepted[0]!.set.length) accepted = [];
  return {
    varied: new Set([...accepted, ...rejected].flatMap((row) => row.set.map((s) => s.place))),
    accepted: accepted.length ? { rows: accepted, expected: status } : null,
    rejected: rejected.length ? { rows: rejected, expected: suite.badValueStatus } : null,
  };
}

const TEXT_CHECKS = new Set<Check["kind"]>(["contains", "header", "empty", "time"]);
const XML_CHECKS = new Set<Check["kind"]>(["xmlThere", "xmlEquals"]);

const checksOf = (checks: readonly Check[], target: TargetId): Check[] =>
  checks.filter(({ kind }) => !XML_CHECKS.has(kind) || target !== "playwright-ts");

// ── flows ────────────────────────────────────────────────────────────────────

/** The flow's name as a method: not a word of a language, nor a method its class already has. */
const flowName = (title: string): string => {
  const name = camel(title);
  return isJavaKeyword(name) || TAKEN.test(name) ? `${name}Flow` : name;
};

function planFlow(
  flow: Flow,
  items: ReadonlyMap<string, SuiteItem>
): {
  flow: PlannedFlow;
  steps: Array<{ step: PlannedStep; captures: ReadonlyMap<Place, Val> }>;
} {
  const names = uniqueNames(flow.steps.map((s) => items.get(s.item)!.methodName));
  const made = flow.steps.map((s, i) => {
    const item = items.get(s.item)!;
    const captures = new Map<Place, Val>();
    for (const link of flow.links)
      for (const use of link.uses)
        if (use.step === s.id)
          captures.set(
            use.place,
            mergeVal([
              use.before ?? "",
              {
                env: "",
                value: "",
                from: { kind: "capture", name: link.name, text: link.source.kind !== "body" },
              },
              use.after ?? "",
            ])
          );
    const step: PlannedStep = {
      kind: s.kind,
      title: item.name,
      name: names[i]!,
      // Filled in once every request's shared values are known.
      request: { id: item.id } as PlannedRequest,
      captures: flow.links
        .filter((link) => link.from === s.id && link.uses.length)
        .map((link) => ({
          name: link.name,
          link,
          secret: linkIsSecret(flow, link, items) ? envName(link.name) : null,
          text: link.source.kind !== "body",
        })),
      ...(s.wait && { wait: s.wait }),
    };
    return { id: s.id, step, captures };
  });

  const steps: PlannedStep[] = [];
  const cleanUps = made.filter(({ step }) => step.kind === "cleanUp");
  const position = new Map(made.map(({ id }, i) => [id, i]));
  /** The step that a clean-up has to wait for: the last one that gives it a value, or none. */
  const needs = cleanUps.map(({ id }) =>
    Math.max(
      -1,
      ...flow.links
        .filter((l) => l.uses.some((u) => u.step === id))
        .map((l) => position.get(l.from)!)
        .filter((i) => made[i]!.step.kind !== "signIn")
    )
  );
  /**
   * Clean-ups run the last one first, so what was made last goes first. One that needs no step's value waits for the
   * test to begin only, and so also runs after a failure; if others follow it in the list, for them.
   */
  const due = needs.map((at, n) => (at < 0 ? Math.max(-1, ...needs.slice(n + 1)) : at));
  // Those of one step run in the order of the list.
  const cleanUpsAt = (at: number) =>
    cleanUps.flatMap(({ step }, n) => (due[n] === at ? [step] : [])).reverse();
  steps.push(...cleanUpsAt(-1));
  made.forEach(({ step }, i) => {
    if (step.kind === "step" || step.kind === "wait") steps.push(step);
    steps.push(...cleanUpsAt(i));
  });
  return {
    flow: {
      name: flowName(flow.name),
      title: flow.name,
      tags: flow.tags ?? [],
      signIn: made.filter(({ step }) => step.kind === "signIn").map(({ step }) => step),
      steps,
      get cased() {
        return (
          steps.find((s) => s.kind === "step" && (s.request.accepted || s.request.rejected)) ?? null
        );
      },
    },
    steps: made,
  };
}

/** client.pem as the .p12 that Java reads: the same name, another ending. */
export const p12Name = (cert: string): string =>
  /\.(p12|pfx)$/i.test(cert) ? cert : `${cert.replace(/\.[^./\\]+$/, "")}.p12`;

// ── names of connections, settings and secrets ───────────────────────────────

/** BASE_URL gives base(), AUTH_BASE_URL auth(). One host's other settings say how they differ: baseRedirects(). */
function nameConnections(connections: Connection[]): void {
  const used = new Set<string>();
  const first = new Map<string, Connection>();
  const certificates: string[] = [];
  for (const c of connections) {
    if (c.certificate) {
      const key = JSON.stringify(c.certificate);
      if (!certificates.includes(key)) certificates.push(key);
      const n = certificates.indexOf(key);
      c.certificateSuffix = n ? `_${n + 1}` : "";
    }
    const stem = camel(c.setting.replace(/_?(BASE_)?URL$/i, "") || "base");
    const main = first.get(c.setting);
    let name = stem === "credentials" ? "credentialsHost" : stem;
    if (main) {
      const differs = [
        !same(c.certificate, main.certificate) && "Certificate",
        c.insecure !== main.insecure && (c.insecure ? "AnyCertificate" : "Verified"),
        !same(c.proxy, main.proxy) && (c.proxy ? "Proxy" : "Direct"),
        c.redirects !== main.redirects && (c.redirects === 0 ? "NoRedirects" : "Redirects"),
        (c.connectMs !== main.connectMs || c.maxMs !== main.maxMs) && "Timeout",
      ].filter(Boolean);
      name += differs[0] ?? "Other";
    } else first.set(c.setting, c);
    let out = name;
    for (let n = 2; used.has(out.toLowerCase()); n++) out = `${name}${n}`;
    used.add(out.toLowerCase());
    c.name = out;
  }
}

/** Every value of the plan, for what it reads. */
function* valuesOf(plan: SuitePlan): Generator<Val> {
  const entries = function* (list: readonly Entry[]) {
    for (const e of list) yield e.value;
  };
  for (const c of plan.connections) {
    yield* entries(c.headers);
    yield* entries(c.query);
    if (c.proxy?.password) yield c.proxy.password;
    if (c.certificate?.password) yield c.certificate.password;
  }
  for (const c of plan.credentials) {
    yield* entries(c.entries);
    if (c.basic) yield* [c.basic.user, c.basic.password];
  }
  const xml = function* (pieces: readonly XmlPiece[]): Generator<Val> {
    for (const p of pieces)
      if (typeof p !== "string") {
        if ("place" in p) yield* xml(p.inner);
        else yield p.value;
      }
  };
  for (const r of allRequests(plan)) {
    yield* entries(r.pathValues);
    yield* entries(r.query);
    yield* entries(r.headers);
    yield* entries(r.cookies);
    if (r.auth) yield* [r.auth.user, r.auth.password];
    const b = r.body;
    if (b.kind === "form") yield* entries(b.entries);
    else if (b.kind === "parts") for (const p of b.parts) yield "value" in p ? p.value : [];
    else if (b.kind === "json" || b.kind === "xml" || b.kind === "text") yield* xml(b.pieces);
  }
}

/**
 * Whether the user's own client already knows this host ("It already sets the base URL"). It knows one, the host that
 * most requests go to; any other is written into the tests.
 */
export const hostIsTheirs = (plan: SuitePlan, c: Connection): boolean =>
  plan.settings.setup === "framework" &&
  plan.suite.framework.setsBaseUrl &&
  // java.net.http's client has no base URL to set.
  plan.settings.target !== "java-httpclient" &&
  c.setting === mainHost(plan);

function mainHost(plan: SuitePlan): string | undefined {
  const count = new Map<string, number>();
  for (const { connection } of allRequests(plan))
    count.set(connection.setting, (count.get(connection.setting) ?? 0) + 1);
  // The first of them when several are used as much.
  return [...count].reduce<[string, number] | undefined>(
    (most, one) => (!most || one[1] > most[1] ? one : most),
    undefined
  )?.[0];
}

export function allRequests(plan: SuitePlan): PlannedRequest[] {
  return [
    ...plan.requests,
    ...plan.flows.flatMap((f) => [...f.signIn, ...f.steps].map((s) => s.request)),
  ];
}

function collectNames(plan: SuitePlan): void {
  const settings = new Map<string, string | null>();
  for (const c of plan.connections)
    if (!hostIsTheirs(plan, c)) settings.set(c.setting, c.required ? null : c.baseUrl);
  for (const { certificate: given, certificateSuffix: suffix } of plan.connections) {
    if (!given) continue;
    const java =
      plan.settings.target !== "playwright-ts" && plan.settings.target !== "python-pytest";
    // Playwright takes the .pem pair; the other Java targets the .p12 made from it.
    const p12 = java && plan.settings.target !== "playwright-java" && !given.p12;
    // requests reads PEM files only, which the README makes from a .p12.
    const pem = given.p12 && plan.settings.target === "python-pytest";
    if (given.cert)
      settings.set(
        `CLIENT_CERT${suffix}`,
        pem ? "client.pem" : p12 ? p12Name(given.cert) : given.cert
      );
    if (given.key && !given.p12 && !p12) settings.set(`CLIENT_KEY${suffix}`, given.key);
    if (given.ca && !plan.settings.target.startsWith("playwright"))
      settings.set(`CA_CERT${suffix}`, given.ca);
  }
  const secrets = new Set<string>();
  for (const value of valuesOf(plan))
    for (const part of value) {
      if (typeof part === "string") continue;
      if (!part.from) secrets.add(part.env);
      else if (part.from.kind === "setting" && !settings.has(part.env))
        settings.set(part.env, part.from.required ? null : part.value);
    }
  for (const request of allRequests(plan))
    for (const rows of [request.accepted, request.rejected])
      for (const row of rows?.rows ?? [])
        for (const { value } of row.set) if ("secret" in value) secrets.add(value.secret);
  plan.secrets = [...secrets];
  plan.settingsList = [...settings].map(([name, value]) => ({ name, value }));
}
