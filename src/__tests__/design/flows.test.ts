import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { findLinks, flowIssues, looksLikeSignIn } from "@/lib/design/flows";
import {
  followEdit,
  parkMissing,
  renameInFlow,
  renamePlace,
  renames,
  touches,
} from "@/lib/design/moves";
import { listPlaces } from "@/lib/design/places";
import { applyComparison, compareSuites, describeField } from "@/lib/design/compare";
import { emptySuite } from "@/lib/design/defaults";
import { dropFromFlows, freeName } from "@/lib/hooks/useWorkspace";
import type { BatchItem } from "@/types/batch";
import type { Flow, TestDesign } from "@/types/design";

const item = (id: string, curl: string, design?: TestDesign): BatchItem => ({
  id,
  name: id,
  originalCurl: curl,
  parsed: { ...parseCurl(curl), ...(design && { test_design: design }) },
});
const LOGIN = item(
  "login",
  `curl -X POST https://a.io/oauth/token -d 'username=asha&password=pw-1234'`
);
const CREATE = item(
  "create",
  `curl -X POST https://a.io/orders -H 'Authorization: Bearer tok-99999' -H 'Content-Type: application/json' -d '{"sku":"A1"}'`
);
const READ = item(
  "read",
  "curl https://a.io/orders/ord-88123 -H 'Authorization: Bearer tok-99999'",
  { pathValues: { orderId: "ord-88123" } }
);
READ.parsed.path_template = "/orders/{orderId}";
READ.parsed.path_parameters = ["orderId"];
const items = [LOGIN, CREATE, READ];
const flow = (patch: Partial<Flow> = {}): Flow => ({
  id: "f",
  name: "main",
  steps: [
    { id: "s1", item: "login", kind: "signIn" },
    { id: "s2", item: "create", kind: "step" },
    { id: "s3", item: "read", kind: "step" },
  ],
  links: [],
  ...patch,
});
const link = (patch = {}) => ({
  id: "l",
  name: "orderId",
  from: "s2",
  source: { kind: "body" as const, path: "/id" },
  uses: [{ step: "s3", place: "path orderId" }],
  ...patch,
});

describe("link offers", () => {
  const steps = items.map((i, n) => ({
    id: i.id,
    name: i.name,
    parsed: i.parsed,
    step: `s${n + 1}`,
  }));

  it("takes the shared token from the sign-in, with its place in the answer once that is known", () => {
    expect(looksLikeSignIn(LOGIN.parsed)).toBe(true);
    expect(looksLikeSignIn(READ.parsed)).toBe(false);
    const [guess] = findLinks(steps);
    expect(guess).toMatchObject({
      rank: 1,
      pathGuessed: true,
      link: { from: "s1", secret: true, name: "signInToken" },
    });
    expect(guess!.link.uses).toEqual([
      { step: "s2", place: "header Authorization", before: "Bearer " },
      { step: "s3", place: "header Authorization", before: "Bearer " },
    ]);
    const known = findLinks([
      { ...steps[0]!, answer: { values: [{ path: "/data/accessToken", text: "t" }], headers: [] } },
      ...steps.slice(1),
    ])[0]!;
    expect(known).toMatchObject({
      pathGuessed: false,
      link: { source: { path: "/data/accessToken" } },
    });
  });

  it("finds an ID of one answer in the address of a later request, never of an earlier one", () => {
    const answer = {
      values: [{ path: "/id", text: "ord-88123" }],
      headers: [["Location", "/orders/ord-88123"]] as Array<[string, string]>,
    };
    const offers = findLinks([steps[0]!, { ...steps[1]!, answer }, steps[2]!]);
    expect(offers.find((o) => o.rank === 2)?.link).toMatchObject({
      name: "orderId",
      from: "s2",
      source: { kind: "body", path: "/id" },
      uses: [{ step: "s3", place: "path orderId" }],
    });
    expect(
      findLinks([steps[0]!, steps[1]!, { ...steps[2]!, answer }]).filter((o) => o.rank > 1)
    ).toEqual([]);
  });

  it("finds the ID in an address that has no variable yet, and names it", () => {
    const plain = item("plain", "curl https://a.io/orders/88123/lines");
    const [offer] = findLinks([
      { ...steps[1]!, answer: { values: [{ path: "/id", text: "88123" }], headers: [] } },
      { id: "plain", name: "plain", parsed: plain.parsed, step: "s9" },
    ]);
    expect(offer).toMatchObject({
      rank: 2,
      parts: [{ item: "plain", index: 2, name: "orderId" }],
      link: { name: "orderId", uses: [{ step: "s9", place: "path orderId" }] },
    });
  });

  it("takes a session cookie of Set-Cookie", () => {
    const next = item("next", "curl https://a.io/x -b 'ref=session-12345'");
    const offers = findLinks([
      {
        ...steps[1]!,
        answer: { values: [], headers: [["Set-Cookie", "sid=session-12345; Path=/"]] },
      },
      { id: "next", name: "next", parsed: next.parsed, step: "s9" },
    ]);
    expect(offers[0]?.link.source).toEqual({ kind: "cookie", name: "sid" });
  });
});

