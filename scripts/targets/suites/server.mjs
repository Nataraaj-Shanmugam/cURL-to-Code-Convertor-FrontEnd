/**
 * The API that the generated suites are run against. It validates bodies, knows two users, keeps orders, and
 * records every request in a form that is the same whatever library sent it.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";

/** JSON with each number as { n: "its digits" }, so 10.00 and a 20-digit ID can be compared as they were sent. */
export const exact = (text) =>
  JSON.parse(text, (_key, value, context) =>
    typeof value === "number" ? { n: context?.source ?? String(value) } : value
  );
export const digits = (value) => JSON.stringify(value).replace(/\{"n":"([^"]*)"\}/g, "$1");

export const escaped = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Headers with a value that is new each run, and what it looks like. */
const NEW = {
  "x-digits": /^[1-9]\d{5}$/,
  "x-now": /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
  "x-epoch": /^\d{13}$/,
  "x-date": /^\d{4}-\d{2}-\d{2}$/,
  "x-later": /^\d{4}-\d{2}-\d{2}$/,
};
const KEPT = /^(authorization|accept|content-type|cookie|x-.*)$/;
const LIBRARY = { accept: ["*/*", "application/json, text/plain, */*"] };

function shown(req, url, body) {
  const headers = {};
  for (const [name, value] of Object.entries(req.headers))
    if (KEPT.test(name) && !LIBRARY[name]?.includes(value))
      headers[name] = NEW[name]?.test(value)
        ? "UNIQUE"
        : String(value).replace(/boundary=.*/, "boundary");
  if (headers["x-signature"] === `${req.method} ${req.url} ${body.toString("utf8").length}`)
    headers["x-signature"] = "SIGNED";
  const type = req.headers["content-type"] ?? "";
  let sent = body.toString("utf8");
  if (type.startsWith("multipart/")) {
    const marker = `--${/boundary="?([^";]+)/.exec(type)[1]}`;
    sent = sent
      .split(marker)
      .slice(1, -1)
      .map((raw) => {
        const [head, ...content] = raw.replace(/^\r\n|\r\n$/g, "").split("\r\n\r\n");
        const file = /filename="([^"]*)"/.exec(head)?.[1];
        return `${/ name="([^"]*)"/.exec(head)[1]}${file ? `@${file}` : ""}=${content.join("\r\n\r\n")}`;
      })
      .sort()
      .join("\n");
  } else if (type.startsWith("application/x-www-form-urlencoded")) sent = sent.replace(/%20/g, "+");
  else
    try {
      sent = digits(exact(sent));
    } catch {
      // Not JSON: compared as it is.
    }
  return JSON.stringify({
    method: req.method,
    url: req.url.replace(/%20/g, "+"),
    headers,
    body: sent,
  })
    .replace(/test-[0-9a-f]{12}@example\.com/g, "UNIQUE-EMAIL")
    .replace(/test-[0-9a-f]{12}/g, "UNIQUE-TEXT")
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "UNIQUE-UUID");
}

/** Answers everything with an error that repeats the request, credentials included. */
export function startEcho(port) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: "failed",
          address: req.url,
          headers: req.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        })
      );
    });
  });
  return new Promise((done) =>
    server.listen(port, "127.0.0.1", () => done({ stop: () => server.close() }))
  );
}

/** The same kind of server for one address, which asks for a client certificate. */
export function startPartnerApi(port, certs) {
  const received = [];
  const server = createSecureServer(
    {
      key: readFileSync(`${certs}/server.key`),
      cert: readFileSync(`${certs}/server.pem`),
      ca: readFileSync(`${certs}/ca.pem`),
      requestCert: true,
      rejectUnauthorized: true,
    },
    (req, res) => {
      received.push(req.socket.getPeerCertificate().subject.CN);
      res.writeHead(200).end();
    }
  );
  return new Promise((done) =>
    server.listen(port, "127.0.0.1", () => done({ received, stop: () => server.close() }))
  );
}

