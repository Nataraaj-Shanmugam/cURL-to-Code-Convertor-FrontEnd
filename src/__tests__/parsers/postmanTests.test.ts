import { describe, expect, it } from "vitest";
import { convertTestScripts, readLiteral, readPreRequest } from "@/lib/parsers/postmanTests";
import { convertImport, environmentColumn, envSlug } from "@/lib/parsers/importRequests";
import type { PostmanCollection, PostmanEvent } from "@/types/import";

const script = (code: string, listen = "test"): PostmanEvent =>
  ({ listen, script: { exec: code.split("\n") } }) as PostmanEvent;
const convert = (code: string) => convertTestScripts([script(code)]);
const inTest = (body: string) => convert(`pm.test("t", function () {\n${body}\n});`);
const checksOf = (body: string) => inTest(body).checks;

describe("Postman checks become checks", () => {
  it.each([
    ["pm.response.to.have.status(201)", [201]],
    ['pm.response.to.have.status("Created")', [201]],
    ["pm.response.to.be.ok", [200]],
    ["pm.expect(pm.response.code).to.equal(204)", [204]],
    ["pm.expect(pm.response.code).to.be.oneOf([200, 201])", [200, 201]],
    ["pm.expect(responseCode.code).to.eql(202)", [202]],
  ])("status: %s", (code, status) => {
    expect(inTest(code)).toMatchObject({ status, converted: 1, kept: 0 });
  });

  it.each([
    ["pm.response.to.be.json", { kind: "header", name: "Content-Type", value: "application/json" }],
    ['pm.response.to.have.header("X-A", "1")', { kind: "header", name: "X-A", value: "1" }],
    [
      'pm.expect(pm.response.headers.get("Content-Type")).to.include("json")',
      { kind: "header", name: "Content-Type", value: "json" },
    ],
    ['pm.response.to.have.jsonBody("data.id")', { kind: "there", path: "/data/id" }],
    [
      'pm.response.to.have.jsonBody("data.id", 7)',
      { kind: "equals", path: "/data/id", value: "7" },
    ],
    ["pm.expect(pm.response.responseTime).to.be.below(500)", { kind: "time", ms: 500 }],
    ['pm.expect(pm.response.text()).to.include("hello")', { kind: "contains", text: "hello" }],
    [
      'pm.expect(pm.response.json().items[0]["na.me"]).to.eql("x")',
      { kind: "equals", path: "/items/0/na.me", value: '"x"' },
    ],
    [
      "pm.expect(pm.response.json().items.length).to.equal(3)",
      { kind: "length", path: "/items", value: 3 },
    ],
    [
      "pm.expect(pm.response.json().items).to.have.lengthOf(3)",
      { kind: "length", path: "/items", value: 3 },
    ],
    ["pm.expect(pm.response.json().ok).to.be.true", { kind: "equals", path: "/ok", value: "true" }],
    ["pm.expect(pm.response.json().ok).to.exist", { kind: "there", path: "/ok" }],
    ["pm.expect(pm.response.json().ok).to.not.be.undefined", { kind: "there", path: "/ok" }],
    [
      'pm.expect(pm.response.json().id).to.be.a("string")',
      { kind: "type", path: "/id", type: "text" },
    ],
    [
      'pm.expect(pm.response.json().list).to.be.an("array")',
      { kind: "type", path: "/list", type: "list" },
    ],
    ['pm.expect(pm.response.json()).to.have.property("id")', { kind: "there", path: "/id" }],
    [
      'pm.expect(pm.response.json()).to.have.property("id", 5)',
      { kind: "equals", path: "/id", value: "5" },
    ],
    ["pm.expect(pm.response.json().n).to.be.above(1)", { kind: "above", path: "/n", value: "1" }],
    ["pm.expect(pm.response.json().n).to.be.lt(9)", { kind: "below", path: "/n", value: "9" }],
    [
      'pm.expect(pm.response.json().c).to.be.oneOf(["A", "B"])',
      { kind: "oneOf", path: "/c", values: ['"A"', '"B"'] },
    ],
  ])("%s", (code, check) => {
    expect(checksOf(code)).toEqual([check]);
  });

  it("follows names, and whole tests written as arrows", () => {
    const out = convert(`
const jsonData = pm.response.json();
const wanted = "Asha";
pm.test("name", () => { const user = jsonData.user; pm.expect(user.name).to.eql(wanted); });
pm.test('short', () => pm.expect(jsonData.id).to.eql(1));
pm.test("keys", function () { pm.expect(jsonData.user).to.have.all.keys("id", "name") });`);
    expect(out.converted).toBe(2);
    expect(out.checks).toContainEqual({ kind: "equals", path: "/user/name", value: '"Asha"' });
    expect(out.checks).toContainEqual({ kind: "equals", path: "/id", value: "1" });
    // "all.keys" says there are no others either, which no check does.
    expect(out.notes.map((n) => n.title)).toEqual(["keys"]);
  });

  it("reads the old style", () => {
    const out = convert(`
var data = JSON.parse(responseBody);
tests["ok"] = responseCode.code === 200;
tests["fast"] = responseTime < 300;
tests["body"] = responseBody.has("done");
tests["id"] = data.id === 5;
tests["many"] = data.items.length === 2;
tests["more"] = data.total > 10;
tests["odd"] = data.total % 2 === 1;`);
    expect(out).toMatchObject({ converted: 6, kept: 1, status: [200] });
    expect(out.checks).toEqual([
      { kind: "time", ms: 300 },
      { kind: "contains", text: "done" },
      { kind: "equals", path: "/id", value: "5" },
      { kind: "length", path: "/items", value: 2 },
      { kind: "above", path: "/total", value: "10" },
    ]);
  });

  it("takes a schema, and values stored for later requests", () => {
    const out = convert(`
const schema = { type: 'object', required: ["id"], /* note */ properties: { id: { type: "integer" }, }, };
pm.test("schema", () => { pm.response.to.have.jsonSchema(schema); });
pm.environment.set("token", pm.response.json().data.token);
pm.collectionVariables.set("trace", pm.response.headers.get("X-Trace"));
postman.setEnvironmentVariable("sid", pm.cookies.get("SID"));`);
    expect(out.schema).toEqual({
      type: "object",
      required: ["id"],
      properties: { id: { type: "integer" } },
    });
    expect(out.stored).toEqual([
      { name: "token", source: { kind: "body", path: "/data/token" } },
      { name: "trace", source: { kind: "header", name: "X-Trace" } },
      { name: "sid", source: { kind: "cookie", name: "SID" } },
    ]);
  });
});

