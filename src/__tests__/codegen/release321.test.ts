/** The 3.2.1 repairs in the parser and the request model: --form-string, certificates and Postman checks. */
import { describe, expect, it } from "vitest";
import { buildRequestModel } from "@/lib/codegen/model";
import { parseCurl } from "@/lib/curl/parser";
import { redactParsedCurl } from "@/lib/utils/redaction";
import { countPostmanChecks } from "@/lib/parsers/postmanParser";
import type { PostmanCollection } from "@/types/import";

const model = (curl: string) => buildRequestModel(parseCurl(curl), { secrets: "env" });

describe("--form-string", () => {
  it("is a text field, whatever its value starts with", () => {
    const parsed = parseCurl(
      "curl https://a.io -F a=1 --form-string 'handle=@demo' --form-string 'html=<b>;type=x' -F 'doc=@a.pdf'"
    );
    expect(parsed.method).toBe("POST");
    expect(parsed.form_data).toEqual({ a: "1", handle: "@demo", html: "<b>;type=x" });
    expect(parsed.form_files).toEqual({ doc: "a.pdf" });
    expect(parsed.warnings).toBeUndefined();
    const { parts } = buildRequestModel(parsed, { secrets: "env" });
    expect(parts).toEqual([
      { kind: "text", name: "a", value: ["1"], mime: null },
      { kind: "text", name: "handle", value: ["@demo"], mime: null },
      { kind: "text", name: "html", value: ["<b>;type=x"], mime: null },
      { kind: "file", name: "doc", path: "a.pdf", mime: null },
    ]);
  });

  it("keeps the value's spaces, and gives way to a later -F of the same name", () => {
    expect(parseCurl("curl https://a.io --form-string 'a= x '").form_data).toEqual({ a: " x " });
    const later = parseCurl("curl https://a.io --form-string a=1 -F 'a=2;type=text/plain'");
    expect(later.form_data).toEqual({ a: "2" });
    expect(later).not.toHaveProperty("form_data_literal");
    const back = parseCurl("curl https://a.io -F 'a=2;type=text/plain' --form-string a=1");
    expect(back).not.toHaveProperty("form_data_types");
  });

  it("warns about an entry with no =", () => {
    expect(parseCurl("curl https://a.io --form-string x").warnings).toEqual([
      "Invalid form entry format: x",
    ]);
  });
});

describe("-F values", () => {
  const parse = (options: string) => parseCurl(`curl https://a.io ${options}`);

  it("are read as curl reads them: quoted, or up to the first semicolon", () => {
    const parsed = parse(`-F 'a="x;y"' -F 'b=red; green' -F 'c="@me"' -F 'd=@"q;r.png";type=image/png'`);
    expect(parsed.form_data).toEqual({ a: "x;y", b: "red", c: "@me" });
    expect(parsed.form_data_literal).toEqual(["c"]);
    expect(parsed.form_files).toEqual({ d: "q;r.png" });
    expect(parsed.warnings).toEqual([
      `The form field 'b' ends at its first ";", as in curl. Use --form-string to send the whole text.`,
    ]);
    expect(buildRequestModel(parsed, { secrets: "env" }).parts[3]).toMatchObject({ path: "q;r.png", mime: "image/png" });
  });

  it("keep the spaces of a quoted value, and no type of an earlier file", () => {
    expect(parse(`-F 'a=" both "' -F 'b=  cut  '`).form_data).toEqual({ a: " both ", b: "cut" });
    const later = parse("-F 'f=@a.png;type=image/png' -F 'f=@b.txt'");
    expect(later.form_files).toEqual({ f: "b.txt" });
    expect(later.form_file_types).toBeUndefined();
  });

  it("say what is lost when a name is repeated or a file is renamed", () => {
    const { warnings, form_files } = parse("-F f=@a.txt -F f=@b.txt -F f=@c.txt -F 'g=@d.txt;filename=e.txt'");
    expect(form_files).toEqual({ f: "c.txt", g: "d.txt" });
    expect(warnings).toEqual([
      "The form field 'f' is given more than once: only the last one is kept. Add the others to the test yourself.",
      ";filename= on the form field 'g' is not kept.",
    ]);
  });
});