export function startApi(port, values, { failDeletes = false } = {}) {
  const received = [];
  const orders = new Map();
  let tokens = 0;
  let open = 0;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url, "http://localhost");
      const landed = url.pathname === "/v1/landed";
      if (!landed) received.push(shown(req, url, body));
      const send = (status, text = "", headers = {}) => {
        res.writeHead(status, {
          ...(text && { "Content-Type": "application/json; charset=utf-8" }),
          ...headers,
        });
        res.end(text);
      };
      const json = () => {
        try {
          return exact(body.toString("utf8"));
        } catch {
          return null;
        }
      };
      const bearer = /^Bearer (.*)$/.exec(req.headers.authorization ?? "")?.[1];
      const path = url.pathname;
      const refuse = (status, what) => send(status, JSON.stringify({ error: `${what} is wrong` }));
      if (failDeletes && req.method === "DELETE")
        return send(500, JSON.stringify({ error: "failed", received: req.headers }));
      if (path === "/v1/accounts" && req.method === "POST") {
        if (bearer === values.OTHER_USER_TOKEN) return refuse(403, "user");
        if (bearer !== values.API_TOKEN) return refuse(401, "token");
        const b = json();
        if (!["IN", "US", "GB"].includes(b?.country)) return refuse(400, "country");
        if (!["SAVINGS", "CURRENT"].includes(b.accountType)) return refuse(400, "accountType");
        if (!(Number(b.limits?.daily?.n) > 0)) return refuse(422, "daily");
        if (!/@/.test(b.contact?.email ?? "")) return refuse(400, "contact");
        if (typeof b.note !== "string" || b.note.length > 200) return refuse(400, "note");
        if (!b.customerId?.n) return refuse(400, "customerId");
        if (b.customerId.n.endsWith("9999")) return refuse(404, "customerId");
        if (b.password !== values.PASSWORD) return refuse(400, "password");
        if (b.tags.includes("bad")) return refuse(422, "tags");
        return send(
          201,
          `{"accountNumber":"ACC-1","openedOn":"2026-01-31","country":"${b.country}","customerId":${b.customerId.n},` +
            // The same amounts written another way: 10.00 comes back as 10.0.
            `"limits":{"daily":${Number(b.limits.daily.n).toFixed(1)}},"requestId":"${req.headers["x-request-id"]}",` +
            `"status":"OPEN","active":true,"balance":10.5,"tier":null,"id":"1b4e28ba-2fa1-41d2-883f-0016d3cca427",` +
            `"owners":[{"name":"A"},{"name":"B"}],"labels":[],"odd-key":{"a/b":1}}`,
          { "X-Trace": "ABC" }
        );
      }
      const search = /^\/v1\/accounts\/([^/]+)\/search$/.exec(path);
      if (search) {
        const cookies = Object.fromEntries(
          (req.headers.cookie ?? "").split("; ").map((c) => c.split("="))
        );
        if (url.searchParams.get("api_key") !== values.API_KEY || cookies.sid !== values.SID)
          return refuse(401, "key");
        if (req.headers.accept === "text/csv") return refuse(406, "accept");
        if (search[1] !== "77") return refuse(404, "customer");
        if (!Number(url.searchParams.get("limit"))) return refuse(400, "limit");
        if (cookies.theme !== "dark") return refuse(422, "theme");
        return send(200, `{"limit":${url.searchParams.get("limit")}}`);
      }
      if (path === "/v1/xml") {
        const text = body.toString("utf8");
        if (
          !text.includes(`<secretKey>${escaped(values.SECRET_KEY)}</secretKey>`) ||
          !/<order id="\d+">.*<sku>.+<\/sku>/.test(text)
        )
          return refuse(422, "order");
        return send(200, `<r:receipt xmlns:r="urn:r"><line no="1"/><state>ok</state></r:receipt>`, {
          "Content-Type": "application/xml",
        });
      }
      if (path === "/v1/token") {
        const form = new URLSearchParams(body.toString("utf8"));
        if (
          !form.get("grant_type") ||
          form.getAll("scope").length !== 2 ||
          form.get("password") !== values.PASSWORD_2
        )
          return refuse(400, "form");
        return send(200, `{"token_type":"bearer"}`);
      }
      if (path === "/v1/files") {
        const text = body.toString("utf8");
        return /filename="fixture.txt"/.test(text) ? send(200, "{}") : refuse(422, "file");
      }
      if (path === "/v1/ping") return send(200);
      if (path === "/v1/any" || landed) return send(200, "{}");
      if (path === "/v1/redirect") return send(302, "", { Location: "/v1/landed" });
      if (path === "/v1/signed")
        return /^\[(1.0),/.test(body) && req.headers["x-signature"]?.startsWith("POST /v1/signed?")
          ? send(200, "{}")
          : refuse(400, "signature");
      if (path === "/v1/echo") {
        if (bearer === values.OTHER_USER_TOKEN) return refuse(403, "user");
        if (bearer !== values.API_TOKEN) return refuse(401, "token");
        const b = json();
        return /^C\d+$/.test(b?.sku ?? "") && b.secret_code === values.SECRET_CODE
          ? send(200, `{"id":1,"sku":"${b.sku}"}`)
          : refuse(400, "code");
      }
      if (path === "/v1/session") {
        if (req.method === "DELETE") {
          open--;
          return send(204);
        }
        if (new URLSearchParams(body.toString("utf8")).get("password") !== values.PASSWORD)
          return refuse(401, "password");
        open++;
        const n = ++tokens;
        return send(200, "", {
          "Set-Cookie": [`theme=dark; Path=/`, `sid=sid-MADEUP-${n}-live; Path=/; HttpOnly`],
          "X-Csrf": `csrf-MADEUP-${n}-live`,
        });
      }
      if (path === "/v1/profile") {
        const n = /^sid=sid-MADEUP-(\d+)-live$/.exec(req.headers.cookie ?? "")?.[1];
        if (!n) return refuse(401, "session");
        return req.headers["x-csrf"] === `csrf-MADEUP-${n}-live` ? send(200) : refuse(403, "csrf");
      }
      if (path === "/v1/login") {
        if (json()?.password !== values.PASSWORD) return refuse(401, "password");
        return send(200, `{"user":{"id":1001},"access_token":"tok-MADEUP-${++tokens}-live"}`);
      }
      if (!/^tok-MADEUP-\d+-live$/.test(bearer ?? "")) return refuse(401, "token");
      if (path === "/v1/orders") {
        const b = json();
        if (!(Number(b?.qty?.n) > 0)) return refuse(400, "qty");
        const id = `9007199254740993${1000 + orders.size}`;
        orders.set(id, 0);
        open++;
        return send(
          201,
          `{"customer":{"id":1001},"id":${id},"qty":${b.qty.n},"price":${Number(b.price.n)}}`,
          { "X-Ref": "AB/1" }
        );
      }
      const order = /^\/v1\/orders\/(\d+)$/.exec(path)?.[1];
      if (order && orders.has(order)) {
        if (req.method === "DELETE") {
          orders.delete(order);
          open--;
          return send(204);
        }
        orders.set(order, orders.get(order) + 1);
        return send(200, `{"status":"${orders.get(order) > 1 ? "READY" : "PENDING"}"}`);
      }
      if (path === "/v1/refunds") {
        const b = json();
        const id = b?.orderId?.n;
        if (
          !orders.has(id) ||
          b.note !== `for order ${id}` ||
          b.text !== id ||
          req.headers["x-order-ref"] !== "AB/1"
        )
          return refuse(400, "refund");
        return send(200, `{"orderId":${id}}`);
      }
      return refuse(404, "address");
    });
  });
  return new Promise((done) =>
    server.listen(port, "127.0.0.1", () =>
      done({ received, stop: () => server.close(), openOrders: () => open })
    )
  );
}
