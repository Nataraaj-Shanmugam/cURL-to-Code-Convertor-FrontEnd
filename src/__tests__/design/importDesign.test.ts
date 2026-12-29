import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { requestCredentials, cookiePairs } from "@/lib/design/credentials";
import { emptySuite } from "@/lib/design/defaults";
import {
  flowFromStored,
  hasFields,
  linkName,
  setPlace,
  settingName,
  withImportedDesign,
} from "@/lib/design/importDesign";
import { readCommands, splitCommands, withEnvironment } from "@/lib/design/incoming";
import { answerOf } from "@/lib/design/answers";
import type { ImportedRequest } from "@/types/import";

const json = (body: string, more = "") =>
  parseCurl(`curl https://a.io/x ${more} -H 'Content-Type: application/json' -d '${body}'`);

describe("placeholders of an import", () => {
  it("get the source that fits: new each run, a secret, a setting, or the user's own code", () => {
    const parsed = json(
      '{"id":"{{$guid}}","mail":"{{$randomEmail}}","region":"{{region}}","password":"{{pw}}","at":"{{orderId}}","text":"a {{b}} c"}',
      `-H 'Authorization: Bearer {{accessToken}}' -H 'X-Nonce: {{$randomInt}}' -H 'X-Sign: {{signature}}' -H 'X-Mac: abc' -b 'sid={{session}}'`
    );
    const out = withImportedDesign(parsed, { signs: ["signature", "X-Mac"] }, new Set(["orderId"]));
    expect(out.test_design?.sources).toEqual({
      "/id": { kind: "unique", make: "uuid" },
      "/mail": { kind: "unique", make: "email" },
      "/region": { kind: "setting", name: "REGION", required: true },
      "/password": { kind: "secret", name: "PW" },
      "header Authorization": { kind: "secret", name: "ACCESS_TOKEN" },
      "header X-Nonce": { kind: "unique", make: "digits", length: 3 },
      "header X-Sign": { kind: "custom" },
      "header X-Mac": { kind: "custom" },
      "cookie sid": { kind: "secret", name: "SESSION" },
    });
    expect(JSON.stringify(out.data)).not.toContain("$guid");
    expect(out.headers?.["X-Nonce"]).toBe("123");
  });

  it("nothing known about the request changes nothing", () => {
    const parsed = json('{"a":1}');
    expect(withImportedDesign(parsed, undefined)).toBe(parsed);
    expect(withImportedDesign(parsed, {})).toBe(parsed);
  });

  it("writes a value at any place", () => {
    const parsed = parseCurl("curl 'https://a.io/x?a=1&l=1&l=2' -H 'X-A: 1' -b 's=1' -F f=1");
    expect(setPlace(parsed, "query a", "2").query_params?.a).toBe("2");
    expect(setPlace(parsed, "query l", "2")).toBe(parsed);
    expect(setPlace(parsed, "header X-A", "2").headers?.["X-A"]).toBe("2");
    expect(setPlace(parsed, "cookie s", "2").cookies?.s).toBe("2");
    expect(setPlace(parsed, "part f", "2").form_data?.f).toBe("2");
    expect(setPlace(parsed, "path id", "2").test_design?.pathValues).toEqual({ id: "2" });
    expect(setPlace(parsed, "/a", "2")).toBe(parsed);
  });

  it("names", () => {
    expect(settingName("baseUrl")).toBe("BASE_URL");
    expect(settingName("2fa code")).toBe("VALUE_2FA_CODE");
    expect(linkName("order-ID x")).toBe("orderIDX");
    expect(linkName("2nd")).toBe("value2nd");
    expect(hasFields(json("{}"))).toBe(true);
    expect(hasFields(parseCurl("curl https://a.io -H 'Content-Type: text/plain' -d hello"))).toBe(
      false
    );
    expect(hasFields(parseCurl("curl https://a.io -F a=1"))).toBe(true);
  });
});

describe("a saved example becomes checks", () => {
  it("beside the script's own, which win; then it is dropped", () => {
    const out = withImportedDesign(json('{"country":"IN"}'), {
      checks: [{ kind: "type", path: "/id", type: "text" }],
      notes: [{ title: "n", text: "t" }],
      sample: {
        status: 201,
        headers: [["Content-Type", "application/json"]],
        body: '{"id":7,"country":"IN"}',
      },
    });
    const design = out.test_design!;
    expect(design.status).toEqual([201]);
    expect(design.notes).toHaveLength(1);
    expect(design.checks!.filter((c) => c.kind === "type" && c.path === "/id")).toHaveLength(1);
    expect(design.checks).toContainEqual(
      expect.objectContaining({ kind: "sent", path: "/country" })
    );
    expect(design.answer?.fields.map((f) => f.path)).toContain("/id");
    expect(design).not.toHaveProperty("sample");
  });

  it("an empty answer, and one that can't be read", () => {
    const empty = withImportedDesign(json("{}"), {
      sample: { status: 204, headers: [], body: "" },
    });
    expect(empty.test_design?.status).toEqual([204]);
    const broken = withImportedDesign(json("{}"), {
      status: [200],
      sample: { status: null, headers: [], body: "" },
    });
    expect(broken.test_design).toEqual({ status: [200] });
  });
});

