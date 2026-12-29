/**
 * cURL commands the generated projects are run against (scripts/targets/run.mjs), and what the mock server
 * must receive for each. Every case uses its own path prefix (/c1/, /c2/, ...), so the server can tell
 * which test sent a request. Values here are test fixtures, not real secrets.
 */
export interface Expectation {
  method: string;
  path: string;
  /** Decoded query parameters, in order. */
  query?: Array<[string, string]>;
  /** Header values that must arrive (names in lower case). */
  headers?: Record<string, string>;
  /** Headers that must not arrive. */
  absentHeaders?: string[];
  /** The body, compared as JSON. */
  json?: unknown;
  /** The body, compared as text. */
  text?: string;
  /** The fields of a form body, decoded, in order. */
  form?: Array<[string, string]>;
  /** JSON compared digit for digit, ignoring spaces between tokens. */
  jsonText?: string;
  /** Multipart part names, file names and contents. */
  parts?: Array<{ name: string; filename?: string; content: string }>;
}

export interface TargetCase {
  id: string;
  title: string;
  curl: string;
  statusCode: number;
  expect: Expectation;
}

const BASE = "http://localhost:8787";
// Built here so no credential-shaped literal sits in the repository.
const TOKEN = ["fixture", "token", "123"].join("-");
/** A password with a quote and a backslash, as JSON writes it. */
const ODD = 'pw\\"1\\\\2';

