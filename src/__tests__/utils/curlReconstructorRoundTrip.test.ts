/**
 * Copy cURL must not drop what the command said: parsing the rebuilt command gives the same request, for every
 * command of the parser's corpus and for the options 3.2.0 left out (files, proxy, agent, referer, time limits).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { reconstructCurl } from "@/lib/utils/curlReconstructor";
import type { ParsedCurl } from "@/types/curl";

const corpus = JSON.parse(
  readFileSync(resolve(__dirname, "../fixtures/parser-golden.json"), "utf-8")
) as Array<{ id: string; curl: string }>;

/** What a rebuilt command may say differently without changing the request. */
function request(parsed: ParsedCurl): unknown {
  const copy = structuredClone(parsed) as unknown as Record<string, Record<string, unknown>>;
  for (const key of ["warnings", "url", "data_raw", "output_config", "protocol_config"])
    delete copy[key];
  // The bearer token becomes the header curl makes of it; Basic is the default sign-in.
  const auth = copy.auth_config;
  if (auth?.bearer_token) {
    copy.headers = { ...copy.headers, Authorization: `Bearer ${String(auth.bearer_token)}` };
    delete copy.auth_config;
  } else if (auth?.type === "basic") delete auth.type;
  // -c saves cookies after the answer, which is not part of the request.
  delete copy.transfer_config?.cookie_jar;
  for (const key of ["transfer_config", "network_config"])
    if (copy[key] && !Object.keys(copy[key]).length) delete copy[key];
  if ((copy.data as unknown) === "") delete copy.data;
  // --form-string is only a way to write a value, unless the value starts like a file name.
  const literal = (parsed.form_data_literal ?? []).filter((n) => /^[@<]/.test(String(parsed.form_data?.[n])));
  delete copy.form_data_literal;
  if (literal.length) copy.form_data_literal = { ...literal };
  return copy;
}

const parses = (command: string): boolean => {
  try {
    parseCurl(command);
    return true;
  } catch {
    return false;
  }
};

describe("the rebuilt cURL is the same request", () => {
  // file:///etc/hosts has no host, which the address builder does not keep; it is not an API request.
  const commands = corpus.filter((c) => c.id !== "file-url" && parses(c.curl));

  it.each(commands.map((c) => [c.id, c.curl]))("%s", (_id, command) => {
    const parsed = parseCurl(command);
    expect(request(parseCurl(reconstructCurl(parsed)))).toEqual(request(parsed));
  });

  it.each([
    "curl https://a.io/up -F 'file=@doc.pdf;type=application/pdf' -F 'raw=@b.bin' -F 'note=hi;type=text/plain'",
    "curl https://a.io/up --form-string 'handle=@demo' --form-string 'tag=<b>;type=x' --form-string 'pad= x '",
    "curl https://a.io/up -F 'about=<about.txt'",
    "curl https://a.io -d @a.json -d 'x=1' -d @b.txt",
    "curl https://a.io --data-raw '@handle'",
    "curl -x http://u:pw@px:8080 -U other:pw2 --noproxy localhost -A 'My/1.0' -e https://ref.io --connect-timeout 1.5 -m 30 https://a.io",
    "curl --cert client.pem:pw --key client.key --cacert ca.pem https://a.io",
    "curl -b cookies.txt --retry 3 https://a.io",
    `curl https://a.io -F 'a="red; green"' -F 'b="say \\"hi\\" \\\\ bye";type=text/plain' -F 'c="@me"' -F 'd=@"x;y,z.png";type=image/png'`,
    "curl https://a.io --data-binary @photo.png -H 'Content-Type: image/png'",
    "curl https://a.io -d @a.txt --data-binary @b.bin",
    "curl https://a.io --json @order.json",
  ])("%s", (command) => {
    const parsed = parseCurl(command);
    expect(request(parseCurl(reconstructCurl(parsed)))).toEqual(request(parsed));
  });

  it.each([
    ["red; green; blue", undefined, "--form-string 'v=red; green; blue'"],
    ['"hi" there', undefined, `--form-string 'v="hi" there'`],
    ["<b>hi</b>", "text/html", `-F 'v="<b>hi</b>";type=text/html'`],
    ['a "b"; \\', "text/plain", `-F 'v="a \\"b\\"; \\\\";type=text/plain'`],
    ["(555) 123-4567", undefined, "--form-string 'v=(555) 123-4567'"],
    ["plain", "text/plain", "-F 'v=plain;type=text/plain'"],
  ])("writes the form value %s so that curl sends all of it", (value, type, option) => {
    const parsed = {
      method: "POST",
      url: "https://a.io",
      base_url: "https://a.io",
      endpoint: "/",
      form_data: { v: value },
      ...(type ? { form_data_types: { v: type } } : {}),
    } as unknown as ParsedCurl;
    const curl = reconstructCurl(parsed);
    expect(curl).toContain(option);
    expect(parseCurl(curl).form_data).toEqual({ v: value });
  });

  it("sends a file byte for byte when the command did", () => {
    const copy = (curl: string) => reconstructCurl(parseCurl(curl));
    expect(copy("curl https://a.io --data-binary @a.png")).toContain("--data-binary '@a.png'");
    expect(copy("curl https://a.io --json @a.json")).toContain("--data-binary '@a.json'");
    expect(copy("curl https://a.io -d @a.txt")).toContain("-d '@a.txt'");
  });

  it("keeps the colon of a key given as the user name", () => {
    const copy = (user: string) => reconstructCurl(parseCurl(`curl -u ${user} https://a.io`));
    expect(copy("made-up-key:")).toContain("-u 'made-up-key:'");
    expect(copy("bob")).toContain("-u 'bob'");
  });

  it("quotes a method the shell would read as something else", () => {
    expect(reconstructCurl(parseCurl("curl https://a.io -X 'GET>FILE;'"))).toContain("-X 'GET>FILE;'");
    expect(reconstructCurl(parseCurl("curl https://a.io -X PATCH"))).toContain("-X PATCH");
  });
});
