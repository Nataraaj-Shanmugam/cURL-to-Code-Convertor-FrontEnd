import type { ParsedCurl } from "@/types/curl";

/**
 * ParsedCurl has no dedicated "insecure" field. The parser records -k as `ssl_config.basic.insecure`,
 * but a request can also come from an import, an older saved session or the editor's "Add Flag"
 * (which suggests `insecure: true` in both `flags` and `ssl_config`), so every plausible spelling in
 * every section that can carry TLS options is accepted.
 */
const FLAG_SECTIONS = ["ssl_config", "flags", "misc_flags", "network_config"] as const;

/** Keys that mean "skip certificate verification" when truthy. */
const INSECURE_KEYS = new Set([
  "k",
  "insecure",
  "ssl_insecure",
  "insecure_ssl",
  "skip_ssl_verification",
  "skip_ssl_verify",
  "skip_verify",
  "no_verify",
  "disable_ssl_verification",
]);

/** Keys that mean "verify certificates" and therefore signal -k when they are explicitly false. */
const VERIFY_KEYS = new Set(["verify", "verify_ssl", "ssl_verify", "verify_peer", "verify_certificate"]);

const normalizeKey = (key: string) => key.trim().toLowerCase().replace(/^-+/, "").replace(/-/g, "_");

/** Checks one flag group; the parser nests options one level deeper (`ssl_config.basic.insecure`). */
function groupHasInsecure(group: unknown, depth: number): boolean {
  if (!group || typeof group !== "object" || Array.isArray(group)) return false;
  for (const [key, flag] of Object.entries(group as Record<string, unknown>)) {
    const name = normalizeKey(key);
    if (INSECURE_KEYS.has(name) && flag === true) return true;
    if (VERIFY_KEYS.has(name) && flag === false) return true;
    if (depth > 0 && groupHasInsecure(flag, depth - 1)) return true;
  }
  return false;
}

/** True when the parsed cURL carried -k / --insecure (certificate verification disabled). */
export function isInsecureCurl(parsed: ParsedCurl | null | undefined): boolean {
  if (!parsed) return false;
  const record = parsed as unknown as Record<string, unknown>;
  return FLAG_SECTIONS.some((section) => groupHasInsecure(record[section], 1));
}
