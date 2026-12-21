/**
 * PowerShell Invoke-WebRequest / Invoke-RestMethod (Chrome "Copy as PowerShell") translated into the equivalent curl
 * arguments. A port of the 3.0 back end's _powershell_web_request_args.
 */
import { TokenizeError } from "@/lib/curl/tokenizer";

const PS_INVOKE = /^[ \t]*(?:\$[\w:]+[ \t]*=[ \t]*)?(?:Invoke-WebRequest|Invoke-RestMethod|iwr|irm)(?![\w-])/im;
const PS_TOKEN = new RegExp(
  [
    String.raw`(?<ws>(?:[ \t]|` + "`" + String.raw`\r?\n)+)`,
    String.raw`(?<nl>\r?\n|;)`,
    String.raw`(?<dq>"[^"` + "`" + String.raw`]*(?:(?:` + "`" + String.raw`.|"")[^"` + "`" + String.raw`]*)*(?<dqEnd>"|$(?![\s\S])))`,
    String.raw`(?<sq>'[^']*(?:''[^']*)*(?<sqEnd>'|$(?![\s\S])))`,
    String.raw`(?<url>https?://[^\s"'` + "`" + String.raw`;)]+)`,
    String.raw`(?<op>@\{|[{}()=,])`,
    String.raw`(?<word>[^\s"'` + "`" + String.raw`@{}()=,;]+|.)`,
  ].join("|"),
  "gs",
);
const PS_DQ_MAP: Record<string, string> = { n: "\n", r: "\r", t: "\t", "0": "\0", a: "\x07", b: "\b", f: "\f", v: "\v", e: "\x1b" };
const PS_SWITCHES = new Set([
  "-usebasicparsing", "-skipcertificatecheck", "-disablekeepalive", "-skipheadervalidation", "-passthru",
  "-allowunencryptedauthentication", "-skiphttperrorcheck", "-resume", "-noproxy", "-usedefaultcredentials",
  "-preservefileauthorizationmetadata",
]);
const PS_SILENT = new Set(["-usebasicparsing", "-websession", "-sessionvariable"]);
const INVOKE_WORDS = new Set(["invoke-webrequest", "invoke-restmethod", "iwr", "irm"]);

type Kind = "str" | "word" | "url" | "op" | "nl";
type Tok = [Kind, string];

