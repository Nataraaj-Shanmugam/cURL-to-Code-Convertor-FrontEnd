/** A proxy address split into the parts the editor shows: http://user:pw@proxy.local:3128. */
export interface ProxyParts {
  /** "http", "socks5h"…; empty when the address has none (curl then assumes http). */
  scheme: string;
  /** "user:password" as written, or empty. */
  credentials: string;
  host: string;
  port: string;
  /** Anything after the port, kept as written. */
  rest: string;
}

const PROXY_RE = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(?:([^@/]*)@)?(\[[^\]]*\]|[^:/]*)(?::(\d*))?(.*)$/i;

export function parseProxy(value: string): ProxyParts {
  const m = PROXY_RE.exec(value.trim());
  /* c8 ignore next -- every string matches: each group is optional and the last takes the rest */
  if (!m) return { scheme: "", credentials: "", host: value, port: "", rest: "" };
  return {
    scheme: m[1] ?? "",
    credentials: m[2] ?? "",
    host: m[3] ?? "",
    port: m[4] ?? "",
    rest: m[5] ?? "",
  };
}

export function buildProxy(parts: ProxyParts): string {
  const scheme = parts.scheme ? `${parts.scheme}://` : "";
  const creds = parts.credentials ? `${parts.credentials}@` : "";
  const port = parts.port ? `:${parts.port}` : "";
  return `${scheme}${creds}${parts.host.trim()}${port}${parts.rest}`;
}

/** The user name of "user:password", for display; the password is never shown. */
export function proxyUser(credentials: string): string {
  const i = credentials.indexOf(":");
  return i === -1 ? credentials : credentials.slice(0, i);
}
