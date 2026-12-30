/** What signs a request in, outside its body: the values the access rows leave out, falsify or replace. */
import type { ParsedCurl } from "@/types/curl";
import { buildRequestModel } from "@/lib/codegen/model";
import { numbered } from "@/lib/codegen/places";
import {
  REDACTED_PLACEHOLDER,
  isSecretCookie,
  isSecretHeaderName,
  isSecretName,
  redactAuthorizationValue,
} from "@/lib/utils/redaction";
import type { Credential } from "./cases";

const MARK = "\u0000";

const base64 = (text: string): string =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text)));

/** "Bearer " of "Bearer abc"; "" when the header is the token alone. */
function scheme(value: string): string {
  // In a saved suite the key is gone and its scheme is there.
  const whole = value.split(REDACTED_PLACEHOLDER).join("a-key");
  const masked = redactAuthorizationValue(whole, { placeholder: MARK });
  return masked.endsWith(MARK) && masked !== MARK ? masked.slice(0, -1) : "";
}

export interface RequestCredentials {
  places: Credential[];
  /** Digest, NTLM or a client certificate: a refused sign-in there gives no row that could be checked. */
  unlisted: string[];
}

export function requestCredentials(parsed: ParsedCurl): RequestCredentials {
  const model = buildRequestModel(parsed, { secrets: "inline", certificates: true });
  const text = (v: (typeof model.headers)[number][1]) =>
    v.map((p) => (typeof p === "string" ? p : p.value)).join("");
  const places: Credential[] = [];
  const unlisted: string[] = [];
  const authorization = model.headers.find(([n]) => n.toLowerCase() === "authorization");

  if (authorization) {
    const before = scheme(text(authorization[1]));
    places.push({
      place: `header ${authorization[0]}`,
      wrong: /^basic /i.test(before)
        ? `Basic ${base64("nobody:wrong-password")}`
        : `${before}not-a-valid-token`,
      before,
    });
  } else if (model.bearer)
    places.push({
      place: "header Authorization",
      wrong: "Bearer not-a-valid-token",
      before: "Bearer ",
    });
  else if (model.auth?.type === "basic") {
    const user = text(model.auth.user);
    const isKey = text(model.auth.password) === "";
    places.push({
      place: "header Authorization",
      wrong: `Basic ${base64(isKey ? "not-a-valid-key:" : `${user}:wrong-password`)}`,
      before: "Basic ",
    });
  } else if (model.auth) unlisted.push(`${model.auth.type} sign-in`);

  for (const [name] of model.headers) {
    const lower = name.toLowerCase();
    if (lower === "authorization" || lower === "cookie" || !isSecretHeaderName(name)) continue;
    places.push({ place: `header ${name}`, wrong: "not-a-valid-key", before: "" });
  }
  const keys = numbered(model.query.map(([name]) => name));
  model.query.forEach(([name], i) => {
    if (isSecretName(name))
      places.push({ place: `query ${keys[i]}`, wrong: "not-a-valid-key", before: "" });
  });
  for (const [name, value] of cookiePairs(parsed))
    if (isSecretCookie(name, value))
      places.push({ place: `cookie ${name}`, wrong: "not-a-valid-session", before: "" });
  if (model.certificate?.cert) unlisted.push("the client certificate");
  return { places, unlisted };
}

/** The cookies of -b and of a Cookie header, by name. */
export function cookiePairs(parsed: ParsedCurl): Array<[string, string]> {
  const out = new Map<string, string>();
  for (const [name, value] of Object.entries(parsed.headers ?? {}))
    if (name.toLowerCase() === "cookie")
      for (const piece of String(value).split(/;\s*/)) {
        const eq = piece.indexOf("=");
        if (eq > 0) out.set(piece.slice(0, eq).trim(), piece.slice(eq + 1));
      }
  for (const [name, value] of Object.entries(parsed.cookies ?? {})) out.set(name, String(value));
  return [...out];
}
