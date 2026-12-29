/** `curl … --next …` sends several requests with one command: here it becomes one command per request. */
import { shellEscape } from "@/lib/parsers/curlText";
import { commandText } from "@/lib/curl/commands";
import { tokenizeCurl } from "@/lib/curl/tokenizer";

export function splitNext(command: string): string[] {
  if (!/(^|\s)(--next|-:)(\s|$)/.test(command)) return [command];
  let args: string[];
  try {
    args = tokenizeCurl(commandText(command) ?? command);
  } catch {
    // The parser says what is wrong with the command.
    return [command];
  }
  const groups: string[][] = [[]];
  for (const arg of args) {
    if (arg === "--next" || arg === "-:") groups.push([]);
    else if (arg !== "\n") groups[groups.length - 1]!.push(arg);
  }
  const real = groups.filter((g) => g.length);
  if (real.length < 2) return [command];
  // curl carries only its global options over to the next request, and none of those changes a request.
  return real.map((group) => `curl ${group.map(word).join(" ")}`);
}

const word = (arg: string) => (/^[\w./:=@%+,-]+$/.test(arg) ? arg : shellEscape(arg));
