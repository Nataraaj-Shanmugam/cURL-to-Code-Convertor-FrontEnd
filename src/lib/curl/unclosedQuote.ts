import { isCmdStyle } from "@/lib/curl/cmdStyle";
import { quoteEnd } from "@/lib/curl/commands";

/**
 * Where a missing quote is most likely: a value that runs on into the next option ("https://a \⏎ -H ") was not
 * closed, although the quote that is left over at the end belongs to a later one.
 */
export function describeUnclosedQuote(command: string): string {
  const cmd = isCmdStyle(command);
  let last = -1;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (ch === "\\") i++;
    else if (ch === '"' || (ch === "'" && !cmd)) {
      const end = quoteEnd(command, i, cmd);
      last = i;
      if (end < 0) break;
      const inside = command.slice(i + 1, end - 1);
      if (
        /[\\^`]\r?\n\s*-{1,2}[A-Za-z]/.test(inside) ||
        /\s-{1,2}[A-Za-z][\w-]*[ =]?\^?$/.test(inside)
      )
        break;
      i = end - 1;
    }
  }
  if (last < 0) return "A quote is opened but never closed. Add the missing quote and parse again.";
  const name = command[last] === "'" ? "single quote (')" : 'double quote (")';
  const before = command.slice(0, last);
  const line = before.split("\n").length;
  const option = /(?:^|\s)(-{1,2}[A-Za-z][\w-]*)[\s=]*[$^]?$/.exec(before)?.[1];
  const where = [
    ...(command.includes("\n") ? [`on line ${line}`] : []),
    ...(option ? [`after ${option}`] : /^\s*curl\s*\^?$/i.test(before) ? ["after curl"] : []),
  ].join(" ");
  return `A ${name}${where ? ` ${where}` : ""} is opened but never closed. Add the missing quote and parse again.`;
}
