/**
 * What the API should receive for each row of a suite, worked out here apart from the generators: the pasted
 * request with the row's changes applied to it.
 */
import { expandCases, hasRows } from "@/lib/design/cases";
import { requestCredentials } from "@/lib/design/credentials";
import { listPlaces } from "@/lib/design/places";
import { locateXml } from "@/lib/codegen/bodyText";
import type { CaseRow, CaseValue } from "@/types/design";
import type { SuiteDefinition } from "./definitions";
import { digits, escaped, exact } from "./server.mjs";

type Values = Record<string, string>;
type Node = Record<string, unknown> | unknown[];

const PER_RUN: Record<string, string> = {
  "/contact/email": "UNIQUE-EMAIL",
  "header X-Request-Id": "UNIQUE-UUID",
  "query text": "UNIQUE-TEXT",
  "header X-Digits": "UNIQUE",
  "header X-Now": "UNIQUE",
  "header X-Epoch": "UNIQUE",
  "header X-Date": "UNIQUE",
  "header X-Later": "UNIQUE",
  "header X-Signature": "SIGNED",
};

const parts = (pointer: string) =>
  pointer
    .split("/")
    .slice(1)
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));

export function expectedRequests({ items, suite }: SuiteDefinition, env: Values): string[] {
  const out: string[] = [];
  for (const { parsed, statusCode } of items) {
    const design = parsed.test_design!;
    const rows: CaseRow[] = [{ id: "", name: "", set: [] }];
    if (design.cases && hasRows(design.cases)) {
      const all = expandCases(design.cases, {
        places: listPlaces(parsed),
        status: [Number(statusCode)],
        badValueStatus: suite.badValueStatus,
        credentials: requestCredentials(parsed).places,
      });
      rows.splice(0, 1, ...all.accepted, ...all.rejected);
    }
    for (const row of rows) out.push(received(parsed, row, env));
  }
  return out;
}

const text = (value: CaseValue, env: Values): string => {
  if ("secret" in value) return (value.before ?? "") + env[value.secret];
  if ("repeat" in value) return value.repeat.repeat(value.count);
  if ("file" in value) return value.file;
  if ("json" in value)
    return value.json.startsWith('"') ? (JSON.parse(value.json) as string) : value.json;
  return "";
};