describe("a flow from stored values", () => {
  it("links the request that stores with the ones that send, with the text around the value", () => {
    const items = [
      {
        id: "a",
        parsed: parseCurl(
          "curl -X POST https://a.io/oauth/token -d 'grant_type=password&password=x'"
        ),
        stored: [
          { name: "auth_token", source: { kind: "body" as const, path: "/token" } },
          { name: "never", source: { kind: "body" as const, path: "/n" } },
        ],
      },
      { id: "b", parsed: parseCurl("curl https://a.io/other") },
      {
        id: "c",
        parsed: parseCurl(
          "curl -X DELETE https://a.io/z -H 'Authorization: Bearer {{auth_token}}' -H 'X-T: {{a}}{{b}}'"
        ),
      },
    ];
    const flow = flowFromStored("main", items)!;
    expect(flow.steps.map((s) => [s.item, s.kind])).toEqual([
      ["a", "signIn"],
      ["c", "cleanUp"],
    ]);
    expect(flow.links).toHaveLength(1);
    expect(flow.links[0]).toMatchObject({
      name: "authToken",
      secret: true,
      uses: [{ step: flow.steps[1]!.id, place: "header Authorization", before: "Bearer " }],
    });
    expect(flowFromStored("x", items.slice(1))).toBeNull();
  });
});

describe("commands pasted together", () => {
  it("start at each curl, not inside quotes or on a continued line", () => {
    expect(
      splitCommands(
        "curl https://a.io/1 \\\n  -d 'x\ncurl https://no'\n\n$ curl https://a.io/2\ncurl https://a.io/3 --next https://a.io/4"
      )
    ).toHaveLength(4);
  });

  it("bring what the import knows, and name failures", () => {
    const from: ImportedRequest = {
      id: "1",
      name: "Create it",
      method: "POST",
      url: "https://a.io/x",
      curlCommand: "",
      design: {
        sample: { status: 200, headers: [], body: '{"id":"ord-77123"}' },
        stored: [{ name: "oid", source: { kind: "body", path: "/id" } }],
      },
    };
    const out = readCommands([
      { curl: "curl -X POST https://a.io/x", from },
      {
        curl: "curl https://a.io/x/1 -H 'X-O: {{oid}}'",
        from: { ...from, name: "GET /x/1", design: undefined },
      },
      { curl: "curl" },
    ]);
    expect(out.items.map((i) => i.parsed.test_design?.name)).toEqual(["Create it", undefined]);
    expect(out.flows).toHaveLength(1);
    expect(out.failures).toHaveLength(1);
    expect(answerOf(out.items[0]!.id!)?.values).toContainEqual({ path: "/id", text: "ord-77123" });
  });

  it("an environment fills the empty first column, joins one of its name, or stands beside", () => {
    const qa = { name: "qa", values: { A: "1" } };
    const first = withEnvironment(emptySuite(), qa);
    expect(first.environments).toEqual([qa]);
    const more = withEnvironment(first, { name: "qa", values: { B: "2" } });
    expect(more.environments).toEqual([{ name: "qa", values: { A: "1", B: "2" } }]);
    expect(withEnvironment(more, { name: "dev", values: {} }).environments).toHaveLength(2);
  });
});

describe("the credentials of a request", () => {
  const of = (curl: string) => requestCredentials(parseCurl(`curl https://a.io/x ${curl}`));
  it("are headers, sign-ins, keys in the address and session cookies", () => {
    expect(of("-H 'Authorization: Basic YTpi'").places[0]).toMatchObject({
      place: "header Authorization",
      before: "Basic ",
    });
    expect(of("--oauth2-bearer abc12345").places[0]).toMatchObject({ before: "Bearer " });
    expect(atob(of("-u asha:pw").places[0]!.wrong.slice(6))).toBe("asha:wrong-password");
    expect(atob(of("-u sk_live_1:").places[0]!.wrong.slice(6))).toBe("not-a-valid-key:");
    expect(of("--digest -u asha:pw")).toMatchObject({
      places: [],
      unlisted: [expect.stringMatching(/digest/)],
    });
    expect(of("--cert c.pem").unlisted).toEqual(["the client certificate"]);
    expect(
      requestCredentials(parseCurl("curl 'https://a.io/x?api_key=abc123'")).places[0]
    ).toMatchObject({ place: "query api_key" });
    expect(
      of("-H 'X-Api-Key: abc123' -b 'session=abcdef123456; theme=dark'").places.map((p) => p.place)
    ).toEqual(["header X-Api-Key", "cookie session"]);
    expect(cookiePairs(parseCurl("curl https://a.io -H 'Cookie: a=1; b=2=3; c'"))).toEqual([
      ["a", "1"],
      ["b", "2=3"],
    ]);
  });
});
