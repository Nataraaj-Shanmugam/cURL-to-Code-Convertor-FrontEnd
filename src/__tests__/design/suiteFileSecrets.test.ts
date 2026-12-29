import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { EMPTY_TABLE } from "@/lib/design/cases";
import { emptySuite } from "@/lib/design/defaults";
import { cellValue, matchColumns, readTable, withRows } from "@/lib/design/csv";
import { listPlaces } from "@/lib/design/places";
import { ruleValues, suggestValues } from "@/lib/design/suggest";
import { readSuiteFile, writeSuiteFile } from "@/lib/design/suiteFile";
import type { FieldRule } from "@/types/design";

const file = (curl: string) =>
  writeSuiteFile(
    [{ id: "a", name: "a", originalCurl: curl, parsed: parseCurl(curl) }],
    emptySuite("s")
  );

describe("sign-ins in a saved suite", () => {
  it.each([
    ["curl https://a.io -x http://bob:live-pw-1@proxy.io:8080", "bob"],
    ["curl https://a.io -x http://bob@proxy.io:8080", "bob"],
    ["curl https://a.io -x http://proxy.io:8080 -U bob:live-pw-1", "bob"],
    ["curl https://a.io -x http://proxy.io:8080 -U bob", "bob"],
    [
      "curl https://a.io --cert client.pem --key keys/client.key --pass live-pw-1",
      "keys/client.key",
    ],
    ["curl https://a.io -u bob:live-pw-1", "bob"],
  ])("%s keeps the name and not the password", (curl, kept) => {
    const text = file(curl);
    expect(text).toContain(kept);
    expect(text).not.toContain("live-pw-1");
    expect("content" in readSuiteFile(text)).toBe(true);
  });

  it("a user name that is itself a key goes too", () => {
    const key = "sk_live_made_up_1";
    expect(file(`curl https://a.io -u ${key}:`)).not.toContain(key);
  });

  it("a file that is damaged or from elsewhere says what is wrong with it", () => {
    const problem = (text: string) => {
      const read = readSuiteFile(text);
      return "problem" in read ? read.problem : "";
    };
    const good = file("curl https://a.io/x");
    expect(problem(good.replace('"method"', '"methodd"'))).toMatch(/Request 1.*no method/);
    expect(problem("{")).not.toBe("");
    const other = JSON.parse(good) as { requests: unknown[]; suite?: unknown; name?: unknown };
    expect(problem(JSON.stringify({ ...other, requests: ["x"] }))).toMatch(/Request 1/);
    const read = readSuiteFile(JSON.stringify({ ...other, name: 7, suite: "?" }));
    expect("content" in read && read.content.suite.flows).toEqual([]);
  });
});

const info = (curl: string, place: string) =>
  listPlaces(parseCurl(curl)).find((p) => p.place === place)!;
const body = (json: string) => `curl https://a.io -H "Content-Type: application/json" -d '${json}'`;

describe("a column's cell as a value", () => {
  it("in a body it is JSON when the field is; elsewhere it is text", () => {
    const request = `curl "https://a.io?n=1" -H "Content-Type: application/json" -d '{"n":1.50,"s":"x","l":[1],"b":true}'`;
    expect(cellValue("2.50", info(request, "/n"))).toEqual({ json: "2.50" });
    expect(cellValue("lots", info(request, "/n"))).toEqual({ json: '"lots"' });
    expect(cellValue("5", info(request, "/s"))).toEqual({ json: '"5"' });
    expect(cellValue("[2, 3]", info(request, "/l"))).toEqual({ json: "[2, 3]" });
    expect(cellValue("5", info(request, "query n"))).toEqual({ json: '"5"' });
    expect(cellValue("5", info(request, "query n"), true)).toEqual({ json: '"5"' });
    expect(cellValue('"x"', info(request, "/s"), true)).toEqual({ json: '"x"' });
    const upload = "curl https://a.io -F doc=@a.pdf";
    expect(cellValue("b.pdf", info(upload, "part doc"))).toEqual({ file: "b.pdf" });
  });

  it("the same rows read twice stay the same rows", () => {
    const places = listPlaces(parseCurl(body('{"country":"IN"}')));
    const data = readTable(
      '[{"country":"US","name":"us"},{"country":"XX","name":"xx","status":400}]'
    );
    if ("problem" in data) throw new Error(data.problem);
    const uses = matchColumns(data.columns, places);
    const once = withRows(EMPTY_TABLE, data, uses, places, [201]);
    expect(once.pinned.map((r) => r.group)).toEqual(["good", "bad"]);
    expect(withRows(once, data, uses, places, [201]).pinned).toEqual(once.pinned);
  });
});

describe("values suggested for a field", () => {
  it.each([
    ['{"v":true}', "/v", "false"],
    ['{"v":[1]}', "/v", "[1,1]"],
    ['{"v":"2026-01-31"}', "/v", ""],
    ['{"v":""}', "/v", ""],
  ])("%s", (json, place, wanted) => {
    const values = suggestValues(info(body(json), place)).map((s) => JSON.stringify(s));
    expect(values.length).toBeGreaterThan(0);
    if (wanted) expect(values.join()).toContain(wanted);
  });

  it.each<[string, FieldRule, RegExp]>([
    ['{"v":5}', { place: "/v", type: "integer", min: "1", max: "9" }, /10/],
    ['{"v":1.25}', { place: "/v", type: "number", min: "0.01" }, /0\.0/],
    ['{"v":[1]}', { place: "/v", type: "array", minItems: 1, maxItems: 2 }, /\[\]/],
    ['{"v":"ab"}', { place: "/v", type: "string", minLength: 2, maxLength: 3 }, /\\"a\\"/],
    ['{"v":"12"}', { place: "/v", type: "string", minLength: 2, maxLength: 3 }, /\\"1\\"/],
    ['{"v":"AB-1"}', { place: "/v", type: "string", pattern: "^[A-Z]{2}-\\d$" }, /./],
    ['{"v":"x"}', { place: "/v", type: "string", format: "uuid" }, /./],
  ])("from the spec's rule: %s", (json, rule, wanted) => {
    const made = ruleValues(rule, info(body(json), "/v"));
    expect(made.bad.length).toBeGreaterThan(0);
    expect(JSON.stringify(made.bad)).toMatch(wanted);
  });
});
