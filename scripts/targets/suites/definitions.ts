/** Suites that the harness generates in every language, runs, and compares request by request. */
import { readFileSync } from "node:fs";
import { parseCurl } from "@/lib/curl/parser";
import type { Check, SuiteDesign, TestDesign } from "@/types/design";
import type { SuiteItem } from "@/lib/codegen/suite";
import type { TargetId } from "@/lib/codegen/targets/info";
import { emptySuite } from "@/lib/design/defaults";
import { suiteItems } from "@/lib/design/generateSettings";
import { readSuiteFile } from "@/lib/design/suiteFile";

export const HOST = "http://localhost:8787";

export interface SuiteDefinition {
  name: string;
  items: SuiteItem[];
  suite: SuiteDesign;
  /** "My framework": the user's own files, which the tests are generated for. */
  own?: Record<string, string>;
}

let count = 0;
const item = (
  methodName: string,
  name: string,
  curl: string,
  statusCode: number,
  design: TestDesign = {}
): SuiteItem => {
  const parsed = parseCurl(curl);
  parsed.test_design = design;
  if (design.pathValues) {
    parsed.path_parameters = Object.keys(design.pathValues);
    let path = parsed.endpoint;
    for (const [param, value] of Object.entries(design.pathValues))
      path = path.replace(value, `{${param}}`);
    parsed.path_template = path;
  }
  return { id: `r${++count}`, name, methodName, parsed, statusCode: String(statusCode) };
};

const check = (c: Record<string, unknown>): Check => ({ id: `c${++count}`, ...c }) as Check;
const json = (value: unknown) => ({ json: JSON.stringify(value) });

