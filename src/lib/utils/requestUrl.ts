import type { ParsedCurl } from "@/types/curl";
import { extractPathParameters } from "@/lib/curl/pathParams";
import { parseQuery, splitUrl as splitAddress, splitUserinfo, unquote } from "@/lib/curl/url";
import { buildFullUrl } from "./urlBuilder";
import { deepEqual } from "./deepEqual";

/**
 * Keeps `url` and its parts (`base_url`, `endpoint`, `query_params`) consistent: the backend
 * receives all four, so an edit to one side must be reflected on the other.
 */

export interface UrlParts {
  base_url: string;
  endpoint: string;
  query_params: Record<string, unknown>;
}

const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

const isEmptyRecord = (value: unknown): boolean =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 0;

/** Query parameters of a URL; a repeated name becomes an array, like the backend's parser. */
const queryParamsOf = (search: URLSearchParams): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  search.forEach((value, key) => {
    if (key === "__proto__" || key === "prototype" || key === "constructor") return;
    const prev = out[key];
    if (prev === undefined) out[key] = value;
    else if (Array.isArray(prev)) prev.push(value);
    else out[key] = [prev, value];
  });
  return out;
};

export const buildQueryString = (params: Record<string, unknown> | undefined): string => {
  if (!params || typeof params !== "object") return "";
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (Array.isArray(v)) v.forEach(item => search.append(k, String(item)));
    else search.append(k, String(v ?? ""));
  });
  return search.toString();
};

/**
 * Splits an absolute URL. When `currentBaseUrl` is a prefix of the URL (e.g. a base with a path
 * such as `https://host/v1`), it is kept and only the rest becomes the endpoint.
 * Returns null for anything `URL` can't parse (scheme-less hosts, `{{templates}}`).
 */
