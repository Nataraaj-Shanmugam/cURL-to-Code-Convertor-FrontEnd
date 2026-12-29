import { describe, expect, it } from "vitest";
import { CurlParseError, detectContentType, extractPathParameters, parseCurl } from "@/lib/curl/parser";
import { powershellWebRequestArgs } from "@/lib/curl/powershell";
import { decodeAnsiC, decodeEscapes, tokenizeCurl } from "@/lib/curl/tokenizer";
import { parseQuery, quote, splitUrl, unquote, unquotePlus } from "@/lib/curl/url";

function parseError(command: string): CurlParseError {
  try {
    parseCurl(command);
  } catch (error) {
    if (error instanceof CurlParseError) return error;
    throw error;
  }
  throw new Error("expected a parse error");
}

describe("3.1.0 parser fixes", () => {
  it("moves a Cookie header into cookies so it is sent once (B5)", () => {
    const parsed = parseCurl("curl -H 'Cookie: a=1; b=2' https://example.com");
    expect(parsed.headers).toBeUndefined();
    expect(parsed.cookies).toEqual({ a: "1", b: "2" });
  });

  it("merges -b and a Cookie header", () => {
    const parsed = parseCurl("curl -b 'a=1' -H 'cookie: b=2' https://example.com");
    expect(parsed.cookies).toEqual({ a: "1", b: "2" });
    expect(parsed.headers).toBeUndefined();
  });

  it("keeps a Cookie header it cannot split", () => {
    const parsed = parseCurl("curl -H 'Cookie: opaque' https://example.com");
    expect(parsed.headers).toEqual({ Cookie: "opaque" });
  });

  it("joins repeated Cookie headers before splitting them", () => {
    const parsed = parseCurl("curl -H 'Cookie: a=1' -H 'Cookie: b=2' https://example.com");
    expect(parsed.cookies).toEqual({ a: "1", b: "2" });
    expect(parsed.warnings).toBeUndefined();
  });

  it("keeps blank query values (B6)", () => {
    const parsed = parseCurl("curl 'https://example.com/x?a=&b&c=1&&c=2'");
    expect(parsed.query_params).toEqual({ a: "", b: "", c: ["1", "2"] });
  });

  it("matches headers case-insensitively and combines list headers (B7)", () => {
    const parsed = parseCurl("curl -H 'Accept: text/html' -H 'accept: application/json' https://example.com");
    expect(parsed.headers).toEqual({ Accept: "text/html, application/json" });
    expect(parsed.warnings).toEqual(["Duplicate header 'Accept' found (appeared 2 times) - values combined"]);
  });

  it("uses the last value for other repeated headers (B7)", () => {
    const parsed = parseCurl("curl -H 'authorization: Bearer a' -H 'Authorization: Bearer b' https://example.com");
    expect(parsed.headers).toEqual({ authorization: "Bearer b" });
    expect(parsed.warnings).toEqual(["Duplicate header 'authorization' found (appeared 2 times) - last value used"]);
  });

  it("removes a header given with no value and sends `X;` as empty", () => {
    expect(parseCurl("curl -H 'Accept:' -H 'X-A: 1' https://example.com").headers).toEqual({ "X-A": "1" });
    expect(parseCurl("curl -H 'X-A: 1' -H 'x-a:' https://example.com").headers).toBeUndefined();
    expect(parseCurl("curl -H 'X-Empty;' https://example.com").headers).toEqual({ "X-Empty": "" });
    expect(parseCurl("curl -H ';' https://example.com").warnings).toEqual(["Invalid header format (missing colon): ;"]);
  });

  it("warns that a header file is not read", () => {
    expect(parseCurl("curl -H @headers.txt https://example.com").warnings).toEqual([
      "Headers in file headers.txt were not read - add them with -H",
    ]);
  });

  it("keeps the content type of a text form field (B8)", () => {
    const parsed = parseCurl("curl https://example.com -F 'meta={\"a\":1};type=application/json'");
    expect(parsed.form_data).toEqual({ meta: '{"a":1}' });
    expect(parsed.form_data_types).toEqual({ meta: "application/json" });
  });

  it("ignores empty or unknown form modifiers", () => {
    const parsed = parseCurl("curl https://example.com -F 'f=@a.txt;type=;filename=b.txt' -F 'g=v;encoder=x'");
    expect(parsed.form_files).toEqual({ f: "a.txt" });
    expect(parsed.form_file_types).toBeUndefined();
    expect(parsed.form_data).toEqual({ g: "v" });
    expect(parsed.form_data_types).toBeUndefined();
  });

  it("gives placeholders for `-F f=<file` and `-d @-` (B8)", () => {
    expect(parseCurl("curl https://example.com -F 'notes=<notes.txt'").form_data).toEqual({
      notes: "[File contents: notes.txt]",
    });
    const stdin = parseCurl("curl https://example.com -d @-");
    expect(stdin.data).toBe("(standard input)");
    expect(stdin.data_type).toBe("raw");
    expect(stdin.headers).toBeUndefined();
    expect(stdin.data_file).toBeUndefined();
  });

  it("defaults a URL with no scheme to http:// with a warning", () => {
    for (const [command, url] of [
      ["curl example.com/path", "http://example.com/path"],
      ["curl localhost:3000/api", "http://localhost:3000/api"],
      ["curl httpbin.org/get", "http://httpbin.org/get"],
      ["curl 10.0.0.1", "http://10.0.0.1"],
      ["curl --url api.example.com", "http://api.example.com"],
    ] as const) {
      const parsed = parseCurl(command);
      expect(parsed.url).toBe(url);
      expect(parsed.warnings?.[0]).toMatch(/^No scheme in URL .* - using http:\/\/ as curl does$/);
    }
  });

  it("still reports a missing URL when nothing looks like a host", () => {
    expect(parseError("curl -X POST justaword").code).toBe("MISSING_URL");
  });

  it("warns when a second URL is dropped", () => {
    const parsed = parseCurl("curl https://a.example.com --url https://b.example.com https://c.example.com");
    expect(parsed.url).toBe("https://a.example.com");
    expect(parsed.warnings).toEqual(["Only the first URL is used; ignored: https://b.example.com, https://c.example.com"]);
  });

  it("lists unsupported flags once, in the order given", () => {
    const parsed = parseCurl("curl --tcp-nodelay --path-as-is --tcp-nodelay -w x https://example.com");
    expect(parsed.warnings).toEqual(["Unsupported/unknown flags ignored: --tcp-nodelay, --path-as-is"]);
  });

  it("says nothing about options that only change what curl prints", () => {
    expect(
      parseCurl("curl -sS -w '%{http_code}' -D headers.txt -o out.json --no-buffer https://example.com").warnings
    ).toBeUndefined();
  });

  it("encodes a --data-urlencode value that starts with = without the =", () => {
    expect(parseCurl("curl https://example.com --data-urlencode '=a b'").data).toBe("a%20b");
  });

  it("reads -b with no = as a cookie file, as curl does", () => {
    expect(parseCurl("curl -b cookies.txt https://example.com").cookie_file).toBe("cookies.txt");
  });

  it("accepts an upper-case scheme", () => {
    expect(parseCurl("curl HTTPS://Example.COM/Path").base_url).toBe("https://Example.COM");
  });

  it("keeps keys such as __proto__ as plain data", () => {
    const parsed = parseCurl("curl 'https://example.com/x?__proto__=1&constructor=2' -H '__proto__: x' -b '__proto__=c'");
    expect(Object.keys(parsed.query_params!)).toEqual(["__proto__", "constructor"]);
    expect(Object.getPrototypeOf(parsed.query_params)).toBe(Object.prototype);
    expect(Object.keys(parsed.headers!)).toEqual(["__proto__"]);
    expect(Object.keys(parsed.cookies!)).toEqual(["__proto__"]);
  });
});

