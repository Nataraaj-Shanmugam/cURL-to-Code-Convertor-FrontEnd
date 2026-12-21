/**
 * Plain-English names for the keys the parser produces (base_url -> "Base URL"). Only the editor's
 * own keys are relabelled: header, query, cookie and path-parameter names are the user's and are shown
 * as typed.
 */
const LABELS: Record<string, string> = {
  method: "Method",
  url: "URL",
  base_url: "Base URL",
  endpoint: "Endpoint",
  path_template: "Path template",
  follow_redirects: "Follow redirects",
  location: "Follow redirects",
  location_trusted: "Send credentials on redirects",
  max_redirs: "Maximum redirects",
  user_agent: "User agent",
  referer: "Referer",
  proxy: "Proxy",
  noproxy: "No proxy for",
  proxy_user: "Proxy sign-in",
  insecure: "Skip certificate check",
  verify: "Verify certificate",
  cacert: "CA certificate",
  capath: "CA certificate folder",
  cert: "Client certificate",
  key: "Client key",
  connect_timeout: "Connect timeout (s)",
  max_time: "Maximum time (s)",
  retry: "Retries",
  retry_delay: "Retry delay (s)",
  retry_max_time: "Retry time limit (s)",
  compressed: "Accept compressed response",
  http_version: "HTTP version",
  output: "Output file",
  remote_name: "Save with the remote name",
  silent: "Silent",
  verbose: "Verbose",
  fail: "Fail on HTTP errors",
  include: "Include response headers",
  interface: "Network interface",
  ipv4: "IPv4 only",
  ipv6: "IPv6 only",
  resolve: "Resolve host",
  keepalive_time: "Keep-alive interval (s)",
};

const ACRONYMS = new Set([
  "url",
  "uri",
  "http",
  "https",
  "ssl",
  "tls",
  "tcp",
  "dns",
  "ftp",
  "id",
  "ip",
  "ca",
]);

/** "max_send_rate" -> "Max send rate"; known acronyms stay upper case. */
export function humanizeKey(key: string): string {
  const words = key.split(/[_\s]+/).filter(Boolean);
  return words
    .map((w, i) => {
      const lower = w.toLowerCase();
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      return i === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(" ");
}

/** The name shown for one of the editor's own keys. */
export function fieldLabel(key: string): string {
  return LABELS[key] ?? humanizeKey(key);
}

/** Whether a section's keys are the parser's (relabelled) or the user's own names (shown as typed). */
export function usesPlainLabels(sectionKey: string): boolean {
  return sectionKey === "request" || sectionKey === "context" || sectionKey.endsWith("_config");
}
