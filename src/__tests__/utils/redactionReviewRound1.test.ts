/** Secret masking gaps found in the first review of 3.1 (PR 11): unclosed quotes, bare headers, proxies, inline sign-ins. */
import { describe, expect, it } from "vitest";
import {
  REDACTED_PLACEHOLDER as R,
  isSecretField,
  redactCurlString,
  redactParsedCurl,
  redactText,
} from "@/lib/utils/redaction";
import type { ParsedCurl } from "@/types/curl";

// Secret-shaped values built at run time, so none sits in the source.
const KEY = ["9f8a7b6c", "5d4e3f2a1b0c"].join("");
const PASS = ["S3cret", "Pw"].join("");

describe("a cURL that failed to parse (Report this cURL)", () => {
  it.each([
    [`curl -H 'X-Api-Key: ${KEY} https://x.com`, `curl -H 'X-Api-Key: ${R} https://x.com`],
    [`curl -H "Authorization: Bearer ${KEY}`, `curl -H "Authorization: Bearer ${R}`],
    [`curl -u 'bob:${PASS} https://x.com`, `curl -u '${R}:${R} https://x.com`],
    [`curl -b 'session=${KEY} https://x.com`, `curl -b 'session=${R} https://x.com`],
    [`curl --oauth2-bearer "${KEY}`, `curl --oauth2-bearer "${R}`],
  ])("masks a secret whose quote never closes: %s", (input, expected) => {
    expect(redactCurlString(input)).toBe(expected);
  });

  it("keeps the next lines of a command whose quote never closes", () => {
    const out = redactCurlString(`curl -H 'X-Api-Key: ${KEY}\n  https://x.com/a`);
    expect(out).toBe(`curl -H 'X-Api-Key: ${R}\n  https://x.com/a`);
  });

  it.each([
    [`curl -H X-Api-Key:${KEY} https://x.com`, `curl -H X-Api-Key:${R} https://x.com`],
    [
      `curl --header X-Auth-Token:${KEY} https://x.com`,
      `curl --header X-Auth-Token:${R} https://x.com`,
    ],
    [`curl -H Authorization:\\ Bearer\\ ${KEY} x.com`, `curl -H Authorization:Bearer\\ ${R} x.com`],
  ])("masks an unquoted header: %s", (input, expected) => {
    expect(redactCurlString(input)).toBe(expected);
  });

  it("stops a bare Cookie value at the URL and the next flag", () => {
    expect(redactCurlString(`curl -H Cookie:sid=${KEY} https://x.com -H 'Accept: a'`)).toBe(
      `curl -H Cookie:sid=${R} https://x.com -H 'Accept: a'`
    );
  });

  it("leaves a quoted header that is closed as before", () => {
    expect(redactCurlString(`curl -H 'Accept: json' -H 'Authorization: Bearer ${KEY}' x.com`)).toBe(
      `curl -H 'Accept: json' -H 'Authorization: Bearer ${R}' x.com`
    );
  });
});

describe("proxy sign-in", () => {
  it("masks a proxy password with or without a scheme", () => {
    expect(redactCurlString(`curl -x bob:${PASS}@proxy.local:3128 https://a.com`)).toBe(
      `curl -x ${R}@proxy.local:3128 https://a.com`
    );
    expect(redactCurlString(`curl --proxy http://bob:${PASS}@proxy.local:3128 https://a.com`)).toBe(
      `curl --proxy http://${R}@proxy.local:3128 https://a.com`
    );
  });

  it("treats a schemeless proxy with a password as a secret field, and masks it when stored", () => {
    const proxy = `bob:${PASS}@proxy.local:3128`;
    expect(isSecretField("proxy_config.basic.proxy", proxy)).toBe(true);
    const parsed = { proxy_config: { basic: { proxy } } } as unknown as ParsedCurl;
    expect(JSON.stringify(redactParsedCurl(parsed))).not.toContain(PASS);
  });

  it("leaves a proxy without a sign-in alone", () => {
    expect(isSecretField("proxy_config.basic.proxy", "proxy.local:3128")).toBe(false);
  });
});

describe("inline sign-ins in generated code", () => {
  it("masks short Basic passwords joined in code, and keeps the scheme", () => {
    expect(
      redactText(`Authorization: "Basic " + Buffer.from("admin:" + "pw12").toString("base64"),`)
    ).toBe(`Authorization: "Basic " + Buffer.from("${R}:" + "${R}").toString("base64"),`);
    expect(
      redactText(
        `.header("Authorization", "Basic " + Base64.getEncoder().encodeToString(("admin:" + "pw12").getBytes(UTF_8)))`
      )
    ).toBe(
      `.header("Authorization", "Basic " + Base64.getEncoder().encodeToString(("${R}:" + "${R}").getBytes(UTF_8)))`
    );
  });

  it("masks pytest's auth tuple", () => {
    expect(redactText(`    auth=("admin", 'pw12'),`)).toBe(`    auth=("${R}", '${R}'),`);
  });

  it("masks a Playwright TS Cookie header written as an object key", () => {
    expect(redactText(`  Cookie: "sid=ab",`)).toBe(`  Cookie: "sid=${R}",`);
  });
});