const ACCOUNT = `{
  "customerId": 90071992547409931234,
  "country": "IN",
  "accountType": "SAVINGS",
  "currency": "INR",
  "limits": {"daily": 10.00, "monthly": 200000},
  "contact": {"email": "asha@example.com", "phone": "+91 98450 00000"},
  "tags": ["new", "web", "x"],
  "note": "She said \\"hi\\" \\\\ बेंगलुरु",
  "password": "S3cret-pass!"
}`.replace(/'/g, "'\\''");

/** Rows of every kind on one request, and every check. */
export const accounts = (): SuiteDefinition => ({
  name: "Accounts API",
  suite: {
    ...emptySuite("Accounts API"),
    environments: [
      { name: "default", values: {} },
      { name: "qa", values: { BASE_URL: "https://qa.example.com" } },
    ],
  },
  items: [
    item(
      "createAccount",
      "Create account",
      `curl -X POST '${HOST}/v1/accounts' -H 'Authorization: Bearer MADEUP-token-7c1f' -H 'X-Channel: web' -H 'X-Request-Id: 1' -H 'Content-Type: application/json' --data-raw '${ACCOUNT}'`,
      201,
      {
        tags: ["smoke"],
        sources: {
          "/contact/email": { kind: "unique", make: "email" },
          "header X-Request-Id": { kind: "unique", make: "uuid" },
          "/limits/monthly": { kind: "setting", name: "MONTHLY_LIMIT" },
        },
        cases: {
          fields: [
            {
              place: "/country",
              required: "user",
              good: [{ value: json("US") }, { value: json("GB") }],
              bad: [{ value: json("ZZ") }],
            },
            {
              place: "/accountType",
              required: "spec",
              good: [{ value: json("CURRENT") }],
              bad: [],
            },
            {
              place: "/limits/daily",
              good: [{ value: { json: "20.10" } }],
              bad: [{ value: { json: "-0.01" }, label: "below the lowest" }],
            },
            {
              place: "/contact",
              good: [],
              bad: [{ value: json(null) }, { value: { absent: true } }],
            },
            {
              place: "/note",
              good: [],
              bad: [{ value: { repeat: "a", count: 300 }, label: "too long" }],
            },
            {
              place: "/customerId",
              good: [],
              bad: [
                { value: { json: "90071992547409939999" }, label: "of nobody", expected: [404] },
                { value: json("12") },
              ],
            },
          ],
          combine: "pairs",
          rules: [],
          deleted: [],
          pinned: [
            {
              id: "p1",
              group: "bad",
              name: "contact null, email changed",
              set: [
                { place: "/contact", value: json(null) },
                { place: "/contact/email", value: json("x@example.com") },
              ],
            },
            {
              id: "p2",
              group: "bad",
              name: "first tag gone, second changed",
              set: [
                { place: "/tags/0", value: { absent: true } },
                { place: "/tags/1", value: json("bad") },
              ],
              contains: "tags",
            },
            {
              id: "p3",
              group: "good",
              name: "with a middle name",
              set: [
                { place: "/middleName", value: json("K") },
                { place: "/tags", value: json([]) },
              ],
            },
          ],
          access: {
            none: { expected: [401] },
            wrong: { expected: [401] },
            other: { expected: [403], env: "OTHER_USER_TOKEN" },
          },
        },
        checks: [
          check({ kind: "there", path: "/accountNumber" }),
          check({ kind: "type", path: "/accountNumber", type: "text" }),
          check({ kind: "type", path: "/openedOn", type: "text", optional: true }),
          check({ kind: "type", path: "/nickname", type: "text", optional: true }),
          check({ kind: "sent", path: "/country", place: "/country" }),
          check({ kind: "sent", path: "/customerId", place: "/customerId" }),
          check({ kind: "sent", path: "/limits/daily", place: "/limits/daily" }),
          check({ kind: "sent", path: "/requestId", place: "header X-Request-Id" }),
          check({ kind: "equals", path: "/status", value: '"OPEN"' }),
          check({ kind: "equals", path: "/active", value: "true" }),
          check({ kind: "equals", path: "/balance", value: "10.50" }),
          check({ kind: "oneOf", path: "/tier", values: ['"GOLD"', '"BASIC"', "null"] }),
          check({ kind: "format", path: "/id", format: "uuid" }),
          check({ kind: "format", path: "/openedOn", format: "date" }),
          check({ kind: "above", path: "/balance", value: "0" }),
          check({ kind: "below", path: "/balance", value: "10.51" }),
          check({ kind: "length", path: "/owners", value: 2 }),
          check({ kind: "every", path: "/owners", item: "/name", type: "text" }),
          check({ kind: "every", path: "/labels", item: "", type: "text" }),
          check({ kind: "absent", path: "/password" }),
          check({ kind: "contains", text: "accountNumber" }),
          check({ kind: "header", name: "Content-Type", value: "application/json" }),
          check({ kind: "header", name: "X-Trace", value: "abc" }),
          check({ kind: "noErrors" }),
          check({ kind: "time", ms: 20000 }),
          check({ kind: "type", path: "/odd-key/a~1b", type: "number" }),
        ],
      }
    ),
    item(
      "searchAccounts",
      "Search accounts",
      `curl '${HOST}/v1/accounts/77/search?tag=a&tag=b%20c&limit=5&api_key=MADEUP-key-55aa' -H 'X-Channel: web' -H 'Accept: application/json' -b 'sid=MADEUP-sid-91; theme=dark'`,
      200,
      {
        pathValues: { customerId: "77" },
        cases: {
          fields: [
            { place: "query tag#2", good: [{ value: json("d&e") }], bad: [] },
            {
              place: "query limit",
              required: "user",
              good: [{ value: json("50") }],
              bad: [{ value: json("0") }],
            },
            {
              place: "header Accept",
              good: [],
              bad: [{ value: json("text/csv"), expected: [406] }],
            },
            { place: "cookie theme", good: [], bad: [{ value: json("neon") }] },
          ],
          combine: "all",
          rules: [],
          deleted: [],
          pinned: [],
          access: { none: { expected: [401] }, wrong: { expected: [401] } },
          unknownIds: [{ place: "path customerId", value: "99/9", expected: [404] }],
        },
        checks: [
          check({ kind: "sent", path: "/limit", place: "query limit" }),
          check({ kind: "type", path: "", type: "object" }),
        ],
      }
    ),
    item(
      "sendOrderXml",
      "Send order as XML",
      `curl -X POST '${HOST}/v1/xml' -H 'Content-Type: application/xml' -H 'X-Channel: web' -d '<?xml version="1.0"?><order id="8"><sku>A&amp;B</sku><qty>2</qty><secretKey>MADEUP-xml-31</secretKey></order>'`,
      200,
      {
        cases: {
          fields: [
            { place: "xml /order/sku", required: "user", good: [{ value: json("C<D") }], bad: [] },
            { place: "xml /order/@id", required: "user", good: [], bad: [{ value: json('x"y') }] },
          ],
          combine: "each",
          rules: [],
          deleted: [],
          pinned: [],
        },
        checks: [
          check({ kind: "xmlThere", path: "/receipt/line/@no" }),
          check({ kind: "xmlEquals", path: "/receipt/state", value: "ok" }),
          check({ kind: "header", name: "Content-Type", value: "application/xml" }),
        ],
      }
    ),
    item(
      "getToken",
      "Get token",
      `curl -X POST '${HOST}/v1/token' -H 'X-Channel: web' -d 'grant_type=password&scope=a%2Bb&scope=c&password=MADEUP-pw%26-1'`,
      200,
      {
        cases: {
          fields: [
            {
              place: "form scope#2",
              good: [{ value: json("d e&f") }],
              bad: [{ value: { absent: true } }],
            },
            { place: "form grant_type", required: "user", good: [], bad: [] },
          ],
          combine: "each",
          rules: [],
          deleted: [],
          pinned: [],
        },
      }
    ),
    item(
      "uploadFile",
      "Upload file",
      `curl -X POST '${HOST}/v1/files' -H 'X-Channel: web' -F 'file=@fixture.txt;type=text/plain' -F 'title=First'`,
      200,
      {
        cases: {
          fields: [
            {
              place: "part file",
              required: "user",
              good: [],
              bad: [{ value: { file: "other.txt" }, label: "of another kind" }],
            },
            { place: "part title", good: [{ value: json("Zweite €") }], bad: [] },
          ],
          combine: "each",
          rules: [],
          deleted: [],
          pinned: [],
        },
      }
    ),
    item("ping", "Ping", `curl -I '${HOST}/v1/ping' -H 'X-Channel: web'`, 204, {
      status: [200, 204],
      checks: [check({ kind: "empty" })],
    }),
  ],
});

/** Sign in, create, wait, read, refund and clean up, with values passed on; the create step has data cases. */
export const orders = (): SuiteDefinition => {
  const login = item(
    "signIn",
    "Sign in",
    `curl -X POST '${HOST}/v1/login' -H 'Content-Type: application/json' -d '{"user":"asha","password":"MADEUP-login-77"}'`,
    200,
    { checks: [check({ kind: "type", path: "/access_token", type: "text" })] }
  );
  const create = item(
    "createOrder",
    "Create order",
    `curl -X POST '${HOST}/v1/orders' -H 'Authorization: Bearer MADEUP-old-token-1' -H 'Content-Type: application/json' -d '{"sku":"A-1","qty":2,"price":19.90}'`,
    201,
    {
      cases: {
        fields: [
          {
            place: "/qty",
            required: "user",
            good: [{ value: { json: "3" } }],
            bad: [{ value: { json: "0" } }],
          },
        ],
        combine: "each",
        rules: [],
        deleted: [],
        pinned: [],
      },
      checks: [
        check({ kind: "sent", path: "/qty", place: "/qty" }),
        check({ kind: "sent", path: "/price", place: "/price" }),
      ],
    }
  );
  const wait = item(
    "waitUntilReady",
    "Wait until it is ready",
    `curl '${HOST}/v1/orders/8812' -H 'Authorization: Bearer MADEUP-old-token-1'`,
    200,
    { pathValues: { orderId: "8812" } }
  );
  const refund = item(
    "refundOrder",
    "Refund order",
    `curl -X POST '${HOST}/v1/refunds' -H 'Authorization: Bearer MADEUP-old-token-1' -H 'X-Order-Ref: AB' -H 'Content-Type: application/json' -d '{"orderId":8812,"note":"for order 8812","text":"8812"}'`,
    200,
    {
      checks: [check({ kind: "sent", path: "/orderId", place: "/orderId" })],
    }
  );
  const remove = item(
    "deleteOrder",
    "Delete order",
    `curl -X DELETE '${HOST}/v1/orders/8812' -H 'Authorization: Bearer MADEUP-old-token-1'`,
    204,
    { pathValues: { orderId: "8812" }, checks: [check({ kind: "empty" })] }
  );
  const suite = emptySuite("Orders API");
  const bearer = (step: string) => ({ step, place: "header Authorization", before: "Bearer " });
  suite.flows = [
    {
      id: "f1",
      name: "Refund an order",
      tags: ["smoke"],
      steps: [
        { id: "s1", item: login.id, kind: "signIn" },
        { id: "s2", item: create.id, kind: "step" },
        {
          id: "s3",
          item: wait.id,
          kind: "wait",
          wait: { path: "/status", value: '"READY"', everySeconds: 1, upToSeconds: 20 },
        },
        { id: "s4", item: refund.id, kind: "step" },
        { id: "s5", item: remove.id, kind: "cleanUp" },
      ],
      links: [
        {
          id: "l1",
          name: "signInToken",
          from: "s1",
          source: { kind: "body", path: "/access_token" },
          secret: true,
          uses: ["s2", "s3", "s4", "s5"].map(bearer),
        },
        {
          id: "l2",
          name: "orderId",
          from: "s2",
          source: { kind: "body", path: "/id" },
          uses: [
            { step: "s3", place: "path orderId" },
            { step: "s5", place: "path orderId" },
            { step: "s4", place: "/orderId" },
            { step: "s4", place: "/note", before: "for order " },
            { step: "s4", place: "/text" },
          ],
        },
        {
          id: "l3",
          name: "orderRef",
          from: "s2",
          source: { kind: "header", name: "X-Ref" },
          uses: [{ step: "s4", place: "header X-Order-Ref" }],
        },
      ],
    },
  ];
  return { name: "Orders API", suite, items: [login, create, wait, refund, remove] };
};

/** Everything the accounts suite has no room for: many rows, a schema, signing, two hosts, other bodies. */
export const wide = (): SuiteDefinition => {
  const good = Array.from({ length: 30 }, (_, i) => ({ value: json(`C${i + 2}`) }));
  const bad = Array.from({ length: 24 }, (_, i) => ({ value: json(`B${i + 1}`) }));
  const token = "-H 'Authorization: Bearer MADEUP-token-7c1f'";
  const none = { rules: [], deleted: [], pinned: [], combine: "each" as const };
  const suite = emptySuite("Wide API");
  suite.hosts = { "http://127.0.0.1:8787": { name: "FILES_URL", required: true } };
  return {
    name: "Wide API",
    suite,
    items: [
      item(
        "bulkCodes",
        "Many codes",
        `curl -X POST '${HOST}/v1/echo?lang=en' ${token} -H 'Content-Type: application/json' -d '{"sku":"C1","amount":1.50,"ref":{"$x":1},"note":"n","secret_code":"MADEUP-code-11"}'`,
        200,
        {
          cases: {
            ...none,
            fields: [
              { place: "/sku", required: "user", good, bad },
              {
                place: "/ref",
                good: [
                  { value: json({ $make: "${env:API_TOKEN}" }) },
                  { value: { json: '{"$x":1.10,"y":[10.00,null]}' } },
                ],
                bad: [],
              },
              { place: "/amount", good: [{ value: { json: "20.10" } }], bad: [] },
              { place: "/note", good: [{ value: { repeat: "ab", count: 200 } }], bad: [] },
            ],
            access: {
              none: { expected: [401] },
              other: { expected: [403], env: "OTHER_USER_TOKEN" },
            },
          },
          checks: [
            check({ kind: "sent", path: "/sku", place: "/sku" }),
            check({ kind: "schema", status: "200" }),
          ],
          spec: {
            operation: "POST /v1/echo",
            fields: [],
            statuses: ["200"],
            responses: {
              "200": {
                $schema: "http://json-schema.org/draft-07/schema#",
                type: "object",
                required: ["sku", "id"],
                properties: { id: { type: "integer" }, sku: { type: "string" } },
              },
            },
          },
        }
      ),
      item(
        "signedOrder",
        "Signed order",
        `curl -X POST '${HOST}/v1/signed?lang=en' ${token} -H 'Content-Type: application/json' -H 'X-Signature: old' -d '[1.0,{"a":"é"}]'`,
        200,
        {
          sources: { "header X-Signature": { kind: "custom" } },
          cases: { ...none, fields: [{ place: "/1/a", good: [{ value: json("b") }], bad: [] }] },
        }
      ),
      item(
        "newValues",
        "New values",
        `curl '${HOST}/v1/any?lang=en&text=a' ${token} -H 'X-Digits: 123456' -H 'X-Now: a' -H 'X-Epoch: 1' -H 'X-Date: 2026-01-01' -H 'X-Later: 2026-01-01' -H 'X-Stage: s'`,
        200,
        {
          sources: {
            "query text": { kind: "unique", make: "text" },
            "header X-Digits": { kind: "unique", make: "digits", length: 6 },
            "header X-Now": { kind: "unique", make: "now" },
            "header X-Epoch": { kind: "unique", make: "epoch" },
            "header X-Date": { kind: "unique", make: "date" },
            "header X-Later": { kind: "unique", make: "days", days: 3 },
            "header X-Stage": { kind: "setting", name: "STAGE", required: true },
          },
        }
      ),
      item(
        "rawFile",
        "Raw file",
        `curl -X PUT '${HOST}/v1/any?lang=en' ${token} -H 'Content-Type: application/octet-stream' --data-binary @fixture.txt`,
        200
      ),
      item(
        "plainText",
        "Plain text",
        `curl -X POST '${HOST}/v1/any?lang=en' ${token} -H 'Content-Type: text/plain' -d 'plain "é" \\ text'`,
        200
      ),
      item(
        "landing",
        "Landing after a redirect",
        `curl -L -k --max-redirs 3 --connect-timeout 2 -m 5 'http://127.0.0.1:8787/v1/redirect' -u 'asha:MADEUP-basic-9'`,
        200
      ),
    ],
  };
};

/** The wide suite and the orders flow, for a project that has its own base class, client or fixture. */
export const framework = (target: TargetId): SuiteDefinition => {
  const { suite, items } = wide();
  // Without a JSON library the orders flow has no way to read the order's number.
  const flow = target === "java-httpclient" ? session() : orders();
  const used = [...items.slice(0, 5), ...flow.items];
  // The raw file goes to the second host.
  used[3]!.parsed.base_url = "http://127.0.0.1:8787";
  const form = {
    location: "com.acme.api.generated",
    baseClass: "com.acme.base.BaseApiTest",
    fixtures: "",
    setsBaseUrl: false,
    addsCredentials: false,
    namePattern: "{name}",
  };
  const base = (imports: string[], members: string[]) => ({
    "src/test/java/com/acme/base/BaseApiTest.java": [
      "package com.acme.base;",
      ...imports.map((i) => `import ${i};`),
      "public class BaseApiTest {",
      ...members,
      "}",
      "",
    ].join("\n"),
  });
  const FORMS: Record<
    TargetId,
    [Partial<typeof form> & { client: string }, Record<string, string>]
  > = {
    "java-restassured": [
      { client: "spec()" },
      base(
        [
          "io.restassured.builder.RequestSpecBuilder",
          "io.restassured.specification.RequestSpecification",
        ],
        [
          "protected RequestSpecification spec() {",
          '  return new RequestSpecBuilder().addHeader("X-Own", "yes").build();',
          "}",
        ]
      ),
    ],
    "java-httpclient": [
      { client: "client()" },
      base(
        ["java.net.http.HttpClient"],
        ["protected HttpClient client() {", "  return HttpClient.newHttpClient();", "}"]
      ),
    ],
    "playwright-java": [
      { client: "context()" },
      base(
        [
          "com.microsoft.playwright.APIRequest",
          "com.microsoft.playwright.APIRequestContext",
          "com.microsoft.playwright.Playwright",
          "java.util.Collections",
        ],
        [
          "private static final Playwright PLAYWRIGHT = Playwright.create(new Playwright.CreateOptions()",
          '    .setEnv(Collections.singletonMap("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD", "1")));',
          "protected APIRequestContext context() {",
          "  return PLAYWRIGHT.request().newContext(new APIRequest.NewContextOptions()",
          '      .setExtraHTTPHeaders(Collections.singletonMap("X-Own", "yes")));',
          "}",
        ]
      ),
    ],
    "playwright-ts": [
      { location: "e2e/generated", fixtures: "../fixtures", client: "api" },
      {
        "e2e/fixtures.ts": [
          'import { test as base, type APIRequestContext } from "@playwright/test";',
          'export { expect } from "@playwright/test";',
          "export const test = base.extend<{ api: APIRequestContext }>({",
          "  api: async ({ playwright }, use) => {",
          '    const api = await playwright.request.newContext({ extraHTTPHeaders: { "X-Own": "yes" } });',
          "    await use(api);",
          "    await api.dispose();",
          "  },",
          "});",
          "",
        ].join("\n"),
        "playwright.config.ts":
          'export default { testDir: "e2e", reporter: [["./e2e/generated/support/hide-secrets.ts"], ["list"], ["html", { open: "never" }]] };\n',
      },
    ],
    "python-pytest": [
      { location: "checks/generated", client: "acme" },
      {
        "checks/conftest.py": [
          "import pytest, requests",
          '@pytest.fixture(scope="session")',
          "def acme():",
          "    session = requests.Session()",
          '    session.headers["X-Own"] = "yes"',
          "    return session",
          "",
        ].join("\n"),
        "pytest.ini": "[pytest]\nmarkers =\n    smoke\n    rejected\n",
      },
    ],
  };
  const [answers, own] = FORMS[target];
  return {
    name: "Own framework",
    items: used,
    own,
    suite: { ...suite, flows: flow.suite.flows, framework: { ...form, ...answers } },
  };
};

/** A flow that needs no JSON: what goes from step to step is a cookie and a header. */
export const session = (): SuiteDefinition => {
  const login = item(
    "openSession",
    "Open session",
    `curl -X POST '${HOST}/v1/session' -d 'user=asha&password=MADEUP-session-1'`,
    200
  );
  const read = item(
    "readProfile",
    "Read profile",
    `curl '${HOST}/v1/profile' -b 'sid=MADEUP-old-sid' -H 'X-Csrf: MADEUP-old-csrf'`,
    200,
    {
      cases: {
        fields: [
          {
            place: "header X-Csrf",
            good: [],
            bad: [{ value: { absent: true }, expected: [403] }],
          },
        ],
        combine: "each",
        rules: [],
        deleted: [],
        pinned: [],
      },
    }
  );
  const close = item(
    "closeSession",
    "Close session",
    `curl -X DELETE '${HOST}/v1/session' -b 'sid=MADEUP-old-sid'`,
    204
  );
  const suite = emptySuite("Session API");
  suite.flows = [
    {
      id: "f1",
      name: "Session",
      steps: [
        { id: "s1", item: login.id, kind: "step" },
        { id: "s2", item: close.id, kind: "cleanUp" },
        { id: "s3", item: read.id, kind: "step" },
      ],
      links: [
        {
          id: "l1",
          name: "sessionId",
          from: "s1",
          source: { kind: "cookie", name: "sid" },
          secret: true,
          uses: [
            { step: "s2", place: "cookie sid" },
            { step: "s3", place: "cookie sid" },
          ],
        },
        {
          id: "l2",
          name: "csrf",
          from: "s1",
          source: { kind: "header", name: "X-Csrf" },
          secret: true,
          uses: [{ step: "s3", place: "header X-Csrf" }],
        },
      ],
    },
  ];
  return { name: "Session API", suite, items: [login, read, close] };
};

/** An API that asks for a client certificate whose key has a password, with a private authority. */
export const certificates = (): SuiteDefinition => ({
  name: "Partner API",
  suite: emptySuite("Partner API"),
  items: [
    item(
      "partnerStatus",
      "Partner status",
      `curl 'https://localhost:8788/v1/partner' --cert certs/client.pem:MADEUP-cert-3 --key certs/client.key --cacert certs/ca.pem -H 'X-Channel: web'`,
      200,
      { checks: [check({ kind: "empty" })] }
    ),
  ],
});

/**
 * Options that need a proxy, another host or a sign-in no test API has: these projects are only compiled. One request
 * for each option, and names, texts and values that mean something in the languages.
 */
export const options = (): SuiteDefinition => {
  const at = "https://api.example.com/v1";
  const none = { rules: [], deleted: [], pinned: [], combine: "each" as const };
  const odd = 'a "quoted" \\ back\\u0041slash ${x} #{y} */ """ \'\'\' é 日本 \t%s %d';
  const suite = emptySuite("Options");
  suite.environments = [
    { name: "qa", values: { API_EXAMPLE_COM: "https://qa.example.com", REGION: "it's" } },
    { name: "prod", values: { REGION: "us" } },
  ];
  const one = (name: string, curl: string, design: TestDesign = {}, status = 200) =>
    item(name, name, curl, status, design);
  const all: Check[] = [
    check({ kind: "there", path: "/a b/0/c.d" }),
    check({ kind: "type", path: "/n", type: "number" }),
    check({ kind: "type", path: "/n", type: "bool", optional: true }),
    check({ kind: "equals", path: "/n", value: "10.10" }),
    check({ kind: "equals", path: "/o", value: '{"a":[1.0,null,"x"]}' }),
    check({ kind: "equals", path: "/t", value: JSON.stringify(odd) }),
    check({ kind: "oneOf", path: "/s", values: ['"A"', "1", "null", "true"] }),
    ...(["uuid", "date", "date-time", "email"] as const).map((format) =>
      check({ kind: "format", path: "/f", format })
    ),
    check({ kind: "above", path: "/n", value: "0.5" }),
    check({ kind: "below", path: "/n", value: "99999999999999999999" }),
    check({ kind: "length", path: "/l", value: 0 }),
    check({ kind: "every", path: "/l", item: "/id", type: "text" }),
    check({ kind: "every", path: "", item: "", type: "object" }),
    check({ kind: "absent", path: "/error" }),
    check({ kind: "contains", text: odd }),
    check({ kind: "header", name: "X-A", value: odd }),
    check({ kind: "noErrors" }),
    check({ kind: "time", ms: 2000 }),
  ];
  const items = [
    one("everyCheck", `curl '${at}/checks'`, {
      checks: all,
      name: odd,
      tags: ["smoke test", "class"],
    }),
    one("xmlChecks", `curl '${at}/xml' -H 'Accept: application/xml'`, {
      checks: [
        check({ kind: "xmlThere", path: "/o/i[2]" }),
        check({ kind: "xmlEquals", path: "/o/@id", value: odd }),
      ],
      status: [200, 206],
      notes: [{ title: "kept */ \\u000a", text: `${odd}\n*/ // --> \\uZZZZ\n"""` }],
    }),
    one("proxied", `curl -x 'http://asha:MADEUP-proxy@proxy.example.com:3128' '${at}/p'`),
    one("proxiedPlain", `curl -x proxy.example.com:8080 '${at}/p2' --noproxy x.io`),
    one("socks", `curl --socks5 127.0.0.1:1080 '${at}/s'`),
    one("digest", `curl --digest -u 'asha:MADEUP-digest-pw' '${at}/d'`),
    one("ntlm", `curl --ntlm -u 'asha:MADEUP-ntlm-pw' '${at}/n'`),
    one("oauthBearer", `curl --oauth2-bearer MADEUP-oauth-1 '${at}/o'`, {
      cases: {
        ...none,
        fields: [],
        access: { none: { expected: [401] }, wrong: { expected: [401, 403] } },
      },
    }),
    one("redirects", `curl -L --max-redirs 0 '${at}/r'`),
    one("redirectsMany", `curl -L --post301 --retry 3 -X POST '${at}/r2' -d 'a=1'`),
    one(
      "agent",
      `curl -A 'My "agent"' -e 'https://ref.io/?a=1' --compressed --http1.1 -m 0.5 '${at}/a'`
    ),
    one("listQuery", `curl '${at}/q?a=1&a=2&b=&c&d=x%20y%2B&e[]=1'`, {
      cases: {
        ...none,
        fields: [
          {
            place: "query a#2",
            good: [{ value: json("3") }],
            bad: [{ value: { absent: true } }],
          },
          { place: "query d", good: [{ value: json(odd) }], bad: [{ value: json("") }] },
        ],
      },
    }),
    one("cookies", `curl '${at}/c' -b 'session=MADEUP-cookie-1; theme=da"rk'`, {
      cases: {
        ...none,
        fields: [
          {
            place: "cookie theme",
            good: [{ value: json("light") }],
            bad: [{ value: { absent: true } }],
          },
        ],
        access: {
          none: { expected: [401] },
          wrong: { expected: [401] },
          other: { expected: [403], env: "OTHER_USER_SESSION" },
        },
      },
    }),
    one("formFields", `curl '${at}/f' -d 'a=1&b=two%20words&client_secret=MADEUP-form-1'`, {
      cases: {
        ...none,
        combine: "all",
        fields: [
          {
            place: "form a",
            required: "user",
            good: [{ value: json("2") }, { value: json(odd) }],
            bad: [{ value: json("") }],
          },
          { place: "form b", good: [{ value: json("x") }], bad: [] },
        ],
        rules: [
          {
            id: "r1",
            kind: "never",
            when: { place: "form a", test: { op: "is", value: json("2") } },
            then: { place: "form b", test: { op: "isNot", value: json("x") } },
            breakIt: true,
          },
        ],
        pinned: [
          {
            id: "p1",
            group: "bad",
            name: odd,
            set: [{ place: "form a", value: { absent: true } }],
            expected: [409],
            contains: odd,
          },
        ],
      },
    }),
    one(
      "parts",
      `curl '${at}/m' -F 'note="odd; name"' -F 'meta={"a":1};type=application/json' -F 'f=@fixture.txt;type=text/plain;filename=o"k.txt' -F 'g=<other.txt'`,
      {
        sources: { "part note": { kind: "unique", make: "text", prefix: "n-", length: 12 } },
        cases: {
          ...none,
          fields: [
            {
              place: "part f",
              required: "user",
              good: [{ value: { file: "other.txt" } }],
              bad: [{ value: { file: "" } }],
            },
            { place: "part meta", good: [{ value: json("{}") }], bad: [] },
          ],
        },
      }
    ),
    one(
      "jsonBody",
      `curl -X PATCH '${at}/j/7' -H 'Content-Type: application/merge-patch+json' -d '{"a":{"b":[1,{"c":null}]},"class":true,"$ref":"x","pin":1234}'`,
      {
        pathValues: { id: "7" },
        sources: {
          "path id": { kind: "setting", name: "THING_ID" },
          "/a/b/1/c": { kind: "setting", name: "C_VALUE" },
          "/pin": { kind: "secret", name: "PIN" },
          "/class": { kind: "fixed" },
        },
        secretRaw: ["/pin"],
        cases: {
          ...none,
          combine: "pairs",
          fields: [
            {
              place: "/a",
              required: "user",
              good: [{ value: json({}) }],
              bad: [{ value: json("x") }, { value: json([]) }],
            },
            { place: "/class", good: [{ value: json(false) }], bad: [{ value: json("no") }] },
            {
              place: "/$ref",
              good: [{ value: { repeat: "é", count: 300 } }],
              bad: [{ value: { json: "1e400" } }],
            },
            { place: "header Content-Type", good: [], bad: [{ value: json("text/plain") }] },
          ],
          unknownIds: [{ place: "path id", value: "999", expected: [404] }],
        },
      }
    ),
    one(
      "graphql",
      `curl '${at}/graphql' -H 'Authorization: Bearer MADEUP-old-1' -H 'Content-Type: application/json' -d '{"query":"query Q($id: ID!) { a(id: $id) { b } }","variables":{"id":"5"}}'`,
      {
        checks: [check({ kind: "noErrors" })],
      }
    ),
    one(
      "graphqlRows",
      `curl '${at}/graphql/rows' -H 'Content-Type: application/json' -d '{"query":"mutation { a }","variables":{"id":"5"}}'`,
      {
        cases: {
          ...none,
          fields: [
            {
              place: "/variables/id",
              good: [{ value: json("6") }],
              bad: [{ value: json(null) }],
            },
          ],
        },
      }
    ),
    one(
      "xmlBody",
      `curl '${at}/x' -H 'Content-Type: text/xml' -d '<o id="1" xmlns:n="u"><n:a>x &amp; y</n:a><b/></o>'`,
      {
        cases: {
          ...none,
          fields: [
            { place: "xml /o/n:a", required: "user", good: [{ value: json('<&>"') }], bad: [] },
            { place: "xml /o/@id", good: [{ value: json("2") }], bad: [] },
          ],
        },
      }
    ),
    one("headOnly", `curl -I '${at}/h'`),
    one("getWithBody", `curl -X GET '${at}/g' -H 'Content-Type: application/json' -d '[]'`),
    one("noBody", `curl -X POST '${at}/e' -H 'X-Empty;' -H 'Content-Length: 0'`, {}, 204),
    one("customVerb", `curl -X PURGE '${at}/v'`),
    one("emptyAnswer", `curl -X DELETE '${at}/z'`, { checks: [check({ kind: "empty" })] }, 204),
    one("privateCa", `curl --cacert certs/ca.pem '${at}/ca'`),
    one("p12", `curl --cert certs/client.p12:MADEUP-p12 --cert-type P12 '${at}/p12'`),
    one("resolved", `curl --resolve api.example.com:443:127.0.0.1 '${at}/res' -k`),
  ];
  // Values named like words of the languages, taken from each kind of place.
  const id = (name: string) => items.find((i) => i.name === name)!.id;
  suite.flows = [
    {
      id: "words",
      name: "class */ flow",
      tags: ["skip"],
      steps: [
        { id: "w1", item: id("noBody"), kind: "signIn" },
        { id: "w2", item: id("graphql"), kind: "step" },
        {
          id: "w3",
          item: id("jsonBody"),
          kind: "wait",
          wait: { path: "/x y", value: "null", everySeconds: 1, upToSeconds: 2 },
        },
        { id: "w4", item: id("cookies"), kind: "step" },
        { id: "w5", item: id("emptyAnswer"), kind: "cleanUp" },
      ],
      links: [
        {
          id: "k1",
          name: "class",
          from: "w1",
          secret: true,
          source: { kind: "body", path: "/a", item: { field: "/t", value: "true", then: "/id" } },
          uses: [{ step: "w2", place: "header Authorization", before: "Bearer " }],
        },
        {
          id: "k2",
          name: "from",
          from: "w2",
          source: { kind: "header", name: "Location" },
          uses: [{ step: "w3", place: "path id" }],
        },
        {
          id: "k3",
          name: "response",
          from: "w2",
          source: { kind: "cookie", name: "se ssion" },
          uses: [
            { step: "w4", place: "cookie session" },
            { step: "w3", place: "/a/b/0", after: "x" },
          ],
        },
        {
          id: "k4",
          name: "new",
          from: "w3",
          source: { kind: "body", path: "/0/n" },
          uses: [{ step: "w4", place: "cookie theme" }],
        },
      ],
      alsoAlone: [id("graphql")],
    },
  ];
  return { name: "Options", suite, items };
};

/** The suite behind the "Example suite" chip of the Playground, read from its own file: secrets by name only. */
export const example = (): SuiteDefinition => {
  const file = readSuiteFile(readFileSync("src/constants/example-suite.curlcraft.json", "utf8"));
  if ("problem" in file) throw new Error(file.problem);
  const { items, suite } = file.content;
  return { name: suite.name, suite, items: suiteItems(items) };
};
