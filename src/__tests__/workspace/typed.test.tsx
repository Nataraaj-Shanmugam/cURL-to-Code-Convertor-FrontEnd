/** What the merge with 3.2.1 must keep: typed values, statuses of a spec, and what an imported box knows. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { renderWithProviders } from "../test-utils";
import CurlPlayground from "@/components/features/curl/CurlPlayground";
import { generatePreview } from "@/lib/codegen/preview";
import { readCommands, splitCommands } from "@/lib/design/incoming";
import { syncPath } from "@/lib/design/sources";
import { settleEdit } from "@/lib/hooks/useEditorState";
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
  const from = { name: "Log in", design: { status: [202] } };
  const environment = { name: "QA", values: { tenant: "acme" } } as never;
  const change = (value: string) =>
    fireEvent.change(screen.getAllByRole("textbox")[0]!, { target: { value } });

  beforeEach(() => {
    savePlaygroundDraft({ boxes: [{ value: ORDER, from }], environment });
    renderWithProviders(<CurlPlayground />);
  });

  it("keeps its name and checks when a part or the body changes", () => {
    change(ORDER.replace("A-1", "B-2"));
    expect(loadPlaygroundDraft().boxes[0]!.from).toEqual(from);
    change(`curl -X POST 'https://api.shop.com/v1/orders' -d '${'{"a":"'.padEnd(200, "x")}"}'`);
    expect(loadPlaygroundDraft().boxes[0]!.from).toEqual(from);
  });

  it("drops them, and the environment, when another command is pasted over it", () => {
    change("curl -X DELETE 'https://other.example.com/things/9' -H 'accept: text/plain'");
    expect(loadPlaygroundDraft().boxes[0]!.from).toBeUndefined();
    expect(loadPlaygroundDraft().environment).toBeNull();
  });
});

describe("addresses and notes", () => {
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
