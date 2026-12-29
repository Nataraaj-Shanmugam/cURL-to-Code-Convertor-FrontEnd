import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import {
  LONGEST_ANSWER,
  answerLines,
  checkText,
  forLinks,
  mergeSample,
  proposeChecks,
  readAnswer,
  schemaStatus,
  shapeLines,
  shapeOf,
  type Answer,
} from "@/lib/design/answer";
import type { Check } from "@/types/design";

const read = (text: string): Answer => {
  const out = readAnswer(text);
  if ("problem" in out) throw new Error(out.problem);
  return out.answer;
};
const problem = (text: string) => {
  const out = readAnswer(text);
  return "problem" in out ? out.problem : null;
};

const CREATE = parseCurl(
  `curl -X POST https://api.io/v1/accounts -H 'Content-Type: application/json' -d '{"country":"IN","amount":10.10,"email":"asha@example.com"}'`
);
const CREATED = `HTTP/2 201 Created
Content-Type: application/json
Location: /v1/accounts/8812

{"id":"6f1c2a34-0b5e-4d1f-9f5e-2f1f0a7c9d11","country":"IN","amount":10.1,"status":"ACTIVE","openedAt":"2026-12-29T10:00:00Z","limits":{"daily":100},"tags":["new"],"accessToken":"eyJhbGciOiJIUzI1NiJ9.e30.abc","note":null}`;

describe("reading a pasted answer", () => {
  it("takes a body alone, or the whole output of curl -i", () => {
    expect(read('{"id":1}').status).toBeNull();
    const answer = read(CREATED);
    expect(answer.status).toBe(201);
    expect(answer.headers).toEqual(
      expect.arrayContaining([["Location", "/v1/accounts/8812"]] as never[])
    );
  });

  it("takes the last answer when curl followed redirects or got a 100 Continue", () => {
    expect(
      read(
        'HTTP/1.1 100 Continue\n\nHTTP/1.1 302 Found\nLocation: /b\n\nHTTP/1.1 200 OK\n\n{"a":1}'
      ).status
    ).toBe(200);
  });

  it("says what is wrong with something it can't use", () => {
    expect(problem("")).toBeTruthy();
    expect(problem("   \n ")).toBeTruthy();
    expect(problem("x".repeat(LONGEST_ANSWER + 1))).toMatch(/large|MB/i);
  });

  it("lists the fields without a secret's value", () => {
    const lines = answerLines(read(CREATED));
    expect(lines.map((l) => l.path)).toEqual(
      expect.arrayContaining(["/id", "/limits/daily", "/tags/0", "/note"])
    );
    expect(JSON.stringify(lines)).not.toContain("eyJhbGciOiJIUzI1NiJ9");
  });

  it("keeps names and types of the fields, never their values", () => {
    const shape = shapeOf(read(CREATED));
    expect(shape.samples).toBe(1);
    expect(shape.fields).toContainEqual({ path: "/amount", type: "number" });
    expect(shape.fields).toContainEqual({ path: "/note", type: "null" });
    expect(JSON.stringify(shape)).not.toContain("ACTIVE");
    expect(shapeLines(shape).map((l) => l.path)).toContain("/limits/daily");
    expect(shapeOf(read('{"other":true}'), shape)).toMatchObject({ samples: 2 });
  });

  it("gives the links every value with its path", () => {
    expect(forLinks(read(CREATED)).values).toContainEqual(
      expect.objectContaining({ path: "/limits/daily", text: "100" })
    );
  });
});

