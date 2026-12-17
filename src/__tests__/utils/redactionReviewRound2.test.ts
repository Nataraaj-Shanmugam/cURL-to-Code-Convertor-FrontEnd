/** Secret masking gaps found in the second review of 3.1 (PR 11). */
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { parseBodyData } from "@/lib/hooks/useEditorState";
import { reconstructCurl } from "@/lib/utils/curlReconstructor";
import {
  REDACTED_PLACEHOLDER as R,
  collectSecretValues,
  redactCurlString,
  redactParsedCurl,
  redactParsedCurlWithSecrets,
  redactText,
} from "@/lib/utils/redaction";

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

describe("third review of 3.1 (PR 11)", () => {
  const PW = ["PROXY", "pw3333"].join("");

  it.each([
    `curl -x http://pu:${PW}@proxy:3128 https://api.example.com/x`,
    `curl -x pu:${PW}@proxy:3128 https://api.example.com/x`,
    `curl -x http://proxy:3128 -U pu:${PW} https://api.example.com/x`,
  ])("knows a proxy password on its own: %s", (curl) => {
    const secrets = collectSecretValues(parseCurl(curl));
    expect(secrets).toContain(PW);
    expect(
      redactText(`proxyAuthenticator("pu", "${PW}")`, { knownSecrets: secrets })
    ).not.toContain(PW);
  });

  it.each([
    [`curl https://a.com/login -d 'password=${KEY}`, `curl https://a.com/login -d 'password=${R}`],
    [`curl https://a.com/login -F 'password=${KEY}`, `curl https://a.com/login -F 'password=${R}`],
    [
      `curl https://a.com/login --data-urlencode "password=${KEY}`,
      `curl https://a.com/login --data-urlencode "password=${R}`,
    ],
  ])("masks a body field whose quote never closes: %s", (input, expected) => {
    expect(redactCurlString(input)).toBe(expected);
  });

  it("masks a JSON body whose quote never closes", () => {
    const out = redactCurlString(`curl https://a.com -d '{"user":"bob","password":"${KEY}"}`);
    expect(out).not.toContain(KEY);
  });

  it.each([
    `curl ^"https://a.com/x^" -b ^"session=${KEY}; theme=dark`,
    `curl ^"https://a.com/x^" -u ^"bob:${KEY}`,
  ])("masks an unclosed Windows cmd argument: %s", (input) => {
    expect(redactCurlString(input)).not.toContain(KEY);
  });

  it("leaves a closed Windows cmd -u argument in one piece", () => {
    const out = redactCurlString(`curl ^"https://a.com/x^" -u ^"bob:${KEY}^"`);
    expect(out).not.toContain(KEY);
    expect(out).toMatch(/-u \^"[^\s]*\^"$/);
  });

  it("masks the whole value of a closed header that holds a space and a dash", () => {
    const tail = ["xyz", "SECRETBBB"].join("");
    const out = redactCurlString(`curl -H 'X-Api-Key: ${KEY} -${tail}' https://x.com`);
    expect(out).toBe(`curl -H 'X-Api-Key: ${R}' https://x.com`);
  });
});

describe("fourth review of 3.1 (PR 11)", () => {
  const PW = ["Hq4Vz8", "Rm2Tk6"].join("");

  it.each([
    `curl -x http://proxy:8080 --proxy-user 'jane@corp.com:${PW}' https://api.example.com/x`,
    `curl -x http://proxy:8080 -U 'jane:${PW} phrase' https://api.example.com/x`,
    `curl -x 'http://jane%40corp.com:${PW}@proxy:8080' https://api.example.com/x`,
  ])("knows a proxy password after an email login or with a space: %s", (curl) => {
    const secrets = collectSecretValues(parseCurl(curl));
    expect(secrets.some((s) => s.startsWith(PW))).toBe(true);
  });

  it("adds no other half of a colon value as a secret", () => {
    const secrets = collectSecretValues(
      parseCurl(`curl -H 'Cookie: token=abc:return' -H 'X-Api-Key: myorg:production' https://x.com`)
    );
    expect(secrets).not.toContain("return");
    expect(secrets).not.toContain("production");
  });
});

describe("fifth review of 3.1 (PR 11)", () => {
  it("knows a percent-encoded --proxy-user password in its decoded form", () => {
    const pw = ["Summer", "%2024"].join("");
    const secrets = collectSecretValues(
      parseCurl(`curl -x http://proxy:3128 -U 'jane:${pw}' https://api.example.com/x`)
    );
    expect(secrets).toContain(["Summer", " 24"].join(""));
  });
});

