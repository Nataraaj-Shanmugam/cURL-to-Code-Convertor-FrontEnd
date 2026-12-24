/** The 3.2.1 repairs in the parser and the request model: --form-string, certificates and Postman checks. */
import { describe, expect, it } from "vitest";
import { buildRequestModel } from "@/lib/codegen/model";
import { parseCurl } from "@/lib/curl/parser";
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