describe("proposed checks", () => {
  const propose = (answer = read(CREATED), parsed = CREATE) =>
    proposeChecks(answer, { parsed, status: [201] } as never);
  const find = (kind: string, path: string) =>
    propose().find((p) => p.check.kind === kind && "path" in p.check && p.check.path === path);

  it("compares a value that was sent with what comes back, 10.10 with 10.1 too", () => {
    expect(find("sent", "/country")).toMatchObject({ check: { place: "/country" }, ticked: true });
    expect(find("sent", "/amount")).toMatchObject({ check: { place: "/amount" } });
  });

  it("checks the shape of what the server makes, not its value", () => {
    expect(find("format", "/id")).toMatchObject({ check: { format: "uuid" } });
    expect(find("format", "/openedAt")).toMatchObject({ check: { format: "date-time" } });
    expect(find("equals", "/id")).toMatchObject({ ticked: false });
  });

  it("never proposes the value of a token", () => {
    expect(JSON.stringify(propose())).not.toContain("eyJhbGciOiJIUzI1NiJ9");
  });

  it("proposes the empty body of a 204", () => {
    const list = proposeChecks(read("HTTP/1.1 204 No Content\n\n"), {
      parsed: parseCurl("curl -X DELETE https://a.io/x"),
      status: [204],
    } as never);
    expect(list.map((p) => p.check.kind)).toContain("empty");
  });
});

describe("a second sample", () => {
  it("makes a field that is missing in one of them optional, and a value that differs one of two", () => {
    const first = read('{"id":1,"status":"ACTIVE","plan":"GOLD"}');
    const checks: Check[] = [
      { id: "a", kind: "type", path: "/id", type: "number" },
      { id: "b", kind: "equals", path: "/status", value: '"ACTIVE"' },
      { id: "c", kind: "type", path: "/plan", type: "text" },
      { id: "d", kind: "there", path: "/plan" },
    ];
    const merged = mergeSample(checks, read('{"id":2,"status":"PENDING"}'), shapeOf(first));
    expect(merged).toContainEqual({ id: "a", kind: "type", path: "/id", type: "number" });
    expect(merged.find((c) => c.id === "b")).toMatchObject({
      kind: "oneOf",
      values: ['"ACTIVE"', '"PENDING"'],
    });
    expect(merged.find((c) => c.id === "c")).toMatchObject({ kind: "type", optional: true });
    expect(merged.some((c) => c.id === "d" && c.kind === "there")).toBe(false);
  });
});

describe("schemas by status", () => {
  it("prefers the status, then its range, then default for a refusal", () => {
    expect(schemaStatus({ "200": {}, "2XX": {}, default: {} }, "200")).toBe("200");
    expect(schemaStatus({ "2XX": {}, default: {} }, "201")).toBe("2XX");
    expect(schemaStatus({ "200": {}, default: {} }, "404")).toBe("default");
    expect(schemaStatus({ "200": {} }, "404")).toBeUndefined();
  });
});

describe("checks in words", () => {
  it.each<[Check, RegExp]>([
    [{ id: "1", kind: "there", path: "/id" }, /id/],
    [{ id: "1", kind: "type", path: "/id", type: "number" }, /id.*number/],
    [{ id: "1", kind: "sent", path: "/country", place: "/country" }, /country.*(sent|request)/],
    [{ id: "1", kind: "equals", path: "/a", value: '"x"' }, /a.*x/],
    [{ id: "1", kind: "oneOf", path: "/a", values: ['"x"', '"y"'] }, /a.*x.*y/],
    [{ id: "1", kind: "format", path: "/a", format: "uuid" }, /a.*UUID/i],
    [{ id: "1", kind: "above", path: "/a", value: "0" }, /a.*0/],
    [{ id: "1", kind: "below", path: "/a", value: "10" }, /a.*10/],
    [{ id: "1", kind: "length", path: "/a", value: 3 }, /a.*3/],
    [{ id: "1", kind: "every", path: "/a", item: "/id", type: "number" }, /every.*id/i],
    [{ id: "1", kind: "absent", path: "/a" }, /a.*(not|no)/i],
    [{ id: "1", kind: "contains", text: "ok" }, /ok/],
    [{ id: "1", kind: "header", name: "X-A", value: "1" }, /X-A.*1/],
    [{ id: "1", kind: "noErrors" }, /errors/i],
    [{ id: "1", kind: "empty" }, /empty/i],
    [{ id: "1", kind: "time", ms: 800 }, /800/],
    [{ id: "1", kind: "schema", status: "200" }, /API|spec/],
    [{ id: "1", kind: "xmlThere", path: "/a/b" }, /a\/b/],
    [{ id: "1", kind: "xmlEquals", path: "/a/b", value: "z" }, /a\/b.*z/],
  ])("%o", (check, words) => expect(checkText(check)).toMatch(words));
});
