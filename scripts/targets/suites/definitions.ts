/** Suites that the harness generates in every language, runs, and compares request by request. */
import { parseCurl } from "@/lib/curl/parser";
import type { Check, SuiteDesign, TestDesign } from "@/types/design";
import type { SuiteItem } from "@/lib/codegen/suite";
import type { TargetId } from "@/lib/codegen/targets/info";
import { emptySuite } from "@/lib/design/defaults";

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