function received(
  parsed: SuiteDefinition["items"][number]["parsed"],
  row: CaseRow,
  env: Values
): string {
  const change = (place: string) => row.set.find((s) => s.place === place)?.value;
  /** The pairs of one kind after the row's changes. */
  const pairs = (kind: string, given: Array<[string, string]>): Array<[string, string]> => {
    const seen = new Map<string, number>();
    return given.flatMap(([name, value]): Array<[string, string]> => {
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      const place = `${kind} ${n > 1 ? `${name}#${n}` : name}`;
      const changed = change(place);
      if (changed && "absent" in changed) return [];
      return [[name, changed ? text(changed, env) : (PER_RUN[place] ?? value)]];
    });
  };
  const live = (value: string) =>
    value
      .replace("MADEUP-token-7c1f", env.API_TOKEN!)
      .replace("MADEUP-key-55aa", env.API_KEY!)
      .replace("MADEUP-sid-91", env.SID!);

  let path = (parsed.path_template ?? parsed.endpoint).replace(/\{(\w+)\}/g, (_, name: string) => {
    const changed = change(`path ${name}`);
    return encodeURIComponent(
      changed ? text(changed, env) : parsed.test_design!.pathValues![name]!
    );
  });
  const query = pairs(
    "query",
    Object.entries(parsed.query_params ?? {}).flatMap(([k, v]) =>
      (Array.isArray(v) ? v : [v]).map((x): [string, string] => [k, live(String(x))])
    )
  );
  // Credentials are added to an address before the rest: order in the query carries no meaning, so it is sorted.
  if (query.length)
    path += `?${query
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v).replace(/%20/g, "+")}`)
      .sort()
      .join("&")}`;
  const headers = Object.fromEntries(
    pairs(
      "header",
      Object.entries(parsed.headers ?? {}).map(([k, v]): [string, string] => [k, live(v)])
    ).map(([k, v]) => [k.toLowerCase(), v])
  );
  const cookies = pairs(
    "cookie",
    Object.entries(parsed.cookies ?? {}).map(([k, v]): [string, string] => [k, live(String(v))])
  );
  if (parsed.auth_config) headers.authorization = `Basic ${btoa(`asha:${env.API_PASSWORD}`)}`;
  if (headers["x-stage"]) headers["x-stage"] = env.STAGE!;
  if (cookies.length)
    headers.cookie = cookies
      .map(([k, v]) => `${k}=${v}`)
      .sort()
      .join("; ");

  let body = "";
  const data = typeof parsed.data === "string" ? parsed.data : "";
  if (parsed.form_data || parsed.form_files) {
    headers["content-type"] = "multipart/form-data; boundary";
    body = [
      ...pairs(
        "part",
        Object.entries(parsed.form_data ?? {}).map(([k, v]): [string, string] => [k, String(v)])
      ).map(([k, v]) => `${k}=${v}`),
      ...pairs(
        "part",
        Object.entries(parsed.form_files ?? {}).map(([k, v]): [string, string] => [
          k,
          v.split(";")[0]!,
        ])
      ).map(([k, v]) => `${k}@${v}=${v === "fixture.txt" ? "fixture" : "other"}`),
    ]
      .sort()
      .join("\n");
  } else if (/plain|octet/.test(headers["content-type"] ?? ""))
    body = data.startsWith("plain") ? data : "fixture";
  else if (/^[{[]/.test(data)) body = digits(changedJson(exact(data) as Node, row, env));
  else if (data.startsWith("<")) {
    body = data.replace("MADEUP-xml-31", () => escaped(env.SECRET_KEY!));
    for (const spot of locateXml(data)) {
      const changed = change(`xml ${spot.path}`);
      const whole = data.slice(spot.outer.start, spot.outer.end);
      const inner = data.slice(spot.inner.start, spot.inner.end);
      if (!changed) continue;
      const next = escaped(text(changed, env)).replace(/"/g, "&quot;");
      body = body.replace(whole, () =>
        "absent" in changed ? "" : whole.replace(inner, () => next)
      );
    }
  } else if (data) {
    headers["content-type"] ??= "application/x-www-form-urlencoded";
    body = pairs("form", [...new URLSearchParams(data)] as Array<[string, string]>)
      .map(
        ([k, v]) =>
          `${k}=${encodeURIComponent(v === "MADEUP-pw&-1" ? env.PASSWORD_2! : v).replace(/%20/g, "+")}`
      )
      .join("&");
  }
  return normal(JSON.stringify({ method: parsed.method, url: path, headers, body }));
}

function changedJson(body: Node, row: CaseRow, env: Values): unknown {
  const at = (place: string): [Record<string, unknown>, string] | null => {
    const path = parts(place);
    const last = path.pop()!;
    let node: unknown = body;
    for (const p of path) node = (node as Record<string, unknown> | null)?.[p];
    return node && typeof node === "object" && !("n" in node)
      ? [node as Record<string, unknown>, last]
      : null;
  };
  const put = (place: string, value: unknown) => {
    const spot = at(place);
    if (spot) spot[0][spot[1]] = value;
  };
  if ("password" in body) put("/password", env.PASSWORD);
  if ("secret_code" in body) put("/secret_code", env.SECRET_CODE);
  if (at("/contact/email")) put("/contact/email", "UNIQUE-EMAIL");
  const gone = Symbol("gone");
  const depth = (place: string) => place.split("/").length;
  const own = row.set
    .filter((s) => s.place.startsWith("/"))
    .sort((a, b) => depth(a.place) - depth(b.place));
  for (const { place, value } of own)
    put(place, "absent" in value ? gone : "json" in value ? exact(value.json) : text(value, env));
  const swept = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.filter((v) => v !== gone).map(swept)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([, v]) => v !== gone)
              .map(([k, v]) => [k, swept(v)])
          )
        : value;
  return swept(body);
}

/** A received or expected request with what carries no meaning taken out: the order of the query and the headers. */
export function normal(line: string): string {
  const r = JSON.parse(line) as {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: string;
  };
  const [path, query] = r.url.split("?");
  const headers = Object.fromEntries(
    Object.entries(r.headers).sort(([a], [b]) => (a < b ? -1 : 1))
  );
  if (headers.cookie) headers.cookie = headers.cookie.split("; ").sort().join("; ");
  // A JSON body keeps the order of its keys; a new key is added at the end by every language.
  return JSON.stringify({
    ...r,
    url: query ? `${path}?${query.split("&").sort().join("&")}` : path,
    headers,
  });
}