describe("sixth review of 3.1 (PR 11)", () => {
  it.each([
    ['{"subject":"Forgot password","priority":"high"}', ["priority"]],
    ['{"grant_type":"password","username":"bob","scope":"read"}', ["username", "scope"]],
    ['{"grant_type":"client_credentials","client_id":"abc"}', ["client_id"]],
    ['{"type":"api_key","description":"main key"}', ["description"]],
  ])("never takes a JSON value for the next key's name: %s", (body, keys) => {
    const curl = `curl https://a.com/x -H 'Content-Type: application/json' -d '${body}'`;
    const secrets = collectSecretValues(parseCurl(curl));
    for (const key of keys) expect(secrets).not.toContain(key);
    expect(redactText(body)).toBe(body);
  });

  it("still masks a secret value that follows", () => {
    const body = `{"grant_type":"password","username":"bob","password":"${KEY}"}`;
    expect(redactText(body)).toBe(`{"grant_type":"password","username":"bob","password":"${R}"}`);
  });
});

describe("seventh review of 3.1 (PR 11)", () => {
  it.each([
    '.header("Cookie", "a=1; JSESSIONID=" + env("JSESSIONID") + "; theme=dark")',
    'headers={"Cookie": "_ga=GA1.2.3; session_id=" + os.environ["SESSION_ID"]}',
    "'Cookie': `a=1; token=${process.env.TOKEN}`, x: \"a; csrftoken=\" + y",
  ])("leaves a secret-named cookie inside a string alone: %s", (code) => {
    expect(redactText(code)).toBe(code);
  });

  it("still masks an assignment outside a string", () => {
    expect(redactText(`String token = "${KEY}";`)).toBe(`String token = "${R}";`);
  });
});

describe("eighth review of 3.1 (PR 11)", () => {
  const SLACK = ["XXXXXXXX", "XXXXXXXX", "XXXXXXXX"].join("");
  const DISCORD = ["AbCdEfGh", "IjKlMnOp", "QrStUvWx_yz-12"].join("");
  const TELEGRAM = ["AAH", "dq3kLmN", "oPqRsTuVwXyZ", "abcdefghijk"].join("");

  it.each([
    [
      `curl -X POST -H 'Content-type: application/json' --data '{"text":"Hello"}' https://hooks.slack.com/services/T00000000/B00000000/${SLACK}`,
      SLACK,
    ],
    [
      `curl -H 'Content-Type: application/json' -d '{"content":"hi"}' https://discord.com/api/webhooks/123456789012345678/${DISCORD}`,
      DISCORD,
    ],
    [
      `curl 'https://api.telegram.org/bot123456789:${TELEGRAM}/sendMessage?chat_id=1&text=hi'`,
      TELEGRAM,
    ],
  ])("keeps a webhook or bot token out of every redacted field: %s", (curl, token) => {
    const parsed = parseCurl(curl);
    const redacted = redactParsedCurl(parsed);
    expect(JSON.stringify(redacted)).not.toContain(token);
    expect(reconstructCurl(redacted)).not.toContain(token);
    const { redacted: again, secrets } = redactParsedCurlWithSecrets(parsed);
    expect(JSON.stringify(again)).not.toContain(token);
    expect(secrets.some((s) => s.includes(token))).toBe(true);
    expect(redactText(curl)).not.toContain(token);
  });

  it("leaves an ordinary endpoint alone", () => {
    const parsed = parseCurl("curl https://api.example.com/services/T1/B2/abc");
    expect(redactParsedCurl(parsed).endpoint).toBe("/services/T1/B2/abc");
  });

  it.each([
    `const q = 'he said "hi'; const token = "${KEY}";`,
    `I ran it with "verbose and password = "${KEY}"`,
  ])("still masks an assignment after a stray quote: %s", (text) => {
    expect(redactText(text)).not.toContain(KEY);
  });

  it("stays fast on one long line of pairs", () => {
    const line = Array.from({ length: 8000 }, (_, i) => `token${i}: "v${i}abcdefgh"`).join(", ");
    const start = performance.now();
    redactText(line);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("ninth review of 3.1 (PR 11)", () => {
  it.each([
    `curl -X POST https://auth.example.com/oauth/token -d 'client_secret=${KEY}&client_id=app&grant_type=client_credentials'`,
    `curl -X POST https://api.example.com/login -d 'password=${KEY}&username=bob'`,
    `curl https://api.example.com/x -d 'api_key=${KEY}'`,
    `curl https://api.example.com/graphql -H 'content-type: application/json' --data-raw '{"query":"mutation { login(password: \\"${KEY}\\") }"}'`,
  ])("no known secret survives anywhere in the redacted request: %s", (curl) => {
    const parsed = parseBodyData(parseCurl(curl));
    const text = JSON.stringify(redactParsedCurl(parsed));
    const secrets = collectSecretValues(parsed);
    expect(secrets.length).toBeGreaterThan(0);
    for (const secret of secrets) expect(text).not.toContain(secret);
    expect(text).not.toContain(KEY);
  });
});

describe("tenth review of 3.1 (PR 11)", () => {
  it("Request Preview's cURL keeps a password-only -u", () => {
    expect(reconstructCurl(parseCurl(`curl -u ':${KEY}' https://x.com/a`))).toContain(`:${KEY}`);
    expect(
      reconstructCurl(redactParsedCurl(parseCurl(`curl -u ':${KEY}' https://x.com/a`)))
    ).not.toContain(KEY);
  });
});
