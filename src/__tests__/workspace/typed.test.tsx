/** What the merge with 3.2.1 must keep: typed values, statuses of a spec, and what an imported box knows. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { renderWithProviders } from "../test-utils";
import CurlPlayground from "@/components/features/curl/CurlPlayground";
import { generatePreview } from "@/lib/codegen/preview";
import { readCommands, splitCommands } from "@/lib/design/incoming";
import { syncPath } from "@/lib/design/sources";
import { settleEdit } from "@/lib/hooks/useEditorState";
import { redactBatchSnapshot } from "@/lib/utils/batchStorage";
import { forgetAllLiveRequests } from "@/lib/utils/liveRequestStore";
import { loadPlaygroundDraft, savePlaygroundDraft } from "@/lib/utils/playgroundDraft";
import BatchEditorPage from "@/pages/BatchEditorPage";
import EditorPage from "@/pages/EditorPage";
import type { ParsedCurl } from "@/types/curl";

vi.setConfig({ testTimeout: 60_000 });

const ORDER = `curl -X POST 'https://api.shop.com/v1/orders' -H 'X-Trace: t1' -d '{"sku":"A-1"}'`;
const USER = `curl 'https://api.shop.com/v1/users/5'`;

const visible = (els: HTMLElement[]) => els.filter((e) => !e.closest("[hidden]"));
const typedBoxes = () =>
  visible(screen.queryAllByRole("textbox")).map((e) => (e as HTMLInputElement).value);

async function open(commands: string[]) {
  const { items } = readCommands(commands.map((curl) => ({ curl })));
  const state =
    items.length === 1
      ? { parsed: items[0]!.parsed, originalCurl: items[0]!.originalCurl }
      : { items, failures: [] };
  const pathname = items.length === 1 ? "/editor" : "/batch-editor";
  renderWithProviders(
    <>
      <Toaster />
      <Routes>
        <Route path="/batch-editor" element={<BatchEditorPage />} />
        <Route path="/editor" element={<EditorPage />} />
        <Route path="/playground" element={<div>Playground route</div>} />
      </Routes>
    </>,
    { routerProps: { initialEntries: [{ pathname, state }] } }
  );
  await screen.findByRole("button", { name: /Original cURL Command/ }, { timeout: 20_000 });
}

async function typeTrace(user: ReturnType<typeof userEvent.setup>, value = "TYPED") {
  await user.click(visible(screen.getAllByRole("button", { name: "Edit X-Trace" }))[0]!);
  fireEvent.change(document.activeElement!, { target: { value } });
  await waitFor(() => expect(typedBoxes()).toContain(value));
}

beforeEach(() => {
  forgetAllLiveRequests();
  sessionStorage.clear();
});
afterEach(() => {
  toast.dismiss();
});

describe("a value typed and not saved yet", () => {
  it("stays in its box when a second request joins the first", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await open([ORDER]);
    await typeTrace(user);
    const bar = screen.getByRole("toolbar", { name: "Suite" });
    await user.click(within(bar).getByRole("button", { name: /^Add/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getAllByRole("textbox")[0]!, { target: { value: USER } });
    await user.click(within(dialog).getAllByRole("button", { name: /^Add/ })[0]!);
    const list = await screen.findByRole("list", { name: "Requests" });
    await user.click(within(list).getAllByRole("button", { name: /orders/ })[0]!);
    await waitFor(() => expect(typedBoxes()).toContain("TYPED"));
  });

  it("stays when the other request is removed, and goes into a copy", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await open([ORDER, USER]);
    await typeTrace(user);
    await user.click(screen.getByRole("button", { name: /^Actions for .*orders/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    await waitFor(() => expect(visible(screen.getAllByText("TYPED")).length).toBeGreaterThan(0));
    const list = screen.getByRole("list", { name: "Requests" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    for (const name of [/^Actions for .*users/, /^Actions for .*orders.*2/]) {
      await user.click(screen.getByRole("button", { name }));
      await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    }
    await waitFor(() => expect(screen.queryByRole("list", { name: "Requests" })).toBeNull());
    expect(typedBoxes()).toContain("TYPED");
  });

  it("stays when two deletes are undone", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await open([ORDER, USER, "curl https://api.shop.com/v1/carts"]);
    await typeTrace(user);
    for (const name of ["GET /v1/users/5", "POST /v1/orders"]) {
      await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
      await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    }
    for (const name of ["POST /v1/orders", "GET /v1/users/5"]) {
      const note = (await screen.findByText(`Removed ${name}`)).closest("li")!;
      fireEvent.click(within(note).getByRole("button", { name: "Undo" }));
      await screen.findByRole("button", { name: `Actions for ${name}` });
    }
    const list = screen.getByRole("list", { name: "Requests" });
    await user.click(within(list).getAllByRole("button", { name: /orders/ })[0]!);
    expect(visible(await screen.findAllByText("TYPED")).length).toBeGreaterThan(0);
  });

  it("comes back with a removed request, and names its copy", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await open([ORDER, USER]);
    await user.click(visible(screen.getAllByRole("button", { name: "Edit Endpoint" }))[0]!);
    fireEvent.change(document.activeElement!, { target: { value: "/v1/typed" } });
    const menu = (name: string) => screen.findByRole("button", { name: `Actions for ${name}` });
    await user.click(await menu("POST /v1/typed"));
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    expect(await menu("POST /v1/typed (2)")).toBeInTheDocument();
    await user.click(await menu("POST /v1/typed"));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const note = (await screen.findByText("Removed POST /v1/typed")).closest("li")!;
    await user.click(within(note).getByRole("button", { name: "Undo" }));
    // That was the undo of the delete: the next one in the suite takes the copy away.
    expect(await menu("POST /v1/typed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo in the suite" }));
    expect(screen.queryByRole("button", { name: "Actions for POST /v1/typed (2)" })).toBeNull();
  });

  it("still asks before leaving when another request is open", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await open([ORDER, USER]);
    await typeTrace(user);
    const list = screen.getByRole("list", { name: "Requests" });
    await user.click(within(list).getAllByRole("button", { name: /users/ })[0]!);
    await user.click(screen.getByRole("button", { name: "Back to Playground" }));
    expect(await screen.findByRole("button", { name: /Discard and leave/ })).toBeInTheDocument();
    expect(screen.queryByText("Playground route")).toBeNull();
  });
});

describe("the live code", () => {
  const parsed: ParsedCurl = {
    ...readCommands([{ curl: ORDER }]).items[0]!.parsed,
    test_design: { spec: { statuses: ["202", "400"], fields: {} } } as ParsedCurl["test_design"],
  };

  it("expects the success that the spec documents", async () => {
    const made = await generatePreview(parsed, {
      target: "playwright-ts",
      secretsAsEnv: true,
    } as never);
    const code = JSON.stringify(made);
    expect(code).toContain("202");
    expect(code).not.toContain("201");
  });
});

describe("an imported box of the Playground", () => {
  const SECRET = "acme-tenant-9f8e7d6c";
  const LOGIN = ORDER.replace("t1", SECRET);
  const from = {
    name: "Log in",
    design: {
      status: [202],
      marked: { curl: LOGIN.replace(SECRET, "curlcraftmark0x"), of: LOGIN },
      secrets: [{ name: "tenantRef", value: SECRET, mark: "curlcraftmark0x" }],
    },
  };
  const environment = { name: "QA", variables: [{ name: "tenant", value: "acme" }] } as never;
  const OTHER = "curl -X DELETE 'https://api.shop.com/v1/things/9' -H 'accept: text/plain'";
  const Editor = () => {
    const { state } = useLocation();
    seen = state as typeof seen;
    return <Link to="/playground">Back</Link>;
  };
  let seen: {
    curlCommand?: string;
    suite?: unknown;
    parsed?: ParsedCurl;
    items?: Array<{ parsed: ParsedCurl; originalCurl: string }>;
  };

  const boxes = () => screen.getAllByRole("textbox") as HTMLTextAreaElement[];
  const change = (value: string, at = 0) => fireEvent.change(boxes()[at]!, { target: { value } });
  const paste = (text: string, at = 0) => {
    fireEvent.paste(boxes()[at]!, { clipboardData: { getData: () => text } });
    change(text, at);
  };
  const add = () => fireEvent.click(screen.getByRole("button", { name: /Add another cURL/ }));
  const box = (at = 0) => loadPlaygroundDraft().boxes[at]!;
  const parse = () => fireEvent.click(screen.getByRole("button", { name: /^Parse/ }));
  const back = () => fireEvent.click(screen.getByText("Back"));
  const parsedNow = () => (seen.items ? seen.items.map((i) => i.parsed) : [seen.parsed!]);

  const leaks = () => {
    const kept = parsedNow().map((p) => JSON.stringify(p.test_design?.sources ?? {}));
    return { sources: kept.join(), marks: /curlcraftmark/.test(JSON.stringify(seen)) };
  };

  beforeEach(() => {
    savePlaygroundDraft({
      boxes: [{ value: LOGIN, from }],
      environment,
      imports: [{ from, texts: [LOGIN] }],
    });
    renderWithProviders(
      <Routes>
        <Route path="/playground" element={<CurlPlayground />} />
        <Route path="*" element={<Editor />} />
      </Routes>,
      { routerProps: { initialEntries: ["/playground"] } }
    );
  });

  it("keeps its name and checks through edits, also half-typed ones", () => {
    for (const text of [
      LOGIN.replace("A-1", "B-2"),
      LOGIN.replace("https://api.shop.com", "http://localhost:3000"),
      LOGIN.slice(0, 30),
      LOGIN,
    ]) {
      change(text);
      expect(box().from).toEqual(from);
    }
    parse();
    expect(seen.suite).toBeDefined();
  });

  it("keeps them when the same request is pasted with another body or host, also with a typo", () => {
    const same = `curl -X POST 'http://localhost:3000/v1/orders' -d '{"a":"${"x".repeat(200)}"}'`;
    paste(same);
    expect(box().from).toEqual(from);
    paste(same.replace("orders'", "orders"));
    expect(box().from).toBeUndefined();
    change(same.replace("orders'", "orders'"));
    expect(box().from).toEqual(from);
  });

  it.each([
    ["another address", OTHER],
    ["the same address with another method", LOGIN.replace("POST", "PUT")],
    ["the same headers and body for another address", LOGIN.replace("orders", "refunds")],
  ])("drops them, and the environment, when a command is pasted over it: %s", (_what, text) => {
    paste(text);
    expect(box().from).toBeUndefined();
    parse();
    expect(parsedNow()[0]!.test_design?.status).toBeUndefined();
    expect(JSON.stringify(seen.suite ?? "")).not.toContain("acme");
  });

  it("drops them when another command replaces it without a paste", () => {
    change("curl -X DELETE 'https://other.example.com/things/9' -H 'accept: text/plain'");
    expect(box().from).toBeUndefined();
  });

  it("gets them back with its text: after a paste, an empty box, and a visit to the editor", () => {
    paste(OTHER);
    change(LOGIN);
    expect(box().from).toEqual(from);
    change("");
    paste(LOGIN);
    expect(box().from).toEqual(from);
    paste(OTHER);
    parse();
    back();
    paste(LOGIN);
    expect(box().from).toEqual(from);
  });

  it("does not take them for a command typed into the emptied box", () => {
    change("");
    change("curl https://api.shop.com/v1/ord");
    expect(box().from).toBeUndefined();
  });

  it("moves them with its text into another box", () => {
    add();
    change("");
    paste(LOGIN, 1);
    expect(box(1).from).toEqual(from);
  });

  it("keeps the file's secret a secret in every command it is pasted into", () => {
    const more = `curl 'https://api.shop.com/v1/more' -H 'X-Other: ${SECRET}' -d '{"href":"dark-theme"}'`;
    paste(`${OTHER}\n${more}`);
    parse();
    expect(parsedNow()).toHaveLength(2);
    expect(leaks().marks).toBe(false);
    expect(JSON.parse(leaks().sources.slice(3))).toEqual({
      "header X-Other": { kind: "secret", name: "TENANT_REF" },
    });
    expect(seen.items![1]!.originalCurl).not.toContain(SECRET);
  });

  it.each([
    ["one command", (now: string) => now],
    ["several commands", (now: string) => `${OTHER}\n${now}`],
  ])("knows a value typed over the secret as one too: pasted in %s", (_what, text) => {
    const typed = "umbrella-corp-554433";
    change(LOGIN.replace(SECRET, typed));
    paste(text(OTHER.replace("text/plain", typed)));
    parse();
    expect(leaks().sources).toContain('"kind":"secret"');
  });

  it("hides them in a report of a command that can't be read", () => {
    change(LOGIN.replace("orders'", "orders"));
    parse();
    fireEvent.click(screen.getByRole("link", { name: "Report this cURL" }));
    expect(seen.curlCommand).toContain("X-Trace");
    expect(JSON.stringify(seen)).not.toContain(SECRET);
  });
});

describe("a value that an imported file calls secret, in another command", () => {
  const read = (curl: string, value: string, name = "tenant", more = {}) => {
    const { items, failures } = readCommands([{ curl, ...more }], [{ name, value }]);
    return { ...items[0]!, sources: items[0]?.parsed.test_design?.sources, failures };
  };

  it.each([
    ["header X-A", `curl https://a.com/x -H 'X-A: acme-9f8e'`, "acme-9f8e"],
    ["query q", `curl 'https://a.com/x?q=ab%2Bcd%2Fef12%3D'`, "ab+cd/ef12="],
    ["/a/0", `curl https://a.com/x -d '{"a":["acme-9f8e"],"acme-9f8e":1}'`, "acme-9f8e"],
    ["/s", String.raw`curl https://a.com/x -d '{"s":"pa'\''ss-word1"}'`, "pa'ss-word1"],
    ["path tenant", "curl https://a.com/v1/acme-9f8e/x", "acme-9f8e"],
    ["form f", "curl https://a.com/x -d f=acme-9f8e", "acme-9f8e"],
  ])("is a secret at %s", (place, curl, value) => {
    expect(read(curl, value).sources).toEqual({
      [place]: { kind: "secret", name: "TENANT" },
    });
  });

  it.each([
    ["a plain word", `curl https://a.com/x -d '{"password":"p1","kind":"password"}'`, "password"],
    [
      "an address",
      "curl https://api.shop.com/v1 -H 'Referer: https://api.shop.com'",
      "https://api.shop.com",
    ],
    ["a piece of a number", `curl https://a.com/x -d '{"n":1234567890123}'`, "12345678"],
    ["the name of a host", "curl api.acme-tenant.com/v1/x", "acme-tenant"],
  ])("is not one where it is %s", (_what, curl, value) => {
    const { parsed, originalCurl, sources } = read(curl, value);
    expect(sources).toBeUndefined();
    expect(originalCurl).toBe(curl);
    expect(parsed).toEqual(readCommands([{ curl }]).items[0]!.parsed);
  });

  it("is one in an imported command that it was put into, not where the file had it as text", () => {
    const was = "curl https://a.com/v1/items -H 'X-Kind: acme-9f8e'";
    const from = { name: "Items" } as never;
    expect(read(was, "acme-9f8e", "tenant", { from, was }).sources).toBeUndefined();
    const put = "curl https://a.com/v1/items";
    const more = { from, was: put };
    expect(read(`${put} -H 'X-Ref: acme-9f8e'`, "acme-9f8e", "tenant", more).sources).toEqual({
      "header X-Ref": { kind: "secret", name: "TENANT" },
    });
  });

  const URL_SECRET = "https://hooks.acme-chat.com/services/T02AB/x8Kq2LmZ91";
  it.each([
    [
      "twice in a body that is only text",
      "-H 'Content-Type: application/graphql' -d '{ a(r:\"S1\", p:\"S2\") }'",
    ],
    [
      "before a colon or an equals sign",
      "-H 'Content-Type: text/csv' -H 'X-Ref: S1:sub' -d 'S1=5, S2: 6'",
    ],
    ["after an encoded character", "-G -d 'q=a%20S1' -d 'f=ref%3DS2'"],
    ["two in one value", `-H 'X-Ref: S1.S2' -d '{"n":"a\\nS1 S2"}'`],
    ["as a name", `-d '{"S1":1}' -H 'S2: 1'`],
    ["in an option", "-A 'S1' -u 'bob:S2'"],
    ["an address with a secret part", `-H 'X-Callback: ${URL_SECRET}'`],
  ])("does not show in the command: %s", (_what, rest) => {
    const [one, two] = ["acme-tenant-9f8e7d6c", "zeta-ref-44c1b2"];
    const curl = `curl https://a.com/x ${rest.split("S1").join(one).split("S2").join(two)}`;
    const known = [
      { name: "tenant", value: one },
      { name: "partner", value: two },
      { name: "hook", value: URL_SECRET },
    ];
    const { items } = readCommands([{ curl }], known);
    expect(items[0]!.originalCurl).toContain("{{");
    const stored = JSON.stringify(redactBatchSnapshot({ items, failures: [] } as never));
    for (const secret of [one, two, "x8Kq2LmZ91"]) {
      expect(items[0]!.originalCurl).not.toContain(secret);
      expect(stored).not.toContain(secret);
    }
  });

  it("is one under a name that is a secret too", () => {
    const known = [
      { name: "tenant", value: "acme-9f8e" },
      { name: "partner", value: "zeta-44c1" },
    ];
    for (const [rest, place] of [
      [`-d '{"acme-9f8e":{"p":"zeta-44c1"}}'`, "/{{tenant}}/p"],
      ["-d 'acme-9f8e=zeta-44c1'", "form {{tenant}}"],
      ["-H 'X-acme-9f8e: zeta-44c1'", "header X-{{tenant}}"],
    ]) {
      const { parsed } = readCommands([{ curl: `curl https://a.com/x ${rest}` }], known).items[0]!;
      expect(parsed.test_design?.sources).toEqual({
        [place!]: { kind: "secret", name: "PARTNER" },
      });
      expect(JSON.stringify(parsed)).not.toContain("acme-9f8e");
    }
  });

  it("is a variable for each secret part of an address that is called, and nothing elsewhere", () => {
    const hook =
      "https://hooks.acme-chat.com/services/T0123ABCD/B0456EFGH/x8Kq2?api-version=2016-06-01";
    const { parsed, originalCurl } = read(`curl -X POST '${hook}'`, hook, "hook");
    const names = Object.values(parsed.test_design!.sources!).map(
      (s) => (s as { name: string }).name
    );
    expect(names).toEqual(["HOOK_PART", "HOOK_PART2", "HOOK_PART3"]);
    expect(originalCurl).toMatch(/\/services\/\{\{hookPart\}\}\/\{\{hookPart2\}\}\//);
    const other = "curl 'https://a.com/T0123ABCD?api-version=2016-06-01'";
    expect(read(other, hook).sources).toBeUndefined();
  });

  const HOOK = "https://hooks.acme-chat.com/in/9f8e7d6c5b4a3f2e?channel=ops&v=1";
  it.each([
    [
      "short parts",
      "https://hooks.zapier.com/hooks/catch/1234567/bx7k2q/",
      (u: string) => u,
      "bx7k2q",
    ],
    [
      "groups of letters",
      "https://api.b.com/activate/ABCD-1234-EFGH-5678",
      (u: string) => u,
      "ABCD-1234",
    ],
    ["another query", HOOK, (u: string) => u.replace("ops", "dev"), "9f8e7d6c"],
    [
      "capitals and a port",
      HOOK,
      (u: string) => u.replace("hooks.acme-chat.com", "Hooks.Acme-chat.com:443"),
      "9f8e7d6c",
    ],
    ["another path", HOOK, (u: string) => u.replace("/in/", "/v2/"), "9f8e7d6c"],
  ])("does not show where a secret address is called: %s", (_what, hook, change, secret) => {
    const known = [{ name: "hook", value: hook }];
    const called = change(hook);
    for (const curl of [
      `curl -X POST '${called}' -d '{"a":1}'`,
      `curl https://a.com/x -d '{"cb":"${hook.replace("ops", "dev")}"}'`,
      `curl '${hook.replace("ops", "dev")}' -H 'X-A: 1`,
    ]) {
      const { items, failures } = readCommands([{ curl }], known);
      const stored = JSON.stringify(redactBatchSnapshot({ items, failures } as never));
      expect(stored).not.toContain(secret);
      expect(items[0]?.originalCurl ?? failures[0]!.curl).not.toContain(secret);
    }
  });

  it("leaves plain query values and longer numbers alone", () => {
    const hook =
      "https://h.example.com/in/112233445566?rsct=application/json&v=2024-10-01-preview&s=Zx81aBcDe";
    const more = `-H 'Accept: application/json' -H 'X-V: 2024-10-01-preview' -d '{"n":112233445566.5}'`;
    const { sources } = read(`curl '${hook}' ${more}`, hook, "hook");
    expect(Object.keys(sources!)).toEqual(["path hookPart", "query s"]);
  });

  it("has one name for each part, wherever the address is called and the part is repeated", () => {
    const hook = "https://discord.example.com/api/webhooks/112233445566/Zx81aBcDeFgHiJ";
    const [id, token] = ["112233445566", "Zx81aBcDeFgHiJ"];
    const own = read(
      `curl '${hook}?wait=true' -H 'X-T: ${token}' -d '{"id":"${id}"}'`,
      hook,
      "hook"
    );
    expect(own.sources).toMatchObject({
      "path hookPart": { name: "HOOK_PART" },
      "path hookPart2": { name: "HOOK_PART2" },
      "header X-T": { name: "HOOK_PART2" },
      "/id": { name: "HOOK_PART" },
    });
    const other = read(`curl '${hook.replace("/api/", "/api/v10/")}'`, hook, "hook");
    expect(Object.values(other.sources!)).toEqual([{ kind: "secret", name: "HOOK_PART2" }]);
  });

  it.each([
    [
      "/cb",
      "application/json",
      '{"cb":"https://h.example.com/in/abc123def456?u=77\\u0026t=AbCxyz98765","n":1}',
      '"n\\":1}',
    ],
    ["", "application/json", '"https://h.example.com/in/abc123def456?u=77&t=AbCxyz98765"', ""],
    [
      "xml /r/cb",
      "application/xml",
      "<r><cb>https://h.example.com/in/abc123def456?u=7&amp;sig=AbCxyz98765</cb><n>1</n></r>",
      "</cb><n>1</n></r>",
    ],
  ])("goes whole from the stored copy, however its & is written: %s", (place, type, body, rest) => {
    const curl = `curl https://a.com/x -H 'Content-Type: ${type}' -d '${body}'`;
    const { items } = readCommands([{ curl }]);
    items[0]!.parsed.test_design = { sources: { [place]: { kind: "secret", name: "CB" } } };
    const [entry] = redactBatchSnapshot({ items, failures: [] } as never).items;
    for (const text of [entry!.originalCurl, JSON.stringify(entry!.parsed)]) {
      expect(text).not.toMatch(/abc123def456|AbCxyz98765/);
      expect(JSON.stringify(text)).toContain(rest.slice(-4));
    }
    expect(String(entry!.parsed.data)).toContain("[REDACTED]");
  });

  it("goes from the stored command without the fields after it", () => {
    const value = "https://h.example.com/in/abc123def456?x=1&sig=AbCxyz98765";
    const curl = `curl https://a.com/x -d 'cb=${value}&text=hello'`;
    const { items } = readCommands([{ curl }]);
    items[0]!.parsed.test_design = { sources: { "form cb": { kind: "secret", name: "CB" } } };
    const stored = JSON.stringify(redactBatchSnapshot({ items, failures: [] } as never));
    expect(stored).not.toContain("abc123def456");
    expect(stored).toContain("&text=hello'");
  });

  it.each([
    ["/cb", (v: string) => `-d '{"cb":"${v}"}'`],
    ["header X-A", (v: string) => `-H 'X-A: ${v}'`],
    ["query q", (v: string) => `-G -d 'q=${encodeURIComponent(v)}'`],
    ["form f", (v: string) => `-d 'f=${encodeURIComponent(v)}'`],
  ])(
    "is hidden whole in the stored copy where a part of it is known as a secret: %s",
    (place, rest) => {
      const value =
        "https://prod-01.logic.example.com/workflows/abc123def456/run?v=1&sig=AbC%2Bxyz98765";
      const { items } = readCommands([{ curl: `curl https://a.com/x ${rest(value)}` }]);
      items[0]!.parsed.test_design = { sources: { [place]: { kind: "secret", name: "CB" } } };
      const stored = JSON.stringify(redactBatchSnapshot({ items, failures: [] } as never));
      expect(stored).not.toContain("abc123def456");
      expect(stored).toContain("curl https://a.com/x");
    }
  );

  it("leaves a plain ID and the names of a query alone on the host of a secret address", () => {
    const hook =
      "https://api.b.com/customers/12345678/hook?filter[status]=open&customer_id123=5&k=abc12345xyz";
    const plain = "curl 'https://api.b.com/customers/12345678?page=2&customer_id123=5'";
    expect(read(plain, hook, "hook").sources).toBeUndefined();
    expect(read(`curl '${hook}'`, hook, "hook").parsed.query_params).toMatchObject({
      "filter[status]": "open",
      customer_id123: "5",
    });
  });

  it("is one where it is encoded in a longer value", () => {
    const curl = "curl https://a.com/x -H 'X-Link: https://b.com/?r=q9%2BZx%2F12Lm%3D%3D'";
    expect(read(curl, "q9+Zx/12Lm==").sources).toEqual({
      "header X-Link": { kind: "secret", name: "TENANT_X_LINK" },
    });
    expect(read(curl, "q9+Zx/12Lm==").originalCurl).toContain("?r={{tenant}}");
  });

  it("does not show in a command that can't be read, or in a body that is only text", () => {
    expect(
      read("curl 'https://a.com -H 'X-A: acme-9f8e'", "acme-9f8e").failures[0]!.curl
    ).toContain("{{tenant}}");
    const text = read(
      "curl https://a.com/x -H 'Content-Type: text/plain' -d 'id acme-9f8e'",
      "acme-9f8e"
    );
    expect(JSON.stringify(text)).not.toContain("acme-9f8e");
  });
});

describe("addresses and notes", () => {
  it("leave a host alone that has a known secret's value in its name", () => {
    const known = [{ name: "tenant", value: "acme-prod" }];
    const curl = "curl 'https://acme-prod.shop.com/v1' -H 'X-Tenant: acme-prod'";
    const { parsed } = readCommands([{ curl }], known).items[0]!;
    expect(parsed.base_url).toBe("https://acme-prod.shop.com");
    expect(parsed.test_design?.sources).toEqual({
      "header X-Tenant": { kind: "secret", name: "TENANT" },
    });
  });

  const withValue: ParsedCurl = {
    method: "GET",
    url: "https://a.com/users/5",
    base_url: "https://a.com",
    endpoint: "/users/5",
    path_template: "/users/{id}",
    path_parameters: ["id"],
    test_design: { pathValues: { id: "5" } },
  } as ParsedCurl;

  it("read {{id}} as the parameter it is", () => {
    const next = syncPath(withValue, { ...withValue, endpoint: "/members/{{id}}" });
    expect(next.path_template).toBe("/members/{id}");
  });

  it("keep the other variables when one gets another name", () => {
    const two = {
      ...withValue,
      endpoint: "/users/5/orders/7",
      path_template: "/users/{id}/orders/{oid}",
      path_parameters: ["id", "oid"],
      test_design: { pathValues: { id: "5", oid: "7" } },
    } as ParsedCurl;
    const next = settleEdit(two, two, { ...two, endpoint: "/users/{user}/orders/7" });
    expect(next.path_template).toBe("/users/{user}/orders/{oid}");
    expect(next.path_parameters).toEqual(["user", "oid"]);
    expect(next.test_design?.pathValues).toEqual({ oid: "7" });
    const colon = settleEdit(two, two, { ...two, endpoint: "/users/:id/orders/7" });
    expect(colon.path_template).toBe("/users/{id}/orders/{oid}");
    expect(colon.test_design?.pathValues).toEqual({ oid: "7" });
  });

  it("take another name over a variable as another variable, without the old value", () => {
    for (const typed of ["/users/{{user}}", "/users/{user}"]) {
      const next = settleEdit(withValue, withValue, { ...withValue, endpoint: typed });
      expect(next.path_parameters).toEqual(["user"]);
      expect(next.test_design?.pathValues ?? {}).toEqual({});
    }
    const cleared = settleEdit(withValue, withValue, { ...withValue, endpoint: "/users/{id}" });
    expect(cleared.path_template).toBe("/users/{id}");
    expect(cleared.test_design?.pathValues ?? {}).toEqual({});
  });

  it("give a variable the value of a whole address typed as the endpoint", () => {
    const next = settleEdit(withValue, withValue, {
      ...withValue,
      endpoint: "https://a.com/users/9",
    });
    expect(next.path_template).toBe("/users/{id}");
    expect(next.test_design?.pathValues).toEqual({ id: "9" });
  });

  it("keep a # that a cmd.exe command holds between its quotes", () => {
    const line = String.raw`curl ^"https://a.com/x^" -d ^"{^\^"note^\^":^\^"bay # 7^\^"}^"`;
    expect(splitCommands(line)[0]).toContain("# 7");
  });
});
