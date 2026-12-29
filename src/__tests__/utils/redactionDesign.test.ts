import { describe, expect, it } from "vitest";
import {
  containsRedaction,
  redactCurlString,
  redactParsedCurl,
  redactText,
  REDACTED_PLACEHOLDER as R,
} from "@/lib/utils/redaction";
import { parseCurl } from "@/lib/curl/parser";
import type { ParsedCurl } from "@/types/curl";
import type { TestDesign } from "@/types/design";

const design = (test_design: unknown) =>
  redactParsedCurl({ ...parseCurl("curl https://a.io"), test_design: test_design as TestDesign })
    .test_design as unknown as Record<string, unknown>;

describe("a real secret typed into a test's design", () => {
  it.each<[string, unknown, boolean]>([
    ["a body field", { place: "/user/password", json: '"live-pw-1"' }, true],
    ["a header", { place: "header Authorization", json: '"Bearer live-pw-1"' }, true],
    ["a cookie", { place: "cookie sid", json: '"live-pw-1"' }, true],
    ["a list", { place: "/tokens", json: '{"token":"live-pw-1"}' }, true],
    ["an expected value", { kind: "equals", path: "/token", value: '"live-pw-1"' }, true],
    ["one of several", { kind: "oneOf", path: "/token", values: ['"live-pw-1"', '"wrong"'] }, true],
    ["a sample ID", { pathValues: { token: "live-pw-1" } }, true],
    ["a plain field", { place: "/country", json: '"IN"' }, false],
    [
      "a made-up wrong token",
      { place: "header Authorization", json: '"not-a-valid-token"' },
      false,
    ],
    ["a number", { place: "/amount", json: "10.50" }, false],
    ["text that isn't JSON", { place: "/password", json: '"open' }, false],
  ])("%s", (_name, value, hidden) => {
    const out = design({ here: [value, null] });
    expect(JSON.stringify(out)).not.toContain("live-pw-1");
    expect(containsRedaction(out)).toBe(hidden);
    if (!hidden) expect(out).toEqual({ here: [value, null] });
  });
});

describe("secrets in what other tools and flags write", () => {
  it("addresses of chat hooks hold their secret in the path", () => {
    const slack = "https://hooks.slack.com/services/T000/B000/XXXXYYYYZZZZ1111";
    const discord = "https://discord.com/api/webhooks/123456789012345678/abcDEF_ghi-JKLmnop";
    expect(redactText(`see ${slack}`)).toContain("https://hooks.slack.com/");
    expect(redactText(`see ${slack}`)).not.toContain("XXXXYYYY");
    expect(redactText(`see ${discord}`)).not.toContain("abcDEF_ghi");
  });

  it.each([
    ["-E a.pem:live-pw-1", "a.pem"],
    ["--cert C:\\\\certs\\\\a.pem:live-pw-1", "certs"],
    ["-E pkcs11:object=one", "pkcs11:object=one"],
    ["--variable token=live-pw-1", "token="],
    ["--variable %HOME", "%HOME"],
    ["--proxy-user bob:live-pw-1", R],
    ["--oauth2-bearer live-pw-1", R],
    ["-b 'sid=live-pw-1'", "sid="],
    ["-H 'X-Api-Key: live-pw-1'", "X-Api-Key"],
    ["--url-query 'token=live-pw-1'", "token="],
    ["-x http://bob:live-pw-1@proxy.io:80", "proxy.io"],
  ])("in the command and in its list of options: %s", (flags, kept) => {
    const command = `curl https://a.io ${flags}`;
    const text = redactCurlString(command);
    expect(text).not.toContain("live-pw-1");
    expect(text).toContain(kept);
    const [flag, ...rest] = flags.split(" ");
    const list = redactParsedCurl({
      ...parseCurl("curl https://a.io"),
      all_options: [flag, rest.join(" ").replace(/^'|'$/g, "")],
    } as unknown as ParsedCurl) as unknown as { all_options: string[] };
    expect(JSON.stringify(list.all_options)).not.toContain("live-pw-1");
  });
});
