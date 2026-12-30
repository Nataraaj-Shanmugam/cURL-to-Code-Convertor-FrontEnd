/** Suites kept in the browser: only after a yes, and never with a secret. */
import { redactBodyString } from "@/lib/utils/redaction";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptySuite } from "@/lib/design/defaults";
import {
  canKeep,
  deleteKept,
  dontAskAgain,
  keptSuites,
  mayAsk,
  readKept,
  writeKept,
} from "@/lib/design/keptSuites";
import { readyList } from "@/lib/design/ready";
import { safeSuite } from "@/lib/design/safeSuite";
import { readSuiteFile, writeSuiteFile } from "@/lib/design/suiteFile";
import { itemFromEntry } from "@/lib/hooks/useWorkspace";
import type { SuiteDesign } from "@/types/design";
import { field, fill, press, tick } from "./harness";

vi.setConfig({ testTimeout: 60_000 });

import {
  PREFIX,
  TOKEN,
  CREATE,
  READ,
  entry,
  two,
  single,
  openApp,
  editor,
  reload,
  stored,
  keepButton,
  keptChip,
  keep,
  rename,
  names,
  closeApp,
  setUp,
} from "./keptApp";

setUp();

describe("the storage", () => {
  const suite = (name: string) => ({ name, requests: 2, text: `{"curlcraft": 1}\n${name}` });

  it("lists the last changed first, and brings back what was deleted", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1000);
    const a = writeKept(null, suite("A"))!;
    now.mockReturnValue(2000);
    writeKept(null, suite("B"));
    expect(names()).toEqual(["B", "A"]);
    now.mockReturnValue(3000);
    expect(writeKept(a.id, suite("A2"))!.stamp).not.toBe(a.stamp);
    expect(names()).toEqual(["A2", "B"]);
    expect(readKept(a.id)!.text).toBe('{"curlcraft": 1}\nA2');
    const undo = deleteKept(keptSuites().map((s) => s.id));
    expect(names()).toEqual([]);
    expect(readKept(a.id)).toBeNull();
    undo();
    expect(names()).toEqual(["A2", "B"]);
  });

  it("shows a damaged copy so it can be deleted, and leaves other data of the app alone", () => {
    localStorage.setItem(`${PREFIX}x`, "nonsense");
    localStorage.setItem("curlcraft.codegen", "{}");
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    deleteKept([]);
    expect(keptSuites()).toMatchObject([{ id: "x", stamp: "", name: "A damaged copy" }]);
    deleteKept(["x"]);
    expect(localStorage.getItem("curlcraft.codegen")).toBe("{}");
  });

  it("asks nothing where the browser keeps nothing, or after a no", () => {
    expect(mayAsk()).toBe(true);
    dontAskAgain();
    expect(mayAsk()).toBe(false);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(canKeep()).toBe(false);
    expect(writeKept(null, suite("A"))).toBeNull();
  });
});

