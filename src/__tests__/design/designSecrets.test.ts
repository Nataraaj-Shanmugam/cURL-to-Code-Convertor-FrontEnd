import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { EMPTY_TABLE, rowKey } from "@/lib/design/cases";
import { emptySuite } from "@/lib/design/defaults";
import { listPlaces } from "@/lib/design/places";
import { namePathPart, withSource } from "@/lib/design/sources";
import { readSuiteFile, writeSuiteFile } from "@/lib/design/suiteFile";
import { redactEntries } from "@/lib/utils/batchStorage";
import { redactBodyString } from "@/lib/utils/redaction";
import type { ParsedCurl } from "@/types/curl";
import type { CaseTable, Check, TestDesign } from "@/types/design";

const JSON_TYPE = `-H 'Content-Type: application/json'`;
const save = (parsed: ParsedCurl, name = "a") =>
  writeSuiteFile([{ id: "a", name, originalCurl: "", parsed }], emptySuite("s"));
const open = (text: string) => {
  const read = readSuiteFile(text);
  if ("problem" in read) throw new Error(read.problem);
  return read.content.items[0]!;
};
const designed = (parsed: ParsedCurl, design: Partial<TestDesign>): ParsedCurl => ({
  ...parsed,
  test_design: { ...parsed.test_design, ...design },
});

describe("a body without its secrets", () => {
  it("keeps every digit and the order of its fields", () => {
    const body =
      '{"b":10.00,"5":1,"1":12345678901234567890,"e":1e2,"password":12.50,"in":"{\\"token\\":\\"t\\",\\"x\\":1.0}"}';
    const found: string[] = [];
    expect(redactBodyString(body, { collect: (s) => found.push(s) })).toBe(
      '{"b":10.00,"5":1,"1":12345678901234567890,"e":1e2,"password":"[REDACTED]","in":"{\\"token\\":\\"[REDACTED]\\",\\"x\\":1.0}"}'
    );
    expect(found).toEqual(["12.50", "t"]);
    const saved = open(save(parseCurl(`curl https://a.io ${JSON_TYPE} -d '${body}'`)));
    expect(saved.parsed.data).toContain('"b":10.00');
    expect(saved.parsed.data).toContain("12345678901234567890");
  });
});

describe("a part of the address kept in a variable", () => {
  const secret = "u-7781-live";
  const parsed = withSource(
    namePathPart(parseCurl(`curl https://a.io/users/${secret}/orders`), 2, "userId"),
    "path userId",
    { kind: "secret", name: "USER_ID" }
  );

  it("is in no field of the saved file and in no copy kept by the browser", () => {
    const text = save(parsed, `GET /users/${secret}/orders`);
    expect(text).not.toContain(secret);
    expect(text).toContain("${USER_ID}");
    const [kept] = redactEntries([
      { id: "a", name: `GET /users/${secret}/orders`, originalCurl: "", parsed },
    ]);
    expect(JSON.stringify(kept)).not.toContain(secret);
    expect(kept!.name).toBe("GET /users/[REDACTED]/orders");
  });

  it("opens again as the same address with a value to be set", () => {
    const again = open(save(parsed)).parsed;
    expect(again.path_template).toBe("/users/{userId}/orders");
    expect(again.test_design?.pathValues).toEqual({ userId: "[REDACTED]" });
    expect(listPlaces(again).find((p) => p.place === "path userId")?.secret).toBe(true);
  });

  it("a short one goes out of the name by its place only", () => {
    const short = withSource(
      namePathPart(parseCurl("curl https://a.io/pin/42/v42"), 2, "pinId"),
      "path pinId",
      { kind: "secret", name: "PIN_ID" }
    );
    const [kept] = redactEntries([
      { id: "a", name: "GET /pin/42/v42", originalCurl: "", parsed: short },
    ]);
    expect(kept!.name).toBe("GET /pin/[REDACTED]/v42");
    expect(kept!.parsed.endpoint).toBe("/pin/[REDACTED]/v42");
  });
});

describe("secrets typed around a request", () => {
  const base = parseCurl(
    `curl https://a.io/x ${JSON_TYPE} -d '{"pin":1111,"code":"LIVE-code-1","country":"IN"}'`
  );
  const set = [{ place: "/pin", value: { json: "4821" } }];
  const table: CaseTable = {
    ...EMPTY_TABLE,
    fields: [
      {
        place: "/pin",
        good: [{ value: { json: "4821" } }],
        bad: [{ value: { json: '"wrong"' } }, { value: { json: "null" } }],
        dismissed: ['{"json":"9355"}'],
      },
      { place: "/code", good: [{ value: { json: '"LIVE-code-2"' } }], bad: [] },
    ],
    pinned: [{ id: rowKey("good", set), name: "pin=4821", group: "good", set }],
    deleted: [rowKey("bad", [{ place: "/pin", value: { json: "6677" } }]), "bad:rule:r1"],
  };

  it("values, names and the ids of deleted rows", () => {
    const checks: Check[] = [
      { id: "1", kind: "equals", path: "/pin", value: "4821" },
      { id: "2", kind: "header", name: "X-Api-Key", value: "LIVE-key-1" },
      { id: "3", kind: "xmlEquals", path: "/o/password", value: "LIVE-pw-1" },
      { id: "4", kind: "header", name: "X-Trace", value: "abc" },
    ];
    const text = save(
      designed(base, {
        cases: table,
        checks,
        sources: {
          "/pin": { kind: "secret", name: "PIN" },
          "/code": { kind: "secret", name: "CODE" },
        },
      })
    );
    for (const secret of ["4821", "9355", "6677", "1111", "LIVE"])
      expect(text).not.toContain(secret);
    for (const kept of ["wrong", "IN", "abc", "bad:rule:r1"]) expect(text).toContain(kept);
    expect("content" in readSuiteFile(text)).toBe(true);
  });

  it("a field that becomes a secret keeps its other values as a variable", () => {
    const next = withSource(designed(base, { cases: table }), "/pin", {
      kind: "secret",
      name: "PIN",
    }).test_design!.cases!;
    expect(next.fields[0]!.good).toEqual([{ value: { secret: "OTHER_PIN" } }]);
    expect(next.fields[0]!.bad).toEqual(table.fields[0]!.bad);
    expect(next.pinned[0]).toMatchObject({
      name: "",
      set: [{ place: "/pin", value: { secret: "OTHER_PIN" } }],
    });
  });
});
