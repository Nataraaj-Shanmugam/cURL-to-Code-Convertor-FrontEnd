/** Suites that the harness generates in every language, runs, and compares request by request. */
import { parseCurl } from "@/lib/curl/parser";
import type { Check, SuiteDesign, TestDesign } from "@/types/design";
import type { SuiteItem } from "@/lib/codegen/suite";
import { emptySuite } from "@/lib/design/defaults";

export const HOST = "http://localhost:8787";

export interface SuiteDefinition {
  name: string;
  items: SuiteItem[];
  suite: SuiteDesign;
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