export const CASES: TargetCase[] = [
  {
    id: "c1",
    title: "GET with query parameters and a header",
    curl: `curl '${BASE}/c1/users?page=2&q=hello%20world&tag=a&tag=b' -H 'Accept: application/json' -H 'X-Trace: t1'`,
    statusCode: 200,
    expect: {
      method: "GET",
      path: "/c1/users",
      query: [
        ["page", "2"],
        ["q", "hello world"],
        ["tag", "a"],
        ["tag", "b"],
      ],
      headers: { accept: "application/json", "x-trace": "t1" },
    },
  },
  {
    id: "c2",
    title: "POST JSON with a bearer token from the environment",
    curl: `curl -X POST '${BASE}/c2/orders' -H 'Content-Type: application/json' -H 'Authorization: Bearer ${TOKEN}' -d '{"item":"book","qty":2,"price":12.5,"tags":["new",null,true],"nested":{"a":[1,2]}}'`,
    statusCode: 200,
    expect: {
      method: "POST",
      path: "/c2/orders",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      json: { item: "book", qty: 2, price: 12.5, tags: ["new", null, true], nested: { a: [1, 2] } },
    },
  },
  {
    id: "c3",
    title: "Basic authentication and cookies",
    curl: `curl -u alice:wonderland '${BASE}/c3/me' -b 'theme=dark; lang=en'`,
    statusCode: 200,
    expect: {
      method: "GET",
      path: "/c3/me",
      headers: {
        authorization: `Basic ${Buffer.from("alice:wonderland").toString("base64")}`,
        cookie: "theme=dark; lang=en",
      },
    },
  },
  {
    id: "c4",
    title: "Form body",
    curl: `curl '${BASE}/c4/form' -H 'Content-Type: application/x-www-form-urlencoded' -d 'a=1&b=two+words'`,
    statusCode: 200,
    expect: {
      method: "POST",
      path: "/c4/form",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      text: "a=1&b=two+words",
    },
  },
  {
    id: "c5",
    title: "Multipart upload",
    curl: `curl '${BASE}/c5/upload' -F 'name=report' -F 'file=@fixture.txt'`,
    statusCode: 200,
    expect: {
      method: "POST",
      path: "/c5/upload",
      parts: [
        { name: "name", content: "report" },
        { name: "file", filename: "fixture.txt", content: "fixture file\n" },
      ],
    },
  },
  {
    id: "c6",
    title: "A redirect is not followed without -L",
    curl: `curl '${BASE}/c6/redirect'`,
    statusCode: 302,
    expect: { method: "GET", path: "/c6/redirect" },
  },
  {
    id: "c7",
    title: "A redirect is followed with -L",
    curl: `curl -L '${BASE}/c7/redirect'`,
    statusCode: 200,
    expect: { method: "GET", path: "/c7/target" },
  },
  {
    id: "c8",
    title: "PUT with an XML body",
    curl: `curl -X PUT '${BASE}/c8/xml' -H 'Content-Type: application/xml' -d '<order><id>7</id></order>'`,
    statusCode: 200,
    expect: {
      method: "PUT",
      path: "/c8/xml",
      headers: { "content-type": "application/xml" },
      text: "<order><id>7</id></order>",
    },
  },
  {
    id: "c9",
    title: "DELETE with a secret query parameter",
    curl: `curl -X DELETE '${BASE}/c9/items/7?api_key=${TOKEN}&force=true'`,
    statusCode: 200,
    expect: {
      method: "DELETE",
      path: "/c9/items/7",
      query: [
        ["api_key", TOKEN],
        ["force", "true"],
      ],
    },
  },
  {
    id: "c10",
    title: "A JSON body with no Content-Type header and a large number",
    curl: `curl '${BASE}/c10/numbers' -d '{"id":12345678901234567890,"ratio":0.1}'`,
    statusCode: 200,
    expect: {
      method: "POST",
      path: "/c10/numbers",
      headers: { "content-type": "application/json" },
      jsonText: '{"id":12345678901234567890,"ratio":0.1}',
    },
  },
  {
    id: "c11",
    title: "JSON lines, a type REST Assured has no encoder for",
    curl: `curl '${BASE}/c11/_bulk' -H 'Content-Type: application/x-ndjson' -d '{"index":{}}\n{"item":"book"}\n'`,
    statusCode: 200,
    expect: {
      method: "POST",
      path: "/c11/_bulk",
      headers: { "content-type": "application/x-ndjson" },
      text: '{"index":{}}\n{"item":"book"}\n',
    },
  },
  {
    id: "c12",
    title: "A type with a charset",
    curl: `curl '${BASE}/c12/graphql' -H 'Content-Type: application/graphql; charset=utf-8' -d '{ user { id } }'`,
    statusCode: 200,
    expect: { method: "POST", path: "/c12/graphql", text: "{ user { id } }" },
  },
  {
    id: "c13",
    title: "A key as the user name, with no password",
    curl: `curl '${BASE}/c13/charges' -u '${TOKEN}:'`,
    statusCode: 200,
    expect: {
      method: "GET",
      path: "/c13/charges",
      headers: { authorization: `Basic ${Buffer.from(`${TOKEN}:`).toString("base64")}` },
    },
  },
  {
    id: "c14",
    title: "CSV text",
    curl: `curl '${BASE}/c14/import' -H 'Content-Type: text/csv' -d 'a,b'`,
    statusCode: 200,
    expect: { method: "POST", path: "/c14/import", text: "a,b" },
  },
  {
    id: "c15",
    title: "Secrets inside a JSON body, one with quotes and one a number",
    curl: `curl '${BASE}/c15/login' -H 'Content-Type: application/json' -d '{"user":"alice","password":"${ODD}","mfa":{"otp":123456},"list":[{"api_key":"${TOKEN}"}]}'`,
    statusCode: 200,
    expect: {
      method: "POST",
      path: "/c15/login",
      jsonText: `{"user":"alice","password":"${ODD}","mfa":{"otp":123456},"list":[{"api_key":"${TOKEN}"}]}`,
    },
  },
  {
    id: "c16",
    title: "A secret inside a form body",
    curl: `curl '${BASE}/c16/token' -d 'grant_type=client_credentials&client_secret=a%26b%20c%3D&scope=read'`,
    statusCode: 200,
    expect: {
      method: "POST",
      path: "/c16/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      form: [
        ["grant_type", "client_credentials"],
        ["client_secret", "a&b c="],
        ["scope", "read"],
      ],
    },
  },
  {
    id: "c17",
    title: "Secrets inside an XML body",
    curl: `curl '${BASE}/c17/soap' -H 'Content-Type: text/xml' -d '<login pin="7&amp;9"><user>al</user><password>p&lt;w</password></login>'`,
    statusCode: 200,
    expect: {
      method: "POST",
      path: "/c17/soap",
      text: '<login pin="7&amp;9"><user>al</user><password>p&lt;w</password></login>',
    },
  },
];
