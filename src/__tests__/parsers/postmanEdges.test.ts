import { describe, expect, it } from "vitest";
import { convertTestScripts } from "@/lib/parsers/postmanTests";
import type { PostmanEvent } from "@/types/import";

const convert = (code: string) =>
  convertTestScripts([{ listen: "test", script: { exec: code.split("\n") } } as PostmanEvent]);
const inTest = (body: string) => convert(`pm.test("t", function () {\n${body}\n});`);

describe("What a Postman check says in other words", () => {
  it.each([
    ["pm.response.to.have.jsonBody()", { kind: "header", name: "Content-Type" }],
    ['pm.expect(pm.response.json()).to.have.property("a/b")', { kind: "there", path: "/a~1b" }],
    [
      'pm.expect(pm.response.json()).to.have.property("n", 4)',
      { kind: "equals", path: "/n", value: "4" },
    ],
    ["pm.expect(pm.response.json().n).to.be.gt(4)", { kind: "above", path: "/n", value: "4" }],
    ["pm.expect(pm.response.json().n).to.be.lt(4)", { kind: "below", path: "/n", value: "4" }],
    ["pm.expect(pm.response.json().n).to.be.null", { kind: "equals", path: "/n", value: "null" }],
    [
      'pm.expect(pm.response.json().s).to.be.oneOf(["A", "B"])',
      { kind: "oneOf", path: "/s", values: ['"A"', '"B"'] },
    ],
  ])("%s", (code, check) => {
    expect(inTest(code).checks[0]).toMatchObject(check);
  });

  it("several keys at once, as a list or one by one", () => {
    for (const keys of ['"a", "b"', '["a", "b"]'])
      expect(
        inTest(`pm.expect(pm.response.json()).to.include.all.keys(${keys})`).checks.map(
          (c) => "path" in c && c.path
        )
      ).toEqual(["/a", "/b"]);
  });

  it.each([
    ['tests["body"] = responseBody.has("welcome");', { kind: "contains", text: "welcome" }],
    ['tests["fast"] = responseTime < 300;', { kind: "time", ms: 300 }],
    [
      'var d = JSON.parse(responseBody);\ntests["n"] = d.items.length === 2;',
      { kind: "length", path: "/items", value: 2 },
    ],
    [
      'var d = JSON.parse(responseBody);\ntests["n"] = d.total > 2;',
      { kind: "above", path: "/total", value: "2" },
    ],
    [
      'var d = JSON.parse(responseBody);\ntests["n"] = d.total < 2;',
      { kind: "below", path: "/total", value: "2" },
    ],
  ])("the old style: %s", (code, check) => {
    expect(convert(code)).toMatchObject({ checks: [check], converted: 1, kept: 0 });
  });

  it("a schema given to the old checker", () => {
    expect(
      convert(
        'var d = JSON.parse(responseBody);\nvar s = {"type": "object"};\ntests["s"] = tv4.validate(d, s);'
      )
    ).toMatchObject({ schema: { type: "object" }, converted: 1 });
  });
});

describe("What has no check of its own stays a comment", () => {
  it.each([
    'pm.response.to.have.status("Nonsense")',
    'pm.response.to.have.header("X-Id")',
    "pm.response.to.have.jsonBody(name)",
    'pm.response.to.have.jsonBody("a", other)',
    "pm.response.to.have.jsonSchema(schemaFromElsewhere)",
    'pm.response.to.have.body("x")',
    "pm.expect(pm.response.code).to.not.equal(500)",
    "pm.expect(pm.response.code).to.be.above(199)",
    "pm.expect(pm.response.responseTime).to.be.above(5)",
    "pm.expect(pm.response.text()).to.equal(expected)",
    'pm.expect(pm.response.headers.get("X-A")).to.include("a")',
    'pm.expect(pm.response.headers.get("X-A")).to.not.equal("a")',
    "pm.expect(pm.response.json().items.length).to.be.above(3)",
    'pm.expect(pm.response.json().items.length).to.not.equal("3")',
    'pm.expect(pm.response.json().a).to.not.equal("x")',
    "pm.expect(pm.response.json().a).to.equal(expected)",
    'pm.expect(pm.response.json().a).to.be.a("function")',
    "pm.expect(pm.response.json()).to.have.property(key)",
    'pm.expect(pm.response.json()).to.have.property("a", expected)',
    'pm.expect(pm.response.json()).to.have.keys("a", "b")',
    "pm.expect(pm.response.json()).to.include.keys(1)",
    'pm.expect(pm.response.json().a).to.have.lengthOf("3")',
    'pm.expect(pm.response.json().a).to.be.above("3")',
    "pm.expect(pm.response.json().a).to.be.oneOf(list)",
    "pm.expect(pm.response.json().a).to.match(/x/)",
    "pm.expect(other.a).to.equal(1)",
  ])("%s", (code) => {
    const result = inTest(code);
    expect(result).toMatchObject({ checks: [], converted: 0, kept: 1 });
    expect(result.notes[0]!.text).toContain(code);
  });

  it.each([
    'tests["x"] = responseBody.has(word);',
    'tests["x"] = responseCode.code > 199;',
    'tests["x"] = responseTime > 5;',
    'var d = JSON.parse(responseBody);\ntests["x"] = d.items.length > 2;',
    'var d = JSON.parse(responseBody);\ntests["x"] = d.name > "a";',
    'var d = JSON.parse(responseBody);\ntests["x"] = d.total >= 2;',
    'tests["x"] = somethingElse;',
    'tests["x"] = tv4.validate(other, schema);',
  ])("the old style: %s", (code) => {
    expect(convert(code)).toMatchObject({ checks: [], converted: 0, kept: 1 });
  });

  it("scripts for another moment, and ones without code, say nothing", () => {
    expect(
      convertTestScripts([
        { listen: "prerequest", script: { exec: ["pm.response.to.be.ok"] } },
        { listen: "test" },
      ] as PostmanEvent[])
    ).toMatchObject({ checks: [], notes: [], kept: 0 });
  });

  it("a comment that never ends and a name that is no text", () => {
    expect(convert("/* open").notes).toEqual([]);
    expect(convert("// one line").notes).toEqual([]);
    expect(convert("pm.environment.set(name, 1);").stored).toEqual([]);
  });
});
