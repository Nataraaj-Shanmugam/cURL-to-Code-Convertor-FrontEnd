/** What a generated project hides of an answer it quotes in a report. The same patterns run in all three languages. */
import { readFileSync } from "node:fs";
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

const support = (file: string) =>
  readFileSync(`${process.cwd()}/src/lib/codegen/suite/support/${file}`, "utf8");
const source = support("ts/env.ts.txt");

let maskAnswer: (text: string) => string;
let secret: (name: string, value: string) => string;

beforeAll(async () => {
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  // The file only reads .env files with node:fs, which this test doesn't need.
  const url = `data:text/javascript,${encodeURIComponent(js.replace(/^import .*node:fs.*$/m, "const existsSync = () => false, readFileSync = () => '';"))}`;
  ({ maskAnswer, secret } = (await import(/* @vite-ignore */ url)) as never);
  secret("LONG", 'LIVE-a+b/pa"wörd\\1');
  secret("SHORT", "4321");
});

describe("an answer that is quoted in a report", () => {
  it.each([
    '{"accessToken":"FRESH","x":"keep"}',
    '{"body":"{\\"access_token\\":\\"FRESH\\",\\"id\\":\\"keep\\"}"}',
    '{"tokens":["FRESH1","FRESH2"],"x":"keep"}',
    '{"token":{"a":{"value":"FRESH"},"b":"FRESH"},"x":"keep"}',
    '{"field":"password","value":"FRESH","x":"keep"}',
    "<ns:token><v>FRESH</v></ns:token><b>keep</b>",
    "<token><![CDATA[FRESH]]></token>keep",
    '<input name="csrf_token" value="FRESH"> keep',
    '<input value="FRESH" type="hidden" name="csrf_token"> keep',
    "token=FRESH&x=keep",
    "Set-Cookie: sid=FRESH; Path=/keep",
    '[{"password":"$2b$10$FRESH"}] keep',
    '{"token":"$FRESH"} keep',
    "token=$FRESH-1; keep",
    "db at postgres://admin:FRESH@db.keep/x",
  ])("hides a new secret by its name: %s", (text) => {
    expect(maskAnswer(text)).not.toContain("FRESH");
    expect(maskAnswer(text)).toContain("keep");
  });

  it.each([
    '{"p":"LIVE-a+b\\/pa\\"w\\u00F6rd\\\\1"}',
    '{"p":"LIVE-a\\u002bb/pa\\u0022w\\u00f6rd\\u005c1"}',
    "x=LIVE-a%2Bb%2fpa%22w%C3%B6rd%5C1",
    '{"d":"{\\"p\\":\\"LIVE-a+b/pa\\\\\\"wörd\\\\\\\\1\\"}"}',
  ])("hides a known secret in every spelling: %s", (text) => {
    expect(maskAnswer(text)).not.toMatch(/LIVE|rd/);
  });

  it("leaves everything else readable", () => {
    const text =
      '{"code":"E12","authors":["Ann"],"compass":"N","authenticated":true,"token":null,"n":54321}';
    expect(maskAnswer(text)).toBe(text);
    expect(maskAnswer('{"n":4321}')).toBe('{"n":$SHORT}');
  });

  it("means the same names in every language", () => {
    const names = (text: string, after: string) => {
      const from = text.slice(text.indexOf(after));
      return [...from.slice(0, 600).matchAll(/"([^"\n]*[|(][^"\n]*)"/g)]
        .map((m) => m[1])
        .join("")
        .match(/^\(\?:token.*?pass\)\(\?!\[a-z\]\)\)/)?.[0];
    };
    const inTs = names(source, "const SECRET_NAME");
    expect(inTs).toContain("passphrase");
    expect(names(support("java/Env.java"), "String SECRET_NAME")).toBe(inTs);
    expect(names(support("py/env.py.txt"), "_SECRET_NAME = (")).toBe(inTs);
  });
});