describe("what the test leaves out or writes down", () => {
  it("is said where the code is generated: repeated form names and several files", () => {
    const text = "The form field 'f' is given more than once";
    expect(model("curl https://a.io -F f=@a.txt -F f=@b.txt").warnings.join()).toContain(text);
    const several = parseCurl("curl https://a.io -F f=@a.txt,b.txt");
    expect(several.form_files).toEqual({ f: "b.txt" });
    expect(several.warnings?.join()).toContain(text);
    expect(parseCurl(`curl https://a.io -F 'f=@"a,b.txt"'`).form_files).toEqual({ f: "a,b.txt" });
  });

  it.each([
    `-F 'data={"password":"pw"};type=application/json'`,
    "-d @a.txt -d 'password=pw'",
  ])("warns about a secret written in the body: %s", (options) => {
    expect(model(`curl https://a.io ${options}`).warnings.join()).toContain("The request body holds a secret");
  });

  it.each([
    "-H 'Content-Type: text/xml' -d '<a><password>pw</password></a>'",
    `-d 'payload={"password":"pw"}'`,
  ])("reads a secret in the body from the environment: %s", (options) => {
    const { warnings, secrets } = model(`curl https://a.io ${options}`);
    expect(warnings).toEqual([]);
    expect(secrets).toHaveLength(1);
  });

  it("never quotes a value that its own & cut in two", () => {
    const { warnings } = model(`curl https://a.io -d 'payload={"text":"a & b","password":"pw-123456"}'`);
    expect(warnings.join()).not.toContain("pw-123456");
  });

  it("does not warn about a body without one", () => {
    expect(model(`curl https://a.io -d 'payload={"page":1}&next=https://b.io/?p=2'`).warnings).toEqual([]);
  });
});

describe("a body that starts with a file", () => {
  it("is not taken for a JSON list", () => {
    const parsed = parseCurl("curl https://a.io -d @a.txt -d 'x=1'");
    expect(JSON.stringify(parsed.headers ?? {})).not.toContain("json");
    expect(parsed.data_type).toBe("form-urlencoded");
  });
});

describe("masked form values", () => {
  it("hide the secrets of a JSON part", () => {
    const parsed = parseCurl(`curl https://a.io -F 'data={"user":"bob","password":"pw-123456"}' -F note=hi`);
    const masked = redactParsedCurl(parsed).form_data as Record<string, string>;
    expect(masked.data).toContain("bob");
    expect(masked.data).not.toContain("pw-123456");
    expect(masked.note).toBe("hi");
  });

  it("hide secrets inside a url-encoded field, a URL in a field, and a URL in the query", () => {
    const secret = "pw-123456";
    const hidden = (curl: string) => {
      const text = JSON.stringify(redactParsedCurl(parseCurl(curl)));
      expect(text).not.toContain(secret);
      return text;
    };
    expect(hidden(`curl https://a.io -d 'payload={"user":"bob","password":"${secret}"}&page=1'`)).toContain("bob");
    expect(hidden(`curl https://a.io --data-urlencode 'payload={"password":"${secret}"}'`)).toContain("[REDACTED]");
    expect(hidden(`curl https://a.io -F 'cb=https://x.io/?token=${secret}'`)).toContain("https://x.io/");
    hidden(`curl 'https://a.io/?next=https%3A%2F%2Fx.io%2F%3Ftoken%3D${secret}'`);
    const plain = parseCurl("curl 'https://a.io/?next=https%3A%2F%2Fx.io%2F%3Fp%3D1' -d 'q=a%20b&u=https%3A%2F%2Fb.io'");
    expect(redactParsedCurl(plain)).toEqual(plain);
  });
});

describe("certificates no target uses", () => {
  it("names the options that were left out, and never the certificate's password", () => {
    const { warnings } = model("curl --cert client.pem:pw-123456 --key k.pem --cacert ca.pem https://a.io");
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("client certificate (--cert, --key) is not in the generated test");
    expect(warnings[1]).toContain("CA certificate (--cacert) is not in the generated test");
    expect(warnings.join()).not.toContain("pw-123456");
  });

  it("says nothing about the CA when -k skips the check, or without certificates", () => {
    expect(model("curl -k --cacert ca.pem https://a.io").warnings).toEqual([]);
    expect(model("curl https://a.io").warnings).toEqual([]);
  });
});

describe("countPostmanChecks", () => {
  const test = (...exec: string[]) => [{ listen: "test", script: { exec } }];

  it("counts the checks of the collection, its folders and its requests", () => {
    const collection: PostmanCollection = {
      event: test("pm.test('up', () => {});"),
      item: [
        {
          name: "folder",
          event: test("pm.test.skip('later', () => {});"),
          item: [
            {
              name: "r1",
              request: "https://a.io",
              event: [
                ...test(
                  "pm.test('200', function () { pm.response.to.have.status(200); });",
                  "  pm.test ('body', () => {});",
                  "// pm.test('off', () => {});",
                  "/* pm.test('off',",
                  " pm.test('off' */",
                  "tests['old style'] = responseCode.code === 200;",
                  "if (tests['old style'] === true) {}"
                ),
                { listen: "prerequest", script: { exec: ["pm.test('not a check', () => {});"] } },
              ],
            },
          ],
        },
        { name: "r2", request: "https://a.io", event: [{ listen: "test", script: { exec: "pm.test('x')" } }] },
      ],
    };
    expect(countPostmanChecks(collection)).toBe(6);
  });

  it("is 0 without scripts, or with ones that check nothing", () => {
    expect(countPostmanChecks({})).toBe(0);
    expect(countPostmanChecks({ item: [{ event: [{ listen: "test" }] }] })).toBe(0);
    expect(countPostmanChecks({ item: [{ event: test("pm.environment.set('a', 1);") }] })).toBe(0);
  });
});