export const splitUrl = (url: unknown, currentBaseUrl?: unknown): UrlParts | null => {
  if (typeof url !== "string" || !url.trim()) return null;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(parsedUrl.protocol)) return null;

  const origin = `${parsedUrl.protocol}//${parsedUrl.host}`;
  let base_url = origin;
  let endpoint = parsedUrl.pathname || "/";
  if (typeof currentBaseUrl === "string" && currentBaseUrl) {
    const base = currentBaseUrl.replace(/\/+$/, "");
    const withoutQuery = url.trim().split(/[?#]/)[0]!;
    if (base.length > origin.length && withoutQuery.startsWith(base)) {
      const rest = withoutQuery.slice(base.length);
      if (rest === "" || rest.startsWith("/")) {
        base_url = currentBaseUrl;
        endpoint = rest || "/";
      }
    }
  }
  return { base_url, endpoint, query_params: queryParamsOf(parsedUrl.searchParams) };
};

/**
 * Defensive normalisation of a parse result (restored from production's `normalizeParsedCurl`):
 * derives `base_url`, `endpoint` and `query_params` from `url` when the backend left them out,
 * builds `url` from its parts when it is missing, defaults `method`, and falls back to `raw_data`
 * for a missing body. Unlike production it keeps every other field as returned, including
 * `false`, `0`, empty values and config sections.
 */
export const normalizeParsedCurl = (raw: ParsedCurl): ParsedCurl => {
  const out = { ...raw } as ParsedCurl;
  out.method = typeof out.method === "string" && out.method.trim() ? out.method.trim().toUpperCase() : "GET";

  if ((out.data === undefined || out.data === null) && typeof out.raw_data === "string" && out.raw_data) {
    out.data = out.raw_data;
  }

  const parts = splitUrl(out.url, out.base_url);
  if (parts) {
    if (isBlank(out.base_url)) out.base_url = parts.base_url;
    if (isBlank(out.endpoint)) out.endpoint = parts.endpoint;
    const hasQuery = Object.keys(parts.query_params).length > 0;
    if (hasQuery && (out.query_params === undefined || out.query_params === null || isEmptyRecord(out.query_params))) {
      out.query_params = parts.query_params;
    }
  } else if (isBlank(out.url) && !isBlank(out.base_url)) {
    out.url = buildFullUrl(out);
  }
  return out;
};

/** Credentials written in an address (https://user:pass@host) are the request's sign-in, as the parser reads them. */
const withCredentials = (request: ParsedCurl, userinfo: string | null | undefined): ParsedCurl => {
  if (!userinfo) return request;
  const { user, password } = splitUserinfo(userinfo);
  return {
    ...request,
    auth_config: {
      ...request.auth_config,
      user: unquote(user),
      ...(password === null ? {} : { password: unquote(password) }),
    },
  };
};

/** The request sent to a whole address: read as the parser reads one, credentials included. */
const withAddress = (request: ParsedCurl, address: string): ParsedCurl => {
  const parts = splitAddress(address)!;
  const out: ParsedCurl = {
    ...request,
    url: address,
    base_url: `${parts.scheme}://${parts.host}`,
    endpoint: parts.path || "/",
    query_params: parseQuery(parts.query),
  };
  return withCredentials(out, parts.userinfo);
};

/**
 * The generators write the path from `path_template`, so a new endpoint needs its own: /users/{id} edited to
 * /members kept being sent to /users. An edit of the template itself is left alone.
 */
const withPathParameters = (prev: ParsedCurl, next: ParsedCurl): ParsedCurl => {
  if (next.endpoint === prev.endpoint || next.path_template !== prev.path_template) return next;
  if (fillsTemplate(next)) return next;
  const { template, params } = extractPathParameters(String(next.endpoint ?? ""));
  const out = { ...next };
  delete out.path_template;
  delete out.path_parameters;
  const { pathValues, ...design } = next.test_design ?? {};
  const kept = Object.entries(pathValues ?? {}).filter(([name]) => params.includes(name));
  if (pathValues)
    out.test_design = { ...design, ...(kept.length && { pathValues: Object.fromEntries(kept) }) };
  return params.length ? { ...out, path_template: template, path_parameters: params } : out;
};

/** /users/5 for /users/{id}, where the test keeps 5 as the variable's value: the template still holds. */
const fillsTemplate = ({ endpoint, path_template: template, test_design }: ParsedCurl): boolean => {
  if (!template || !Object.keys(test_design?.pathValues ?? {}).length) return false;
  const own = template.split("/");
  const typed = String(endpoint ?? "").split(/[?#]/)[0]!.split("/");
  return own.length === typed.length && own.every((p, i) => /[{}]/.test(p) || p === typed[i]);
};

/**
 * Called with the state before and after an edit. If the URL was edited, its parts are
 * re-derived; if a part was edited, the URL is rebuilt. A method edit is upper-cased. The editor shows the parts
 * only, so its Endpoint box takes a whole address too.
 */
export const syncRequestUrl = (prev: ParsedCurl, next: ParsedCurl): ParsedCurl => {
  let out = next;

  if (typeof next.method === "string" && next.method !== prev.method) {
    const method = next.method.trim().toUpperCase();
    if (method !== next.method) out = { ...out, method };
  }

  // A whole address typed or pasted as the endpoint replaces the address: https://other.example.com/things?x=5.
  const typedEndpoint = String(next.endpoint ?? "").trim();
  if (next.endpoint !== prev.endpoint && /^https?:\/\/[^/?#\s]/i.test(typedEndpoint))
    return withPathParameters(prev, withAddress(out, typedEndpoint));
  // The same in Base URL. A path there is a base like https://host/v1; with a query it is a whole address.
  const typedBase = String(next.base_url ?? "").trim();
  if (next.base_url !== prev.base_url && /^https?:\/\/[^/?#\s][^?]*\?/i.test(typedBase))
    return withPathParameters(prev, withAddress(out, typedBase));

  // https://user:pass@host/v1 as the base: the credentials are the sign-in, the rest stays the base.
  const userinfo = /^(https?:\/\/)([^/?#\s]*)@/i.exec(typedBase);
  if (next.base_url !== prev.base_url && userinfo)
    out = withCredentials({ ...out, base_url: userinfo[1]! + typedBase.slice(userinfo[0].length) }, userinfo[2]);

  const urlChanged = next.url !== prev.url;
  const baseOrEndpointChanged = next.base_url !== prev.base_url || next.endpoint !== prev.endpoint;
  const queryChanged = !deepEqual(next.query_params, prev.query_params);

  if (urlChanged && !baseOrEndpointChanged && !queryChanged) {
    const parts = splitUrl(next.url, prev.base_url);
    if (!parts) return out;
    // URL escapes the brackets of /users/{id}, which are the template's.
    const path = String(next.url).trim().split(/[?#]/)[0]!;
    if (/[{}<>]/.test(path) && !/[{}<>]/.test(parts.endpoint))
      parts.endpoint = path.replace(/^https?:\/\/[^/]*/i, "") || "/";
    out = withPathParameters(prev, { ...out, endpoint: parts.endpoint });
    const hadQuery = next.query_params !== undefined || Object.keys(parts.query_params).length > 0;
    return {
      ...out,
      base_url: parts.base_url,
      endpoint: parts.endpoint,
      ...(hadQuery ? { query_params: parts.query_params } : {}),
    };
  }

  if (!urlChanged && (baseOrEndpointChanged || queryChanged) && typeof next.url === "string") {
    let url: string;
    if (baseOrEndpointChanged) {
      url = buildFullUrl(out);
    } else {
      const qs = buildQueryString(next.query_params);
      url = next.url.split(/[?#]/)[0]! + (qs ? `?${qs}` : "");
    }
    if (url && url !== next.url) out = { ...out, url };
  }
  return withPathParameters(prev, out);
};