describe("parser errors", () => {
  it("reports each error with its code and details", () => {
    expect(parseError("  ")).toMatchObject({ code: "EMPTY_COMMAND", details: ["Please provide a valid cURL command"] });
    const tok = parseError("curl 'https://example.com");
    expect(tok.code).toBe("TOKENIZATION_ERROR");
    expect(tok.details[0]).toMatch(/^Error: /);
    expect(parseError("curl ws://example.com").details).toEqual([
      "Missing protocol scheme (http://, https://, ftp://, etc.)",
    ]);
    expect(parseError("curl http:///x").details).toEqual(["Invalid domain/host in URL"]);
    expect(parseError("curl -X GET").name).toBe("CurlParseError");
  });

  it("wraps an unexpected failure as PARSER_ERROR", () => {
    const original = String.prototype.toUpperCase;
    String.prototype.toUpperCase = () => {
      throw new Error("boom");
    };
    try {
      const error = parseError("curl -X post https://example.com");
      expect(error.code).toBe("PARSER_ERROR");
      expect(error.details[0]).toBe("boom");
    } finally {
      String.prototype.toUpperCase = original;
    }
  });

  it("wraps a non-Error throw", () => {
    const original = String.prototype.toUpperCase;
    String.prototype.toUpperCase = () => {
      throw "plain";
    };
    try {
      expect(parseError("curl -X post https://example.com").details[0]).toBe("plain");
    } finally {
      String.prototype.toUpperCase = original;
    }
  });
});

