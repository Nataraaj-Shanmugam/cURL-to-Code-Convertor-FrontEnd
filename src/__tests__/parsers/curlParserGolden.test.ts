import { describe, expect, it } from "vitest";
import golden from "../fixtures/parser-golden.json";
import { CurlParseError, parseCurl } from "@/lib/curl/parser";
import { tokenizeCurl } from "@/lib/curl/tokenizer";

interface GoldenCase {
  id: string;
  curl: string;
  tokens?: string[];
  tokens_error?: string;
  parsed?: Record<string, unknown>;
  error?: { code: string; message: string };
}

/**
 * Cases where 3.1.0 changes the 3.0 output on purpose. Each one is checked by name in
 * curlParserFixes.test.ts; the rest must match the 3.0 back end exactly.
 */
export const INTENDED_CHANGES = new Set<string>([
  "upper-scheme",
  "http-prefix-no-scheme",
  "bare-host",
  "bare-localhost",
  "two-urls",
  "dup-cookie-header",
  "blank-query",
  "dup-accept-mixed-case",
  "dup-auth-header",
  "form-text-type",
  "form-text-from-file",
  "data-stdin",
  "header-remove",
  "header-empty",
  "header-file",
  "data-urlencode-leading-eq",
  "cookie-no-equals",
  // 3.2.1 notes which files are sent byte for byte, and says that ;filename= is not kept.
  "data-binary-file",
  "data-file-and-text",
  "json-flag-file",
  "form-file-filename",
  // Options that only change what curl prints no longer give a warning.
  "bundle-ssl",
  "unsupported-with-value",
  "unsupported-many",
  // Vite's JSON import drops a "__proto__" key from the fixture, so this one is checked by hand.
  "proto-key",
]);

const UNSUPPORTED = "Unsupported/unknown flags ignored: ";

/** The 3.0 back end listed unsupported flags from a Python set, so their order was random. */
function normalize(parsed: Record<string, unknown>): Record<string, unknown> {
  const warnings = parsed.warnings as string[] | undefined;
  if (!warnings) return parsed;
  return {
    ...parsed,
    warnings: warnings.map((w) =>
      w.startsWith(UNSUPPORTED) ? UNSUPPORTED + w.slice(UNSUPPORTED.length).split(", ").sort().join(", ") : w,
    ),
  };
}

const cases = golden as GoldenCase[];

describe("tokenizer matches the 3.0 back end", () => {
  it.each(cases.filter((c) => c.tokens).map((c) => [c.id, c] as const))("%s", (_id, c) => {
    expect(tokenizeCurl(c.curl.trim())).toEqual(c.tokens);
  });
  it.each(cases.filter((c) => c.tokens_error).map((c) => [c.id, c] as const))("%s fails", (_id, c) => {
    expect(() => tokenizeCurl(c.curl.trim())).toThrow(c.tokens_error);
  });
});

describe("parser matches the 3.0 back end", () => {
  const same = cases.filter((c) => !INTENDED_CHANGES.has(c.id));
  it.each(same.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    if (c.error) {
      let thrown: unknown;
      try {
        parseCurl(c.curl);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(CurlParseError);
      // 3.2.1 says which quote is missing where the back end said "Failed to tokenize cURL command".
      const message =
        c.error.code === "TOKENIZATION_ERROR"
          ? expect.stringMatching(/quote .*is opened but never closed/)
          : c.error.message;
      expect({ code: (thrown as CurlParseError).code, message: (thrown as CurlParseError).message }).toEqual({
        code: c.error.code,
        message,
      });
      return;
    }
    expect(normalize(parseCurl(c.curl) as unknown as Record<string, unknown>)).toEqual(normalize(c.parsed!));
  });
});