function psString(kind: string, text: string): string {
  const inner = text.endsWith(kind === "sq" ? "'" : '"') && text.length > 1 ? text.slice(1, -1) : text.slice(1);
  if (kind === "sq") return inner.replace(/''/g, "'");
  return inner.replace(/`(.)|""/gs, (_m, ch?: string) => (ch === undefined ? '"' : PS_DQ_MAP[ch] ?? ch));
}

export interface PowerShellArgs {
  args: string[];
  ignored: string[];
}

/** Returns null when the command is not PowerShell. */
export function powershellWebRequestArgs(command: string): PowerShellArgs | null {
  const lowered = command.toLowerCase();
  if (![...INVOKE_WORDS].some((w) => lowered.includes(w))) return null;
  if (!PS_INVOKE.test(command)) return null;

  const toks: Tok[] = [];
  for (const m of command.matchAll(PS_TOKEN)) {
    const g = m.groups!;
    if (g.ws !== undefined) continue;
    if (g.dq !== undefined || g.sq !== undefined) {
      const kind = g.dq !== undefined ? "dq" : "sq";
      const end = kind === "dq" ? g.dqEnd : g.sqEnd;
      if (!end) throw new TokenizeError("No closing quotation");
      toks.push(["str", psString(kind, m[0])]);
    } else if (g.nl !== undefined) toks.push(["nl", m[0]]);
    else if (g.url !== undefined) toks.push(["url", m[0]]);
    else if (g.op !== undefined) toks.push(["op", m[0]]);
    else toks.push(["word", m[0]]);
  }

  const text = (t: Tok | undefined): string | null => (t && (t[0] === "str" || t[0] === "word" || t[0] === "url") ? t[1] : null);
  const isOp = (t: Tok | undefined, op: string) => !!t && t[0] === "op" && t[1] === op;
  const matching = (idx: number, open: string, close: string): number => {
    let depth = 0;
    for (let k = idx; k < toks.length; k++) {
      if (isOp(toks[k], open) || (open === "{" && isOp(toks[k], "@{"))) depth++;
      else if (isOp(toks[k], close)) {
        depth--;
        if (depth === 0) return k;
      }
    }
    return toks.length - 1;
  };

  const invoke = toks.findIndex((t) => t[0] === "word" && INVOKE_WORDS.has(t[1].toLowerCase()));
  if (invoke < 0) return null;

  let userAgent: string | null = null;
  const cookies: string[] = [];
  for (let k = 0; k < invoke; k++) {
    const [kind, val] = toks[k]!;
    if (kind === "word" && val.toLowerCase().endsWith(".useragent") && k + 2 < invoke && isOp(toks[k + 1], "=")) {
      userAgent = text(toks[k + 2]);
    }
    if (kind === "word" && val.toLowerCase() === "system.net.cookie" && k + 4 < invoke && isOp(toks[k + 1], "(")) {
      const name = text(toks[k + 2]);
      const value = isOp(toks[k + 3], ",") ? text(toks[k + 4]) : null;
      if (name !== null && value !== null) cookies.push(`${name}=${value}`);
    }
  }

  const params = new Map<string, unknown>();
  const positional: string[] = [];
  let k = invoke + 1;
  while (k < toks.length && toks[k]![0] !== "nl") {
    const [kind, val] = toks[k]!;
    if (kind === "word" && val.startsWith("-") && val.length > 1 && !/\d/.test(val[1]!)) {
      const name = val.toLowerCase().replace(/:+$/, "");
      if (PS_SWITCHES.has(name) || k + 1 >= toks.length || toks[k + 1]![0] === "nl") {
        params.set(name, true);
        k++;
        continue;
      }
      const next = toks[k + 1]!;
      if (isOp(next, "@{")) {
        const end = matching(k + 1, "{", "}");
        const table: Record<string, string> = {};
        let entry: Tok[] = [];
        for (const t of [...toks.slice(k + 2, end), ["nl", ""] as Tok]) {
          if (t[0] === "nl") {
            if (entry.length >= 3 && isOp(entry[1], "=") && text(entry[0]) !== null) {
              table[text(entry[0])!] = entry.slice(2).map((x) => text(x) ?? "").join("");
            }
            entry = [];
          } else entry.push(t);
        }
        params.set(name, table);
        k = end + 1;
      } else if (isOp(next, "(")) {
        const end = matching(k + 1, "(", ")");
        const inner = toks.slice(k + 2, end).filter((t) => t[0] === "str").map((t) => t[1]);
        params.set(name, inner.length ? inner[inner.length - 1] : null);
        k = end + 1;
      } else {
        params.set(name, text(next));
        k += 2;
      }
      continue;
    }
    const t = text(toks[k]);
    if (t !== null) positional.push(t);
    k++;
  }

  const take = (name: string): unknown => {
    const v = params.get(name);
    params.delete(name);
    return v;
  };
  const args: string[] = [];
  const url = (take("-uri") as string | null | undefined) || positional.find((p) => p.includes("://"));
  if (url) args.push(url);
  if (params.get("-method")) args.push("-X", String(take("-method")));
  const headers = take("-headers");
  if (headers && typeof headers === "object") {
    for (const [key, value] of Object.entries(headers as Record<string, string>)) args.push("-H", `${key}: ${value}`);
  }
  if (params.get("-contenttype")) args.push("-H", `Content-Type: ${String(take("-contenttype"))}`);
  userAgent = (take("-useragent") as string | null | undefined) || userAgent;
  if (userAgent) args.push("-A", userAgent);
  if (cookies.length) args.push("-b", cookies.join("; "));
  const body = params.get("-body");
  if (body !== undefined && body !== null) args.push("--data-raw", String(take("-body")));
  else if (params.get("-infile")) args.push("-d", `@${String(take("-infile"))}`);
  if (take("-skipcertificatecheck")) args.push("-k");
  if (params.get("-timeoutsec")) args.push("-m", String(take("-timeoutsec")));
  if (params.get("-proxy")) args.push("-x", String(take("-proxy")));
  const handled = new Set(["-method", "-body", "-infile", "-contenttype", "-useragent"]);
  const ignored = [...params.keys()].filter((name) => !PS_SILENT.has(name) && !handled.has(name));
  return { args, ignored };
}