describe("parser details", () => {
  it("does not treat @host or :@host as credentials", () => {
    expect(parseCurl("curl https://@example.com/x").auth_config).toBeUndefined();
    const parsed = parseCurl("curl https://:@example.com/x");
    expect(parsed.auth_config).toBeUndefined();
    expect(parsed.warnings).toBeUndefined();
  });

  it("drops the body for HEAD but keeps data_raw", () => {
    const parsed = parseCurl("curl -I https://example.com -d 'a=1'");
    expect(parsed.data).toBeUndefined();
    expect(parsed.data_raw).toBe("a=1");
  });

  it("detects content types", () => {
    expect(detectContentType(" [1]", {})).toBe("application/json");
    expect(detectContentType("a=1&b=2", {})).toBe("application/x-www-form-urlencoded");
    expect(detectContentType("a=1", {})).toBeNull();
    expect(detectContentType("{}", { "content-type": "x" })).toBeNull();
  });

  it("extracts path parameters in all three styles", () => {
    expect(extractPathParameters("/a/{x}/b/:y/c/<z>/{x}")).toEqual({ template: "/a/{x}/b/{y}/c/{z}/{x}", params: ["x", "y", "z"] });
  });

  it("parses --json with an explicit content type", () => {
    const parsed = parseCurl("curl --json '{}' -H 'content-type: application/vnd.api+json' https://example.com");
    expect(parsed.headers).toEqual({ "content-type": "application/vnd.api+json", Accept: "application/json" });
  });
});

describe("url helpers", () => {
  it("splits URLs like urllib", () => {
    expect(splitUrl("https://u:p@h:1/a/{b}?q=1#f")).toEqual({
      scheme: "https",
      netloc: "u:p@h:1",
      path: "/a/{b}",
      query: "q=1",
      fragment: "f",
      userinfo: "u:p",
      host: "h:1",
    });
    expect(splitUrl("example.com")).toBeNull();
  });

  it("decodes and encodes like Python", () => {
    expect(unquote("a%20b%zz%E2%82%AC%FF")).toBe("a b%zz€\uFFFD");
    expect(unquote("plain")).toBe("plain");
    expect(unquotePlus("a+b%2B")).toBe("a b+");
    expect(quote("a b/c!'()*~")).toBe("a%20b/c%21%27%28%29%2A~");
    expect(quote("\uD800")).toBe("%EF%BF%BD");
    expect(parseQuery("a=1&a=2&a=3&b")).toEqual({ a: ["1", "2", "3"], b: "" });
  });
});

