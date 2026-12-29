/** Names for the values of a request: the second query parameter called `tag` is "query tag#2". */

/** One key per name, in order: a repeated name gets #2, #3. A name that ends in #1 itself gets a number too. */
export function numbered(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 && !/#\d+$/.test(name) ? name : `${name}#${n}`;
  });
}

/** The name without its number. */
export const plainName = (key: string): string => key.replace(/#\d+$/, "");
