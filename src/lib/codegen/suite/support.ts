/**
 * The files of a project's support folder. They are kept as real source files (support/) with marked sections:
 * a section between `@if flag` and `@end` stays only in a project that needs it.
 */
export function withFlags(text: string, flags: ReadonlySet<string>, mark = "//@"): string {
  const out: string[] = [];
  const open: boolean[] = [];
  for (const line of text.split("\n")) {
    const word = line.trim();
    if (word.startsWith(`${mark}if `)) {
      const flag = word.slice(mark.length + 3);
      open.push(flag.startsWith("!") ? !flags.has(flag.slice(1)) : flags.has(flag));
    } else if (word === `${mark}end`) open.pop();
    else if (open.every(Boolean)) out.push(line);
  }
  return out.join("\n").replace(/\n{4,}/g, "\n\n\n");
}
