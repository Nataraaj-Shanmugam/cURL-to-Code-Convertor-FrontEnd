import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { listPlaces } from "@/lib/design/places";
import { EMPTY_TABLE, expandCases, rowKey, showValue, type CaseContext } from "@/lib/design/cases";
import type { CaseRow, CaseRule, CaseTable, CaseValue, Place } from "@/types/design";

const json = (value: unknown): CaseValue => ({ json: JSON.stringify(value) });
const good = (...values: unknown[]) => values.map((v) => ({ value: json(v) }));

const CURL = `curl -X POST 'https://api.example.com/v1/accounts?limit=5' -H 'Authorization: Bearer abc' -H 'Content-Type: application/json' -d '{"country":"IN","accountType":"SAVINGS","currency":"INR","limits":{"daily":10.10},"contact":{"email":"a@b.co"}}'`;

function context(curl = CURL): CaseContext {
  return {
    places: listPlaces(parseCurl(curl)),
    status: [201],
    badValueStatus: [400, 422],
  };
}

const three: CaseTable = {
  ...EMPTY_TABLE,
  fields: [
    { place: "/country", good: good("US", "GB"), bad: [] },
    { place: "/accountType", good: good("CURRENT"), bad: [] },
    { place: "/currency", good: good("USD", "GBP"), bad: [] },
  ],
};

const valueAt = (row: CaseRow, place: Place, own: string): string =>
  row.set.find((s) => s.place === place)
    ? JSON.stringify(row.set.find((s) => s.place === place)!.value)
    : own;

/** Checks written apart from the engine: every allowed pair is in some row, and no row breaks a rule. */
function missingPairs(
  rows: CaseRow[],
  columns: Array<{ place: Place; values: string[] }>,
  allowed: (pick: Map<Place, string>) => boolean
): string[] {
  const missing: string[] = [];
  for (let i = 0; i < columns.length; i++)
    for (let j = i + 1; j < columns.length; j++)
      for (const a of columns[i]!.values)
        for (const b of columns[j]!.values) {
          const x = columns[i]!;
          const y = columns[j]!;
          if (
            allowed(
              new Map([
                [x.place, a],
                [y.place, b],
              ])
            ) &&
            !rows.some(
              (r) =>
                valueAt(r, x.place, x.values[0]!) === a && valueAt(r, y.place, y.values[0]!) === b
            )
          )
            missing.push(`${x.place}=${a} ${y.place}=${b}`);
        }
  return missing;
}

