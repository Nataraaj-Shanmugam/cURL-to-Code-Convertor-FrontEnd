/** Headers a browser adds to a copied request, which an API test doesn't need. */
import type { ParsedCurl } from "@/types/curl";

const BROWSER =
  /^(sec-.*|priority|dnt|user-agent|upgrade-insecure-requests|accept-language|accept-encoding|cache-control|pragma|connection|te|x-client-data|x-requested-with|save-data|viewport-width|device-memory|downlink|ect|rtt)$/i;
/** Some APIs check these two, so they are listed and not ticked. */
const CHECKED = /^(origin|referer)$/i;

export interface BrowserHeader {
  name: string;
  /** Whether it is removed unless the user keeps it. */
  ticked: boolean;
}

/** The browser's headers in a request; none when nothing else says it was copied from a browser. */
export function browserHeaders(parsed: ParsedCurl): BrowserHeader[] {
  const names = Object.keys(parsed.headers ?? {});
  if (!names.some((n) => /^(sec-|priority$|upgrade-insecure-requests$)/i.test(n))) return [];
  const extra = [
    ...(parsed.transfer_config?.user_agent ? ["User-Agent (-A)"] : []),
    ...(parsed.transfer_config?.referer ? ["Referer (-e)"] : []),
  ];
  return [
    ...names.filter((n) => BROWSER.test(n)).map((name) => ({ name, ticked: true })),
    ...extra.map((name) => ({ name, ticked: name.startsWith("User") })),
    ...names.filter((n) => CHECKED.test(n)).map((name) => ({ name, ticked: false })),
  ];
}

export function removeHeaders(parsed: ParsedCurl, names: ReadonlySet<string>): ParsedCurl {
  const lower = new Set([...names].map((n) => n.toLowerCase()));
  const headers = Object.fromEntries(
    Object.entries(parsed.headers ?? {}).filter(([n]) => !lower.has(n.toLowerCase()))
  );
  const transfer = { ...parsed.transfer_config };
  if (lower.has("user-agent (-a)")) delete transfer.user_agent;
  if (lower.has("referer (-e)")) delete transfer.referer;
  return {
    ...parsed,
    headers,
    ...(parsed.transfer_config && { transfer_config: transfer }),
  };
}
