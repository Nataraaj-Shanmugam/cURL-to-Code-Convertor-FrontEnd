import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { proposeChecks, readAnswer } from "@/lib/design/answer";
import { emptySuite } from "@/lib/design/defaults";
import { flowFromStored, withImportedDesign } from "@/lib/design/importDesign";
import { readCommands } from "@/lib/design/incoming";
import { readyList } from "@/lib/design/ready";
import { environmentColumn, convertImport } from "@/lib/parsers/importRequests";
import { redactScript } from "@/lib/parsers/scriptSecrets";
import type { PostmanCollection } from "@/types/import";

describe("a script kept as a comment", () => {
  it.each([
    `const password = "LIVE22";`,
    `const password = 'LIVE22';`,
    "let apiKey = `LIVE22`;",
    `pm.environment.set('token', 'LIVE22');`,
    `pm.expect(json.token).to.eql("LIVE22");`,
    `pm.expect(json.token).to.equal('LIVE22');`,
    `const mac = CryptoJS.HmacSHA256(body, 'LIVE22').toString();`,
    `if (json.password === "LIVE22") {}`,
    `pm.request.headers.add({key: "X-Api-Key", value: "LIVE22"});`,
    `pm.request.headers.add({\n  key: 'Authorization',\n  value: 'Bearer LIVE22'\n});`,
    `const secret = "a" + "LIVE22";`,
    `// password: LIVE22`,
    `// the password is LIVE22`,
    `const o = { password: 'LIVE22' };`,
    `const p = pm.variables.get("password") || "LIVE22";`,
    `const user = atob("LIVE22==");`,
    `const token = "LIVE22-again";\nconst x = 1;\n\nconst y = 2;\nsend("LIVE22-again");`,
  ])("%s", (code) => {
    expect(redactScript(code)).not.toContain("LIVE22");
  });

  it.each([
    `pm.environment.set("token", json.access_token);`,
    `pm.test("the token is there", function () {});`,
    `pm.expect(json).to.have.property("token");`,
    `const country = "IN";`,
    `pm.request.headers.add({ key: "X-Api-Key", value: pm.variables.get("apiKey") });`,
    `const mac = CryptoJS.SHA256(body, "hex");`,
  ])("stays as it is: %s", (code) => {
    expect(redactScript(code)).toBe(code);
  });
});

describe("a pasted answer", () => {
  const checks = (body: string) => {
    const read = readAnswer(body);
    if (!("answer" in read)) throw new Error("not read");
    return proposeChecks(read.answer, { parsed: parseCurl("curl https://a.io") }).map(
      (p) => p.check
    );
  };
  it("an XML one offers no check that holds a secret's value", () => {
    const all = checks("<o><token>LIVETOKEN1</token><state>OPEN</state></o>");
    expect(JSON.stringify(all)).not.toContain("LIVETOKEN1");
    expect(all).toContainEqual({ kind: "xmlThere", path: "/o/token" });
    expect(all).toContainEqual({ kind: "xmlEquals", path: "/o/state", value: "OPEN" });
  });
  it("neither does plain text", () => {
    expect(checks("token=LIVETOKEN1")).not.toContainEqual(
      expect.objectContaining({ kind: "contains" })
    );
    expect(checks("all good")).toContainEqual({ kind: "contains", text: "all good" });
  });
});

const item = (name: string, request: object, more: object = {}) => ({ name, request, ...more });
const postman = (...items: object[]): PostmanCollection =>
  ({ info: { name: "c" }, item: items }) as unknown as PostmanCollection;

describe("what Postman marks as secret", () => {
  const env = {
    name: "QA",
    values: [
      { key: "partnerRef", value: "LIVE-ref-1", type: "secret" },
      { key: "region", value: "south" },
    ],
  };
  it("is no setting of an environment", () => {
    expect(environmentColumn(env)).toMatchObject({ name: "qa", values: { REGION: "south" } });
    expect(environmentColumn({ name: "x", values: [env.values[0]!] })).toBeNull();
  });
  it("is a variable wherever the request holds it, the address included", () => {
    const { requests } = convertImport(
      "postman",
      postman(
        item("a", {
          method: "GET",
          url: "https://a.io/refs/{{partnerRef}}/x?region={{region}}",
          header: [{ key: "X-Ref", value: "{{partnerRef}}" }],
        })
      ),
      env
    );
    const parsed = readCommands([{ curl: requests[0]!.curlCommand, from: requests[0]! }]).items[0]!
      .parsed;
    expect(parsed.path_template).toBe("/refs/{partnerRef}/x");
    expect(parsed.test_design?.sources).toEqual({
      "path partnerRef": { kind: "secret", name: "PARTNER_REF" },
      "header X-Ref": { kind: "secret", name: "PARTNER_REF" },
    });
  });
});

describe("{{names}} without a value", () => {
  const read = (curl: string) => withImportedDesign(parseCurl(curl), {});
  it("in the address are variables of it", () => {
    const parsed = read("curl 'https://a.io/v1/{{accId}}/{{$guid}}/{other}'");
    expect(parsed.path_parameters).toEqual(["accId", "guid", "other"]);
    expect(parsed.path_template).toBe("/v1/{accId}/{guid}/{other}");
    expect(parsed.test_design?.sources).toMatchObject({
      "path accId": { kind: "setting", name: "ACC_ID", required: true },
      "path guid": { kind: "unique", make: "uuid" },
    });
  });
  it("without quotes in a JSON body are numbers to be set, and an earlier answer can give them", () => {
    const body = (json: string) =>
      `curl 'https://a.io/x' -H 'Content-Type: application/json' -d '${json}'`;
    const parsed = read(body('{"id": {{orderId}}, "at": {{$timestamp}}, "s": "{{x}}"}'));
    expect(parsed.data).toBe('{"id": 0, "at": 0, "s": "{{x}}"}');
    expect(parsed.test_design?.sources).toMatchObject({
      "/id": { kind: "setting", name: "ORDER_ID", required: true },
      "/at": { kind: "unique", make: "seconds" },
      "/s": { kind: "setting", name: "X", required: true },
    });
    const flow = flowFromStored("f", [
      {
        id: "1",
        parsed: parseCurl("curl -X POST https://a.io/orders"),
        stored: [{ name: "orderId", source: { kind: "body", path: "/id" } }],
      },
      { id: "2", parsed },
    ]);
    expect(flow?.links[0]?.uses).toEqual([{ step: flow!.steps[1]!.id, place: "/id" }]);
    expect(read(body('{"id": {{a}} broken')).data).toBe('{"id": {{a}} broken');
  });
  it("in plain text stop the tests, and the list says so", () => {
    const parsed = read("curl 'https://a.io' -H 'Content-Type: text/plain' -d 'hello {{who}}'");
    const lines = readyList(
      [{ id: "1", name: "Hello", originalCurl: "", parsed }],
      emptySuite("s"),
      null
    );
    expect(lines[0]).toMatchObject({ kind: "stops", text: "Hello: {{who}} has no value" });
  });
});