describe("combining values that should work", () => {
  it("shows the count of each way, and uses each value once by default", () => {
    const out = expandCases(three, context());
    expect(out.counts).toEqual({ each: 3, pairs: 9, all: 18 });
    expect(out.accepted.map((r) => r.name)).toEqual([
      "as in the request",
      "country=US, accountType=CURRENT, currency=USD",
      "country=GB, currency=GBP",
    ]);
    expect(out.problem).toBeNull();
  });

  it("covers every pair", () => {
    const out = expandCases({ ...three, combine: "pairs" }, context());
    const columns = three.fields.map((f) => ({
      place: f.place,
      values: ["own", ...f.good.map((g) => JSON.stringify(g.value))],
    }));
    expect(missingPairs(out.accepted, columns, () => true)).toEqual([]);
    expect(out.accepted).toHaveLength(9);
  });

  it("keeps rules, names what they make impossible, and adds a row that breaks one when asked", () => {
    const rules: CaseRule[] = [
      {
        id: "r1",
        kind: "then",
        when: { place: "/country", test: { op: "is", value: json("IN") } },
        then: { place: "/currency", test: { op: "is", value: json("INR") } },
      },
      {
        id: "r2",
        kind: "then",
        when: { place: "/currency", test: { op: "is", value: json("USD") } },
        then: { place: "/country", test: { op: "is", value: json("CA") } },
        breakIt: true,
      },
    ];
    const out = expandCases({ ...three, rules, combine: "all" }, context());
    for (const row of out.accepted) {
      const country = valueAt(row, "/country", "IN");
      const currency = valueAt(row, "/currency", "INR");
      if (country === "IN") expect(currency).toBe("INR");
      expect(currency).not.toContain("USD");
    }
    expect(out.impossible).toEqual([{ place: "/currency", value: json("USD"), rule: 1 }]);
    expect(out.rejected).toEqual([
      {
        id: "bad:rule:r2",
        name: "currency=USD",
        set: [{ place: "/currency", value: json("USD") }],
      },
    ]);
  });

  it("covers every pair the rules allow, for 30 fields with 4 values, in time to type", () => {
    const body = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}`, "v0"]));
    const curl = `curl 'https://a.example.com/x' -H 'Content-Type: application/json' -d '${JSON.stringify(body)}'`;
    const rules: CaseRule[] = Array.from({ length: 5 }, (_, i) => ({
      id: `r${i}`,
      kind: i % 2 ? "never" : "then",
      when: { place: `/f${i}`, test: { op: "is", value: json("v1") } },
      then: { place: `/f${i + 1}`, test: { op: "is", value: json("v2") } },
    }));
    const table: CaseTable = {
      ...EMPTY_TABLE,
      combine: "pairs",
      rules,
      fields: Object.keys(body).map((k) => ({
        place: `/${k}`,
        good: good("v1", "v2", "v3"),
        bad: [],
      })),
    };
    const started = performance.now();
    const out = expandCases(table, context(curl));
    const took = performance.now() - started;
    const columns = table.fields.map((f) => ({
      place: f.place,
      values: ["v0", "v1", "v2", "v3"].map((v) => (v === "v0" ? "v0" : JSON.stringify(json(v)))),
    }));
    const text = (v: string) => JSON.stringify(json(v));
    const breaks = (pick: Map<Place, string>) =>
      rules.some((r, i) => {
        const a = pick.get(r.when.place);
        const b = pick.get(r.then.place);
        return a === text("v1") && b !== undefined && (b === text("v2")) === (i % 2 === 1);
      });
    const forced = (pick: Map<Place, string>) => {
      // f0=v1 needs f1=v2, f2=v1 needs f3=v2, f4=v1 needs f5=v2; f1=v1 forbids f2=v2, f3=v1 forbids f4=v2.
      const whole = new Map(pick);
      for (const [a, b] of [
        [0, 1],
        [2, 3],
        [4, 5],
      ])
        if (whole.get(`/f${a}`) === text("v1")) {
          if ((whole.get(`/f${b}`) ?? text("v2")) !== text("v2")) return false;
          whole.set(`/f${b}`, text("v2"));
        }
      return !breaks(whole);
    };
    expect(missingPairs(out.accepted, columns, forced)).toEqual([]);
    for (const row of out.accepted)
      expect(breaks(new Map(columns.map((c) => [c.place, valueAt(row, c.place, "v0")])))).toBe(
        false
      );
    expect(out.accepted.length).toBeLessThan(60);
    expect(took).toBeLessThan(3000);
  });

  it("stops at 500 rows and offers the smaller ways", () => {
    const fields = three.fields.map((f) => ({
      ...f,
      good: good(...Array.from({ length: 9 }, (_, i) => `x${i}`)),
    }));
    const out = expandCases({ ...three, fields, combine: "all" }, context());
    expect(out.counts.all).toBe(1000);
    expect(out.problem).toContain("500 is the most");
    expect(out.problem).toContain('"Every pair" gives');
  });

  it("refuses every pair for a field with more than 10 values", () => {
    const fields = [
      { place: "/country", good: good(...Array.from({ length: 11 }, (_, i) => `x${i}`)), bad: [] },
      three.fields[1]!,
    ];
    expect(expandCases({ ...three, fields, combine: "pairs" }, context()).problem).toContain(
      '"country" has 12 values'
    );
  });
});

describe("values that should be rejected", () => {
  const field = {
    place: "/country",
    required: "user" as const,
    good: [],
    bad: [
      { value: json("ZZ") },
      { value: { repeat: "a", count: 300 }, label: "too long", expected: [413] },
    ],
  };

  it("adds not sent and null for a required field, and one row per bad value", () => {
    const out = expandCases({ ...EMPTY_TABLE, fields: [field] }, context());
    expect(out.rejected.map((r) => [r.name, r.expected])).toEqual([
      ["country not sent", undefined],
      ["country null", undefined],
      ["country=ZZ", undefined],
      ["country too long", [413]],
    ]);
    expect(out.accepted.map((r) => r.name)).toEqual(["as in the request"]);
  });

  it("leaves null out where the spec allows it, and never leaves out a path value", () => {
    const out = expandCases(
      {
        ...EMPTY_TABLE,
        fields: [field, { place: "path id", required: "user", good: [], bad: [] }],
      },
      {
        ...context(),
        nullable: new Set(["/country"]),
        places: [
          ...context().places,
          {
            place: "path id",
            kind: "path",
            label: "id",
            parent: "",
            type: "text",
            json: '"1"',
            secret: false,
            alwaysSent: "x",
          },
        ],
      }
    );
    expect(out.rejected.map((r) => r.name)).toEqual([
      "country not sent",
      "country=ZZ",
      "country too long",
    ]);
  });

  it("adds access rows that leave out, falsify or replace the credentials", () => {
    const out = expandCases(
      {
        ...EMPTY_TABLE,
        access: {
          none: { expected: [401] },
          wrong: { expected: [401] },
          other: { expected: [403], env: "OTHER_USER_TOKEN" },
        },
        unknownIds: [{ place: "path id", value: "999", expected: [404] }],
      },
      {
        ...context(),
        credentials: [
          { place: "header Authorization", wrong: "Bearer not-a-valid-token", before: "Bearer " },
        ],
      }
    );
    expect(out.rejected.map((r) => [r.name, r.set[0]!.value, r.expected])).toEqual([
      ["id that doesn't exist", json("999"), [404]],
      ["no credentials", { absent: true }, [401]],
      ["wrong credentials", json("Bearer not-a-valid-token"), [401]],
      ["another user", { secret: "OTHER_USER_TOKEN", before: "Bearer " }, [403]],
    ]);
  });
});

describe("rows by hand", () => {
  it("puts pinned rows first, counts them, and keeps deleted rows deleted", () => {
    const pinned = {
      id: "p1",
      group: "good" as const,
      name: "my row",
      set: [{ place: "/country", value: json("US") }],
    };
    const gone = rowKey("good", []);
    const out = expandCases({ ...three, pinned: [pinned], deleted: [gone] }, context());
    expect(out.accepted[0]).toEqual({ id: "p1", name: "my row", set: pinned.set });
    expect(out.accepted.map((r) => r.name)).not.toContain("as in the request");
    expect(out.counts.each).toBe(1 + 2 + 1);
  });

  it("says why when no row is left", () => {
    const rules: CaseRule[] = [
      {
        id: "r",
        kind: "never",
        when: { place: "/country", test: { op: "is", value: json("IN") } },
        then: { place: "/currency", test: { op: "is", value: json("INR") } },
      },
    ];
    expect(expandCases({ ...EMPTY_TABLE, rules }, context()).problem).toContain("Rule 1 rules out");
    expect(
      expandCases({ ...EMPTY_TABLE, deleted: [rowKey("good", [])] }, context()).problem
    ).toContain("was deleted");
  });
});

describe("names", () => {
  it("are unique, at most 60 characters, and tell same-named fields apart", () => {
    const fields = [
      {
        place: "/contact/email",
        good: [],
        bad: [{ value: json("x".repeat(90)) }, { value: json("x".repeat(91)) }],
      },
      { place: "header email", good: [], bad: [{ value: json("") }] },
    ];
    const names = expandCases({ ...EMPTY_TABLE, fields }, context()).rejected.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n) => n.length <= 60)).toBe(true);
    expect(names[0]).toMatch(/^contact\.email=/);
    expect(names[2]).toBe('email (header)=""');
  });

  it("show a value's type and never a secret", () => {
    expect(showValue(json("123"))).toBe('"123"');
    expect(showValue(json(123))).toBe("123");
    expect(showValue(json("hunter2"), true)).toBe("another value");
    expect(showValue({ secret: "OTHER" })).toBe("$OTHER");
    expect(showValue({ repeat: "a", count: 500 })).toBe("500 × a");
    expect(showValue({ file: "certs/other.pdf" })).toBe("other.pdf");
  });
});