describe("what keeps a flow from running", () => {
  const issues = (f: Flow) => flowIssues(f, items).map((i) => i.text);
  it("is nothing for a good flow", () => expect(issues(flow({ links: [link()] }))).toEqual([]));
  it("is a value taken from a later step", () => {
    expect(
      issues(flow({ links: [link({ from: "s3", uses: [{ step: "s2", place: "/sku" }] })] })).join()
    ).toMatch(/later|before|after/i);
  });
  it("is a place or a request that is gone", () => {
    expect(
      issues(flow({ links: [link({ uses: [{ step: "s3", place: "path nope" }] })] }))
    ).toHaveLength(1);
    expect(
      issues(flow({ steps: [...flow().steps, { id: "s4", item: "nobody", kind: "step" }] }))
    ).toHaveLength(1);
  });
  it("is data cases in two steps", () => {
    const cases: TestDesign["cases"] = {
      fields: [{ place: "/sku", good: [{ value: { json: '"B2"' } }], bad: [] }],
      combine: "each",
      rules: [],
      pinned: [],
      deleted: [],
    };
    const two = [
      LOGIN,
      { ...CREATE, parsed: { ...CREATE.parsed, test_design: { cases } } },
      {
        ...READ,
        parsed: {
          ...READ.parsed,
          test_design: {
            ...READ.parsed.test_design,
            cases: {
              ...cases,
              fields: [{ place: "path orderId", good: [{ value: { json: '"x"' } }], bad: [] }],
            },
          },
        },
      },
    ];
    expect(
      flowIssues(flow(), two)
        .map((i) => i.text)
        .join()
    ).toMatch(/Only one step can have data cases/);
  });
});

describe("a design follows the edits of its request", () => {
  const design: TestDesign = {
    sources: { "/contact/email": { kind: "unique", make: "email" } },
    secretNames: { "/contact/pin": "PIN" },
    secretRaw: ["/contact/pin"],
    checks: [{ id: "c", kind: "sent", path: "/email", place: "/contact/email" }],
    cases: {
      fields: [{ place: "/contact/email", good: [], bad: [{ value: { json: '""' } }] }],
      combine: "each",
      rules: [],
      pinned: [
        {
          id: "p",
          group: "good",
          name: "p",
          set: [{ place: "/contact/email", value: { json: '"x"' } }],
        },
      ],
      deleted: [],
    },
  };
  const parsed = (body: string) => ({
    ...parseCurl(`curl https://a.io -H 'Content-Type: application/json' -d '${body}'`),
    test_design: design,
  });
  const before = parsed('{"contact":{"email":"a@b.co","pin":1234},"n":1}');

  it("through the rename of a field or of what holds it", () => {
    const after = followEdit(before, parsed('{"person":{"email":"a@b.co","pin":1234},"n":1}'));
    const text = JSON.stringify(after.test_design);
    expect(text).not.toContain("/contact/");
    expect(after.test_design?.secretRaw).toEqual(["/person/pin"]);
    expect(renamePlace(design, "/contact/email", "/contact/mail").checks?.[0]).toMatchObject({
      place: "/contact/mail",
    });
    expect(renames(listPlaces(before), listPlaces(parsed('{"n":1}')))).toEqual([]);
  });

  it("puts aside what a removed field had, and takes it back with the field", () => {
    const without = followEdit(before, parsed('{"n":1}'));
    expect(without.test_design?.cases?.fields).toEqual([]);
    expect(without.test_design?.parked?.fields).toHaveLength(1);
    expect(without.test_design?.parked?.checks).toHaveLength(1);
    const back = followEdit(without, {
      ...before,
      test_design: without.test_design,
    });
    expect(back.test_design?.cases?.fields).toHaveLength(1);
    expect(back.test_design?.cases?.pinned).toHaveLength(1);
    expect(back.test_design?.checks).toHaveLength(1);
    expect(back.test_design?.parked).toBeUndefined();
    expect(parkMissing({ name: "x" }, new Set(["/a"]), new Set())).toEqual({ name: "x" });
  });

  it("counts what a field is part of", () => {
    expect(touches(design, "/contact/email")).toEqual({ cases: expect.any(Number), checks: 1 });
    expect(touches(undefined, "/x")).toEqual({ cases: 0, checks: 0 });
  });

  it("renames the place in the flow's links of that request only", () => {
    const f = flow({
      links: [
        link({
          uses: [
            { step: "s3", place: "/a/b" },
            { step: "s2", place: "/a/b" },
          ],
        }),
      ],
    });
    expect(renameInFlow(f, new Set(["s3"]), "/a", "/z").links[0]!.uses).toEqual([
      { step: "s3", place: "/z/b" },
      { step: "s2", place: "/a/b" },
    ]);
  });
});

