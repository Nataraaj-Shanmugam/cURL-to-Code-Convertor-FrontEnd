/** Names of the settings that hold the hosts of a suite: BASE_URL for the first, AUTH_BASE_URL and so on. */

/** "https://auth.example.com/v1" → AUTH; "http://localhost:8080" → LOCALHOST_8080. */
function hostPrefix(baseUrl: string): string {
  const host = /^[a-z][\w+.-]*:\/\/([^/?#]*)/i.exec(baseUrl)?.[1] ?? baseUrl;
  const [name = "", port] = host.split(":");
  const label = /^\d+(?:\.\d+){3}$/.test(name) ? `HOST_${name}` : name.split(".")[0]!;
  const text = port ? `${label}_${port}` : label;
  return (
    text
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toUpperCase() || "OTHER"
  ).replace(/^(?=\d)/, "HOST_");
}

/** https://{{baseUrl}}, from a collection without its environment: there is no address to fall back on. */
export const isOpenHost = (baseUrl: string): boolean => /\{\{/.test(baseUrl);

export function hostSettings(
  baseUrls: readonly string[],
  given: Readonly<Record<string, { name: string }>> = {}
): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set(Object.values(given).map((h) => h.name));
  for (const url of baseUrls) {
    if (out.has(url)) continue;
    const own = given[url]?.name;
    if (own) {
      out.set(url, own);
      continue;
    }
    const base = used.has("BASE_URL") ? `${hostPrefix(url)}_BASE_URL` : "BASE_URL";
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    out.set(url, name);
  }
  return out;
}
