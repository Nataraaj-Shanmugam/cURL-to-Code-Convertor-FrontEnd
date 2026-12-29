/** Path parameters of an address: shared by the parser and the editor, which re-reads them when the path changes. */
// A :param fills a whole segment; a colon inside one (/models/gemini:generateContent, urn:li:person) is literal.
const PATH_PARAM_PATTERNS = [
  /\{([^}]+)\}/g,
  /(?<=\/):([a-zA-Z_][a-zA-Z0-9_]*)(?=\/|$)/g,
  /<([^>]+)>/g,
];

/** Finds {param}, :param and <param> path parameters; the template writes them all as {param}. */
export function extractPathParameters(given: string): { template: string; params: string[] } {
  const params = new Set<string>();
  // Postman writes {{userId}}, and {{$guid}} for its own values.
  const path = given.replace(/\{\{\s*\$?([^{}]+?)\s*\}\}/g, "{$1}");
  let template = path;
  for (const pattern of PATH_PARAM_PATTERNS) {
    for (const m of path.matchAll(pattern)) params.add(m[1]!);
    template = template.replace(pattern, (_m, name: string) => `{${name}}`);
  }
  return { template, params: [...params] };
}
