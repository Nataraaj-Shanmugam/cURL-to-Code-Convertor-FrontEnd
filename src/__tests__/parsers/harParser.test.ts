import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { isHar, parseHar, type Har } from "@/lib/parsers/harParser";
import { convertImport } from "@/lib/parsers/importRequests";

type Entry = NonNullable<NonNullable<Har["log"]>["entries"]>[number];
const entry = (method: string, url: string, patch: Entry = {}): Entry => ({
  ...patch,
  request: { method, url, ...patch.request },
  response: {
    status: 200,
    content: { mimeType: "application/json", text: "{}" },
    ...patch.response,
  },
});
const har = (...entries: Entry[]): Har => ({ log: { entries } });
const only = (e: Entry) => parseHar(har(e)).requests[0]!;

describe("a browser's recording", () => {
  it("is recognised by its entries", () => {
    expect(isHar(har())).toBe(true);
    for (const other of [null, 5, {}, { log: {} }]) expect(isHar(other)).toBe(false);
  });

  it("gives each call as a cURL, without what curl or the connection adds, with its answer", () => {
    const request = only(
      entry("post", "https://a.io/v1/orders?x=1", {
        request: {
          headers: [
            { name: ":authority", value: "a.io" },
            { name: "Content-Length", value: "9" },
            { name: "Content-Type", value: "application/json" },
            { name: "X-A", value: "it's" },
            { name: "Cookie", value: "sid=1; t=2" },
          ],
          postData: { mimeType: "application/json", text: '{"a": 1.0}' },
        },
        response: {
          status: 201,
          headers: [{ name: "X-B", value: "2" }],
          content: { mimeType: "application/json", text: '{"id":7}' },
        },
      })
    );
    const parsed = parseCurl(request.curlCommand);
    expect(parsed).toMatchObject({
      method: "POST",
      endpoint: "/v1/orders",
      query_params: { x: "1" },
    });
    expect(parsed.headers).toEqual({ "Content-Type": "application/json", "X-A": "it's" });
    expect(parsed.cookies).toMatchObject({ sid: "1", t: "2" });
    expect(request.curlCommand).toContain('{"a": 1.0}');
    expect(request.design).toEqual({
      sample: { status: 201, headers: [["X-B", "2"]], body: '{"id":7}' },
    });
    expect(request.name).toBe("POST orders");
  });

  it("reads a form with a file, urlencoded fields and an answer in base64", () => {
    const form = only(
      entry("POST", "https://a.io/up", {
        request: {
          headers: [{ name: "Content-Type", value: "multipart/form-data; boundary=x" }],
          postData: {
            mimeType: "multipart/form-data; boundary=x",
            params: [
              { name: "note", value: "hi" },
              { name: "file", fileName: "a.png", contentType: "image/png" },
            ],
          },
        },
        response: {
          content: { mimeType: "application/json", text: btoa('{"ok":true}'), encoding: "base64" },
        },
      })
    );
    expect(form.curlCommand).not.toMatch(/boundary/);
    expect(form.curlCommand).toMatch(/file=@/);
    expect(form.design.sample?.body).toBe('{"ok":true}');
    const fields = only(
      entry("POST", "https://a.io/f", {
        request: {
          postData: {
            mimeType: "application/x-www-form-urlencoded",
            params: [
              { name: "a", value: "1" },
              { name: "b", value: "x y" },
            ],
          },
        },
      })
    );
    expect(parseCurl(fields.curlCommand).data ?? fields.curlCommand).toBeTruthy();
    expect(fields.curlCommand).toMatch(/a=1/);
  });

  it("reads the multipart text Chrome saves", () => {
    const text =
      '--b\r\nContent-Disposition: form-data; name="n"\r\n\r\nv\r\n--b\r\nContent-Disposition: form-data; name="f"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n\r\n--b--\r\n';
    const { curlCommand } = only(
      entry("POST", "https://a.io/up", {
        request: { postData: { mimeType: "multipart/form-data; boundary=b", text } },
      })
    );
    expect(curlCommand).toMatch(/n=v/);
    expect(curlCommand).toMatch(/f=@"?a\.pdf/);
    expect(curlCommand).not.toMatch(/boundary/);
  });

  it("says what it leaves out, and why", () => {
    const { requests, skipped } = parseHar(
      har(
        entry("GET", "wss://a.io/s"),
        entry("GET", "data:text/plain,x"),
        entry("GET", "https://a.io/e", { _resourceType: "eventsource" }),
        entry("GET", "https://a.io/blocked", { response: { status: 0 } }),
        entry("OPTIONS", "https://a.io/x"),
        { request: {} }
      )
    );
    expect(requests).toEqual([]);
    expect(skipped.map((s) => s.count)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it("picks API calls once each, and names a GraphQL call after its operation", () => {
    const gql = (name: string) =>
      entry("POST", "https://a.io/graphql", {
        request: {
          postData: {
            mimeType: "application/json",
            text: JSON.stringify({ operationName: name, query: `query ${name} { a }` }),
          },
        },
      });
    const out = convertImport(
      "har",
      har(
        entry("GET", "https://a.io/app.js", {
          response: { content: { mimeType: "application/javascript" } },
        }),
        entry("GET", "https://a.io/", {
          _resourceType: "document",
          response: { content: { mimeType: "text/html" } },
        }),
        entry("GET", "https://a.io/users/1"),
        entry("GET", "https://a.io/users/2"),
        gql("Me"),
        gql("Orders"),
        entry("GET", "https://a.io/track", {
          _resourceType: "xhr",
          response: { content: { mimeType: "text/plain" } },
        })
      ) as never,
      null
    );
    expect(out.requests).toHaveLength(7);
    expect([...out.har!.api]).toEqual(["2", "3", "4", "5", "6"]);
    expect(out.har!.first.has("2")).toBe(true);
    expect(out.har!.first.has("3")).toBe(false);
    expect(out.requests[4]!.name).toBe("Me");
    expect(out.har!.first.has("5")).toBe(true);
  });

  it("notices that the export left the sign-in out", () => {
    expect(parseHar(har(entry("GET", "https://a.io/x"))).signInMissing).toBe(true);
    expect(
      parseHar(
        har(
          entry("GET", "https://a.io/x", {
            request: { headers: [{ name: "Authorization", value: "Bearer t" }] },
          })
        )
      ).signInMissing
    ).toBe(false);
  });
});