describe("what a script does beyond that stays as a comment", () => {
  it("a test is converted whole or kept whole", () => {
    const out = inTest(
      "pm.response.to.have.status(200);\n_.each(pm.response.json(), (x) => pm.expect(x.id).to.exist);"
    );
    expect(out).toMatchObject({ checks: [], status: null, converted: 0, kept: 1 });
    expect(out.notes[0]!.text).toContain("_.each");
  });

  it("a skipped test, a loop, and a condition with checks inside it", () => {
    const out = convert(`
pm.test.skip("later", () => { pm.response.to.be.ok; });
for (const x of pm.response.json()) { pm.test("each", () => pm.expect(x).to.exist); }
if (pm.response.code === 200) { tests["a"] = true; tests["b"] = true }
console.log("no comment for this");
doSomething();`);
    expect(out).toMatchObject({ converted: 0, kept: 4 });
    expect(out.notes[0]!.title).toBe("later (skipped in Postman)");
    expect(out.notes).toHaveLength(4);
  });

  it("strings, comments and patterns with brackets in them don't confuse the reader", () => {
    const out = convert(`
// pm.test("not a test }", () => {
pm.test("a } in a \\"name\\"", () => {
  /* } */
  pm.expect(pm.response.json().x).to.eql("}"); // {
});
pm.test("pattern", () => { pm.expect(pm.response.json().x).to.match(/[}/]{2}/); });`);
    expect(out.checks).toEqual([{ kind: "equals", path: "/x", value: '"}"' }]);
    expect(out.notes).toHaveLength(1);
  });

  it("keeps no secret of the script", () => {
    const out = convert(
      `foo("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijk");`
    );
    expect(out.notes[0]!.text).not.toContain("eyJzdWIiOiIxIn0");
  });

  it("code that isn't valid ends as a comment, never as an error", () => {
    for (const code of [
      "pm.test('x', () => {",
      "pm.expect(",
      "tests['a'] =",
      "}}}",
      "'",
      "pm.test(",
    ])
      expect(() => convert(code)).not.toThrow();
  });

  it("reads literals and nothing else", () => {
    expect(readLiteral("{a: [1, 'x\\n', true, null,], \"b\": -1.5e3}")).toEqual({
      value: { a: [1, "x\n", true, null], b: -1500 },
    });
    expect(readLiteral("`plain`")).toEqual({ value: "plain" });
    for (const code of ["`${x}`", "x", "{a}", "[1 2]", "{a:1", "1 + 1", "{[a]: 1}", ""])
      expect(readLiteral(code)).toBeUndefined();
  });
});