describe("tokenizer and PowerShell edges", () => {
  it("decodes escapes", () => {
    // POSIX double quotes: \n stays a backslash and an n; only \\ \" \$ \` and backslash-newline are decoded.
    expect(decodeEscapes("a\\nb\\\"", '"')).toBe('a\\nb"');
    expect(decodeEscapes("\\\\ \\$ \\` \\t x\\\ny", '"')).toBe("\\ $ ` \\t xy");
    expect(decodeAnsiC("\\x41\\101\\cA\\e")).toBe("AA\x01\x1b");
  });

  it("keeps \\n in a bash double-quoted JSON body, as curl sends it", () => {
    const tokens = tokenizeCurl('curl -d "{\\"text\\":\\"a\\nb\\"}" https://x.com');
    expect(tokens[1]).toBe('{"text":"a\\nb"}');
    expect(() => JSON.parse(tokens[1]!) as unknown).not.toThrow();
  });

  it("reads Chrome's cmd copy as the C runtime does: backslashes count only before a quote", () => {
    const cmd = 'curl ^"https://x.com^" --data-raw ^"^{^\\^"text^\\^":^\\^"a^\\nb^\\^"^}^"';
    const tokens = tokenizeCurl(cmd);
    expect(tokens).toContain('{"text":"a\\nb"}');
  });

  it("returns null for commands that are not PowerShell", () => {
    expect(powershellWebRequestArgs("curl https://example.com")).toBeNull();
    expect(powershellWebRequestArgs("curl https://example.com/irm-docs")).toBeNull();
  });

  it("translates Invoke-WebRequest parameters", () => {
    const ps = powershellWebRequestArgs(
      "$r = Invoke-WebRequest 'https://example.com/x' -Method PUT -UserAgent 'UA' -InFile 'body.json' -Proxy 'http://p:8080' -Headers @{'a'='1'; 'b'='2'} -Foo bar -PassThru",
    );
    expect(ps).toEqual({
      args: ["https://example.com/x", "-X", "PUT", "-H", "a: 1", "-H", "b: 2", "-A", "UA", "-d", "@body.json", "-x", "http://p:8080"],
      ignored: ["-foo", "-passthru"],
    });
  });

  it("reads a parenthesised value and an escaped string", () => {
    const ps = powershellWebRequestArgs("iwr -Uri ('https://example.com/x') -Body \"a`tb\"\"c\" -Verbose");
    expect(ps?.args).toEqual(["https://example.com/x", "--data-raw", 'a\tb"c']);
    expect(ps?.ignored).toEqual(["-verbose"]);
  });

  it("parses an Invoke-RestMethod command end to end", () => {
    const parsed = parseCurl("Invoke-RestMethod -Uri 'https://api.example.com/x' -TimeoutSec 10 -SkipCertificateCheck -MaximumRedirection 3");
    expect(parsed.network_config).toEqual({ max_time: 10 });
    expect(parsed.ssl_config).toEqual({ basic: { insecure: true, verify: false } });
    expect(parsed.warnings).toEqual(["Unsupported/unknown flags ignored: -maximumredirection"]);
  });

  it("rejects an unclosed PowerShell string", () => {
    expect(() => powershellWebRequestArgs("irm 'https://example.com")).toThrow("No closing quotation");
  });

  it("tokenizes a plain command", () => {
    expect(tokenizeCurl("curl -s https://example.com")).toEqual(["-s", "https://example.com"]);
  });
});

describe("second review of 3.1 (PR 11)", () => {
  it("reads a colon inside a path segment as part of the path", () => {
    expect(extractPathParameters("/v1/projects/p1:run")).toEqual({
      template: "/v1/projects/p1:run",
      params: [],
    });
    expect(extractPathParameters("/v1beta/models/gemini-1.5-flash:generateContent").params).toEqual(
      []
    );
    expect(extractPathParameters("/v2/people/urn:li:person:abc").params).toEqual([]);
    expect(extractPathParameters("/users/:userId/posts/:postId")).toEqual({
      template: "/users/{userId}/posts/{postId}",
      params: ["userId", "postId"],
    });
  });

  it("undoes Chrome's cmd escaping of backslashes in a body", () => {
    // Chrome doubles each backslash and escapes each quote: {"text":"line1\nline2","p":"C:\\Users"}
    const body = String.raw`{\"text\":\"line1\\nline2\",\"e\":\"\\u00e9\",\"p\":\"C:\\\\Users\"}`;
    const tokens = tokenizeCurl(`curl ^"https://x.com^" --data-raw ^"${body}^"`);
    expect(tokens[2]).toBe(String.raw`{"text":"line1\nline2","e":"\u00e9","p":"C:\\Users"}`);
  });

  it("reads a backtick in a cmd body as an ordinary character", () => {
    const tokens = tokenizeCurl(
      String.raw`curl ^"https://x.com^" --data-raw ^"{\"md\":\"` + "`code`" + String.raw`\"}^"`
    );
    expect(tokens[2]).toBe('{"md":"`code`"}');
  });
});