describe("keeping the suite on screen", () => {
  it("writes nothing before a yes; then every change, never a secret, and leaves without a prompt", async () => {
    const router = openApp("/batch-editor", two());
    await editor();
    rename("Payments");
    window.dispatchEvent(new Event("pagehide"));
    expect(stored()).toEqual([]);

    await keep();
    expect(names()).toEqual(["Payments"]);
    rename("Payments API");
    // Leaving at once: what was just changed is written first, so there is nothing to warn about.
    await router.navigate("/playground");
    const list = await screen.findByRole("region", { name: "Kept in this browser" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByText(/unsaved/i)).toBeNull();
    expect(within(list).getByText("Payments API")).toBeInTheDocument();
    expect(within(list).getByText(/^2 requests, /)).toBeInTheDocument();
    const everything = JSON.stringify({ ...localStorage });
    expect(everything).not.toContain(TOKEN);
    expect(everything).not.toContain("curl -X");
    expect(everything).toContain("API_TOKEN");

    press("Open Payments API", list);
    await keptChip();
    expect(field("Suite name")).toHaveValue("Payments API");
    rename("Third name");
    await waitFor(() => expect(names()).toEqual(["Third name"]));
  });

  it("a single request too, also after a reload", async () => {
    openApp("/editor", single());
    await editor();
    expect(screen.getByRole("button", { name: "Clear saved request" })).toBeInTheDocument();
    rename("One");
    await keep();
    // The bar says what is kept, so the notice about this visit makes room.
    expect(screen.queryByRole("button", { name: "Clear saved request" })).toBeNull();
    await reload();
    await keptChip();
    rename("One more");
    await waitFor(() => expect(names()).toEqual(["One more"]));
    expect(stored()).toHaveLength(1);
  });

  it("a value made a secret later is gone from the copy", async () => {
    openApp("/batch-editor", {
      ...two(),
      items: [entry("a", CREATE), entry("b", READ)],
    });
    await editor();
    await keep();
    expect(stored()[0]).toContain("4417");
    closeApp();
    const { handle } = readKept(keptSuites()[0]!.id)!;
    openApp("/batch-editor", {
      items: [
        entry("a", CREATE, { sources: { "/room": { kind: "secret", name: "ACCOUNT_PIN" } } }),
        entry("b", READ),
      ],
      failures: [],
      suite: emptySuite("Accounts"),
      kept: handle,
    });
    await keptChip();
    rename("With a PIN");
    await waitFor(() => expect(names()).toEqual(["With a PIN"]));
    expect(stored()[0]).toContain("ACCOUNT_PIN");
    expect(stored()[0]).not.toContain("4417");
  });

  it("asks about a real person's values first", async () => {
    openApp("/batch-editor", {
      ...two(),
      items: [entry("a", CREATE.replace("4417", "asha.rao@bank.io")), entry("b", READ)],
    });
    await editor();
    fireEvent.click(await keepButton());
    const dialog = await screen.findByRole("dialog", undefined, { timeout: 15_000 });
    expect(within(dialog).getByText(/These may be a real person/)).toBeInTheDocument();
    press("Keep it", dialog);
    await keptChip();
    expect(stored()[0]).not.toContain("asha.rao");
  });
});

describe("secrets in what the user typed", () => {
  const written = (item: ReturnType<typeof entry>, more: Partial<SuiteDesign>) =>
    writeSuiteFile([itemFromEntry(item, 0)], { ...emptySuite("S"), ...more }, null);
  const hidden = entry("a", CREATE, { sources: { "/room": { kind: "secret", name: "ROOM" } } });

  it("are hidden in names, tags, environments and the form of the user's framework", () => {
    const text = written(hidden, {
      name: `Room 4417 with ${TOKEN}`,
      flows: [{ id: "f", name: TOKEN, tags: [TOKEN], steps: [], links: [] }],
      environments: [
        {
          name: `qa ${TOKEN}`,
          values: {
            CALLBACK: `https://hooks.bank.io/in/${TOKEN}`,
            LIST: `a,${TOKEN}`,
            STAGE: "qa",
          },
        },
      ],
      collections: { c: { [`qa ${TOKEN}`]: { STAGE: "blue", HOOK: `https://h.io/#${TOKEN}` } } },
      hosts: {
        "https://api.bank.io": {
          name: "BASE_URL",
          reads: { c: { variable: "host", path: `/in/${TOKEN}` } },
        },
      },
      framework: { ...emptySuite("").framework, client: `client("${TOKEN}")` },
    });
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("4417");
    expect(text).toContain('"name": "Room [REDACTED] with [REDACTED]"');
    expect(text).toContain('"STAGE": "qa"');
    expect(text).toContain('"BASE_URL"');
  });

  it("don't take harmless words with them", () => {
    const curl = `curl -u staging:staging https://api.bank.io/x -H 'X-Pass: 1' -d '{"password":"password"}'`;
    const item = entry("a", curl, { sources: { "header X-Pass": { kind: "secret", name: "P" } } });
    const text = written(item, {
      name: "Forgot password, step 1",
      environments: [{ name: "staging", values: { STAGE: "staging" } }],
      framework: { ...emptySuite("").framework, location: "com.acme.staging" },
      flows: [
        {
          id: "f",
          name: "Rooms 44170",
          links: [],
          steps: [
            {
              id: "s",
              item: "a",
              kind: "wait",
              wait: { path: "/x", value: "1", everySeconds: 1, upToSeconds: 2 },
            },
          ],
        },
      ],
    });
    expect(text).toContain('"Forgot password, step 1"');
    expect(text).toContain('"name": "staging"');
    expect(text).toContain("com.acme.staging");
    expect(text).toContain("Rooms 44170");
    const file = readSuiteFile(text);
    expect("content" in file && file.content.suite.flows[0]!.steps[0]!.kind).toBe("wait");
  });

  it("are found in every shape, and hidden in a flow's links as well", () => {
    const secrets = [
      "supersecretpassword123",
      "abcdefghijklmnop",
      "ab12x",
      "Zq7-basic-pw",
      "opq12345zz99",
    ];
    const curl = `curl -X POST https://api.bank.io/x -H 'Authorization: Basic ${btoa("asha:Zq7-basic-pw")}' -H 'X-Auth-Token: Token opq12345zz99' -d '{"password":"supersecretpassword123","api_key":"abcdefghijklmnop","secret":"ab12x","accountNumber":"50100234567891"}'`;
    const item = entry("a", curl, {
      sources: { "/accountNumber": { kind: "secret", name: "ACCOUNT" } },
    });
    const flow = {
      id: "f",
      name: "F",
      steps: [
        { id: "s1", item: "a", kind: "step" as const },
        { id: "s2", item: "a", kind: "step" as const },
      ],
      links: [
        {
          id: "l",
          name: "ident",
          from: "s1",
          source: {
            kind: "body" as const,
            path: "",
            item: { field: "/number", value: '"50100234567891"', then: "/id" },
          },
          uses: [{ step: "s2", place: "header X-A", before: "ab12x " }],
        },
      ],
    };
    const text = written(item, {
      name: secrets.join(" "),
      flows: [flow],
      environments: [
        { name: "qa", values: Object.fromEntries(secrets.map((s, i) => [`V${i}`, `u/${s}/x`])) },
      ],
    });
    for (const secret of [...secrets, "50100234567891"]) expect(text).not.toContain(secret);
    const file = readSuiteFile(text);
    if (!("content" in file)) throw new Error("not a suite");
    expect(file.content.suite.flows[0]!.links).toHaveLength(1);
    expect(
      readyList(file.content.items, file.content.suite, null)
        .map((l) => l.text)
        .join("\n")
    ).toMatch(/F: a value in it was left out/);
  });

  it("in a YAML body, or typed again in another shape, are hidden", () => {
    const yaml = `user: asha\npassword: Zq7-kP29wx\napi_key: "k-998-aa1"\ntoken: |\n  line-one-7a\n  line-two-7b\nnote: plain\n`;
    const body = written(
      entry(
        "a",
        `curl -X POST https://api.bank.io/x -H 'Content-Type: application/yaml' --data-binary '${yaml}'`
      ),
      { name: "Zq7-kP29wx" }
    );
    for (const secret of ["Zq7-kP29wx", "k-998-aa1", "line-one-7a", "line-two-7b"])
      expect(body).not.toContain(secret);
    expect(body).toContain("user: asha");
    expect(body).toContain("note: plain");
    const shapes: Array<[string, string]> = [
      [`-H 'Authorization: Basic ${btoa("live-KEY-77x1:")}'`, "live-KEY-77x1"],
      ["-H 'Authorization: Token token=live-KEY-77x2'", "live-KEY-77x2"],
      ["-u 'asha:Zq7-basic-pw'", btoa("asha:Zq7-basic-pw")],
      ["-b 'sid=a%2Fb-77x3-live'", "a/b-77x3-live"],
    ];
    for (const [option, again] of shapes)
      expect(
        written(entry("a", `curl https://api.bank.io/x ${option}`), { name: `my ${again}` })
      ).not.toContain(again);
  });

  it("don't bite into longer values that aren't secret", () => {
    const curl = `curl -X POST https://api.bank.io/x -d '{"password":"123456","otp":"test123"}'`;
    const values = {
      ACCOUNT_ID: "1234567890",
      MOBILE: "9123456789",
      USERNAME: "test1234@bank.io",
      NOTE: "x%20123456, test123",
    };
    const file = readSuiteFile(
      written(entry("a", curl), { environments: [{ name: "qa", values }] })
    );
    if (!("content" in file)) throw new Error("not a suite");
    expect(file.content.suite.environments[0]!.values).toEqual({
      ...values,
      NOTE: "x%20[REDACTED], [REDACTED]",
    });
  });

  it("in every form a YAML body gives them, are hidden", () => {
    const bodies = [
      `private_key: |\n  HEAD-1\n\n  S3CR-et77`,
      `token: | # c\n  S3CR-et77`,
      `login: {user: a, password: S3CR-et77}`,
      `password:\n  S3CR-et77`,
      `tokens:\n- S3CR-et77`,
      `password: "x-771\n  S3CR-et77"`,
      `password: &p S3CR-et77`,
      `password: !S3CR-et77`,
      `.password: S3CR-et77`,
      `credentials: {\n  user: S3CR-et77,\n  z: 1\n}`,
      `env:\n  - name: DB_PASSWORD\n    value: S3CR-et77\n  - name: REGION\n    value: ap`,
      `b: {name: x, tokens: [S3CR-et77, y]}`,
      `tokens:\n# c\n- S3CR-et77`,
    ];
    for (const yaml of bodies) {
      const curl = `curl -X POST https://a.io/x -H 'Content-Type: application/yaml' --data-binary 'a: b\n${yaml}\nnote: plain'`;
      const text = written(entry("a", curl), {});
      expect(text).not.toContain("S3CR-et77");
      expect(text).toContain("note: plain");
      const once = redactBodyString(`a: b\n${yaml}`);
      expect(redactBodyString(once)).toBe(once);
    }
    for (const body of [
      "{user: a, password: S3CR-et77}",
      "subscription-id: 4\npassword: S3CR-et77",
    ])
      expect(redactBodyString(body)).not.toContain("S3CR-et77");
    const long = "    # retry settings\n".repeat(5000) + "retries: 3";
    const start = performance.now();
    expect(redactBodyString(long)).toBe(long);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("leave plain cookies, GraphQL and other words as they are", () => {
    const cookies = `curl https://a.io/x -b 'tz=Asia%2FKolkata; city=New%20Delhi; mail=asha99%40bank.io'`;
    const values = { TIMEZONE: "Asia/Kolkata", MAIL: "asha99@bank.io" };
    const text = written(entry("a", cookies), {
      name: "New Delhi suite",
      environments: [{ name: "qa", values }],
    });
    for (const word of ["New Delhi suite", "Asia/Kolkata", "asha99@bank.io"])
      expect(text).toContain(word);
    const query = "query Q($token: String) {\n  me(\n    token: $token) {\n    id\n  }\n}";
    expect(redactBodyString(query)).toBe(query);
    for (const graphql of [
      "{ products(first: 5, sortKey: TITLE) { edges { node { id } } } }",
      "{ me { id, accessToken: token } }",
      "# c\r\nquery Q($t: String) {\r\n  me(\r\n    token: $t) { id }\r\n}",
    ]) {
      expect(redactBodyString(graphql)).toBe(graphql);
      const json = JSON.stringify({ query: graphql });
      expect(redactBodyString(json)).toBe(json);
    }
    const mixed = `curl -X POST https://a.io/x -d '{"password":"Zq7-kP2"}'`;
    expect(written(entry("a", mixed), { name: "loginZq7-kP2" })).not.toContain("Zq7-kP2");
  });

  it("leave the API's own addresses and plain settings alone", () => {
    const curl = `curl -u acme-corp:Pa55word!9 https://acme-corp.zend.com/x -b 'region=ap-south-1; sid=k9f-22-x81'`;
    const more = {
      hosts: { "https://acme-corp.zend.com": { name: "DESK_URL" } },
      environments: [
        {
          name: "qa",
          values: {
            DESK_URL: "https://acme-corp-qa.zend.com",
            EU_URL: "https://ap-south-1.bank.io",
            LOGIN: "acme-corp1",
            REPORT_TO: "acme-corp@bank.io",
            HOOK: "https://h.io/k9f-22-x81",
          },
        },
      ],
    };
    const file = readSuiteFile(written(entry("a", curl), more));
    if (!("content" in file)) throw new Error("not a suite");
    expect(file.content.suite.hosts).toEqual(more.hosts);
    expect(file.content.suite.environments[0]!.values).toEqual({
      ...more.environments[0]!.values,
      HOOK: "https://h.io/[REDACTED]",
    });
  });

  it("are looked for quickly in a large suite", () => {
    const items = Array.from({ length: 150 }, (_, i) =>
      itemFromEntry(
        entry(`r${i}`, `${READ.replace(TOKEN, `tok-${i}-live-x9`)} -H 'X-Api-Key: key-${i}-abc1'`),
        i
      )
    );
    const suite = emptySuite("Large");
    suite.flows = Array.from({ length: 30 }, (_, i) => ({
      id: `f${i}`,
      name: `Flow ${i}`,
      steps: [],
      links: [],
    }));
    writeSuiteFile(items, suite, null);
    const from = performance.now();
    for (let i = 0; i < 5; i++) safeSuite(suite, items);
    expect((performance.now() - from) / 5).toBeLessThan(100);
  });
});

describe("the question", () => {
  const addCase = async () => {
    fireEvent.mouseDown(screen.getAllByRole("tab", { name: /Data cases/ })[0]!, { button: 0 });
    await screen.findByRole("heading", { name: "Data cases" }, { timeout: 15_000 });
    tick("Vary country");
    fill(field("Value that should work for country"), "US");
    press("Add", screen.getByRole("region", { name: "Values of country" }));
  };

  it("comes with the first case, once, and a no is a no for good", async () => {
    openApp("/editor", single());
    await editor();
    expect(screen.queryByRole("region", { name: "Keep this suite" })).toBeNull();
    await addCase();
    press("No thanks", await screen.findByRole("region", { name: "Keep this suite" }));
    expect(screen.queryByRole("region", { name: "Keep this suite" })).toBeNull();
    expect(stored()).toEqual([]);
    closeApp();
    openApp("/editor", single());
    await editor();
    await addCase();
    expect(screen.queryByRole("region", { name: "Keep this suite" })).toBeNull();
  });

  it("a yes keeps it at once", async () => {
    openApp("/editor", single());
    await editor();
    await addCase();
    press("Keep it", await screen.findByRole("region", { name: "Keep this suite" }));
    await keptChip();
    expect(screen.queryByRole("region", { name: "Keep this suite" })).toBeNull();
    expect(stored()[0]).toContain("US");
  });
});

it("the kept text is a suite file", async () => {
  openApp("/batch-editor", two());
  await editor();
  await keep();
  const file = readSuiteFile(readKept(keptSuites()[0]!.id)!.text);
  expect("content" in file && file.content.items).toHaveLength(2);
});