describe("scripts that run before the request", () => {
  it("are kept as a note, and a signature names what it makes", () => {
    const out = readPreRequest([
      script(
        `const s = CryptoJS.HmacSHA256(body, key);\npm.environment.set("signature", s);\npm.request.headers.add({ key: "X-Sign", value: s });`,
        "prerequest"
      ),
    ]);
    expect(out.signs).toEqual(["signature", "X-Sign"]);
    expect(out.notes).toHaveLength(1);
    expect(
      readPreRequest([script('pm.environment.set("now", Date.now())', "prerequest")]).signs
    ).toEqual([]);
    expect(readPreRequest([])).toEqual({ signs: [], notes: [] });
  });
});

describe("a collection with its scripts and environment", () => {
  const collection = {
    info: {
      name: "c",
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    event: [script('pm.test("json", () => { pm.response.to.be.json; });')],
    item: [
      {
        name: "Folder",
        event: [script('pm.test("odd", () => { something(); });')],
        item: [
          {
            name: "Create",
            event: [script('pm.test("made", () => { pm.response.to.have.status(201); });')],
            request: { method: "POST", url: "{{base}}/things", header: [] },
          },
        ],
      },
    ],
  } as unknown as PostmanCollection;

  it("gives a request the checks of its collection and folder too, and counts them", () => {
    const out = convertImport("postman", collection, null);
    expect(out.checks).toEqual({ converted: 2, kept: 1 });
    expect(out.requests[0]!.checks).toEqual({ converted: 2, kept: 1 });
    expect(JSON.stringify(out.requests[0]!.design)).toContain("201");
  });

  it("makes a column of the environment, with no secret in it", () => {
    const env = {
      name: "QA (new)",
      values: [
        { key: "base", value: "https://qa.a.io", enabled: true },
        { key: "apiToken", value: "t-secret-1", enabled: true },
        { key: "empty", value: "", enabled: true },
      ],
    };
    const column = environmentColumn(env as never)!;
    expect(column.name).toBe("qa-new");
    expect(Object.values(column.values)).toEqual(["https://qa.a.io"]);
    expect(environmentColumn(null)).toBeNull();
    expect(environmentColumn({ name: "x", values: [] } as never)).toBeNull();
    expect(envSlug("???")).toBe("default");
  });

  it("knows nothing of a format it can't read", () => {
    expect(convertImport("unknown", {} as never, null).requests).toEqual([]);
  });
});
