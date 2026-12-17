/** Secret masking gaps found in the second review of 3.1 (PR 11). */
import { describe, expect, it } from "vitest";
import { REDACTED_PLACEHOLDER as R, redactCurlString, redactText } from "@/lib/utils/redaction";

// Secret-shaped values built at run time, so none sits in the source.
const KEY = ["9f8a7b6c", "5d4e3f2a1b0c"].join("");
const SESSION = ["Zq7Lm2Px", "9Rt4Wv8Yb3Nc"].join("");

describe("a header whose quote never closes, followed by another header", () => {
  it.each([
    `curl https://api.example.com/v1/orders -H 'Content-Type: application/json -H 'X-Api-Key: ${KEY}' -d '{"a":1}'`,
    `curl https://api.example.com/v1/orders -H "Content-Type: application/json -H "X-Api-Key: ${KEY}" -d '{"a":1}'`,
    `curl https://api.example.com -H 'X-Api-Key: ${KEY} -H 'Accept: application/json'`,
  ])("does not show the secret: %s", (input) => {
    const out = redactCurlString(input);
    expect(out).not.toContain(KEY);
    expect(out).toContain(R);
  });

  it("keeps the command's other arguments as they were", () => {
    const out = redactCurlString(
      `curl https://x.com -H 'Content-Type: application/json -H 'X-Api-Key: ${KEY}' -d '{"a":1}'`
    );
    expect(out).toBe(
      `curl https://x.com -H 'Content-Type: application/json -H 'X-Api-Key: ${R}' -d '{"a":1}'`
    );
  });
});

describe("a header attached to -H", () => {
  it.each([
    [`curl -H'X-Api-Key: ${KEY}' https://x.com`, `curl -H'X-Api-Key: ${R}' https://x.com`],
    [`curl -HX-Api-Key:${KEY} https://x.com`, `curl -HX-Api-Key:${R} https://x.com`],
  ])("is masked: %s", (input, expected) => {
    expect(redactCurlString(input)).toBe(expected);
  });
});

describe("a raw Cookie line with one value already known", () => {
  it("masks every other cookie in the line too", () => {
    const out = redactText(`Cookie: sid=${KEY}; auth_session=${SESSION}`, { knownSecrets: [KEY] });
    expect(out).toBe(`Cookie: sid=${R}; auth_session=${R}`);
  });
});

describe("a long run of whitespace", () => {
  it("is masked quickly", () => {
    const text = `Authorization: Bearer ${KEY}${" ".repeat(200_000)}y\nCookie: a=${KEY}${" ".repeat(200_000)}`;
    const started = performance.now();
    const out = redactText(text);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(out).not.toContain(KEY);
  });
});