describe("comparing with a new version", () => {
  const next = (name: string, curl: string) => ({
    name,
    parsed: parseCurl(curl),
    originalCurl: curl,
  });
  const V1 = (body: string) =>
    `curl -X POST https://a.io/v1/users -H 'Content-Type: application/json' -d '${body}'`;
  const V2 = (body: string) => V1(body).replace("/v1/", "/v2/");
  const own = item("Create user", V1('{"mail":"a@b.co","age":5,"old":"x"}'), {
    cases: {
      fields: [{ place: "/mail", good: [], bad: [{ value: { json: '""' } }] }],
      combine: "each",
      rules: [],
      pinned: [],
      deleted: [],
    },
  });
  const gone = item("Delete user", "curl -X DELETE https://a.io/v1/users/5");
  const incoming = [
    next("Create user", V2('{"email":"a@b.co","age":"5","city":"BLR"}')),
    next("List", "curl https://a.io/v2/cities"),
  ];
  const comparison = compareSuites([own, gone], incoming);

  it("sees the version, the renamed, new, gone and retyped fields, and requests that came and went", () => {
    expect(comparison.version).toEqual({ from: "v1", to: "v2" });
    const changed = comparison.changes.find((c) => c.kind === "changed")!;
    expect(changed).toMatchObject({ item: "Create user" });
    const words = changed.kind === "changed" ? changed.fields.map(describeField) : [];
    expect(words.join("\n")).toMatch(/mail is now email/);
    expect(words.join("\n")).toMatch(/age was a? ?number and is now text/);
    expect(words.join("\n")).toMatch(/old is gone/);
    expect(words.join("\n")).toMatch(/city is new/);
    expect(comparison.changes.map((c) => c.kind).sort()).toEqual(["added", "changed", "gone"]);
  });

  it("takes over what was accepted: cases move with the rename, a gone request is set aside with its cases", () => {
    const added = comparison.changes.findIndex((c) => c.kind === "added");
    const out = applyComparison([own, gone], emptySuite(), comparison, {
      update: new Map([["Create user", new Set(["/mail"])]]),
      add: new Set([added]),
      remove: new Set(["Delete user"]),
    });
    expect(out.items).toHaveLength(3);
    expect(out.items[0]!.parsed.endpoint).toBe("/v2/users");
    expect(out.items[0]!.parsed.test_design?.cases?.fields[0]?.place).toBe("/email");
    expect(out.items[1]!.parsed.test_design?.off).toBe(true);
    expect(out.items[2]!.name).toBe("List");
  });

  it("says when nothing matches, and when only sample values differ", () => {
    expect(compareSuites([own], [next("x", "curl https://other.io/zzz")]).different).toBe(true);
    const same = compareSuites(
      [own],
      [next("Create user", V1('{"mail":"z@z.co","age":5,"old":"x"}'))]
    );
    expect(same.changes.map((c) => c.kind)).toEqual(["values"]);
  });

  it("asks when several requests fit", () => {
    const two = [next("A", V1('{"mail":"1"}')), next("B", V1('{"mail":"2"}'))];
    expect(compareSuites([own], two).changes[0]).toMatchObject({
      kind: "doubt",
      options: [{ name: "A" }, { name: "B" }],
    });
  });
});

describe("requests that leave", () => {
  it("take their steps and links along, and an empty flow with them", () => {
    const suite = { ...emptySuite(), flows: [flow({ links: [link()] })] };
    const out = dropFromFlows(suite, new Set(["create"]));
    expect(out.flows[0]!.steps.map((s) => s.item)).toEqual(["login", "read"]);
    expect(out.flows[0]!.links).toEqual([]);
    expect(dropFromFlows(suite, new Set(["login", "create", "read"])).flows).toEqual([]);
    expect(dropFromFlows(suite, new Set(["other"]))).toBe(suite);
  });
  it("gives a copy the next free name", () => {
    expect(freeName("A", new Set(["A", "A (2)"]))).toBe("A (3)");
    expect(freeName("A (2)", new Set(["A", "A (2)"]))).toBe("A (3)");
    expect(freeName("B", new Set(["A"]))).toBe("B");
  });
});
