/** Suites kept in the browser: only after a yes, never with a secret, and never one over another. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RouterProvider, createBrowserRouter } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CurlPlayground from "@/components/features/curl/CurlPlayground";
import { parseCurl } from "@/lib/curl/parser";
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
import { readSuiteFile, writeSuiteFile } from "@/lib/design/suiteFile";
import { setTargetChoice } from "@/lib/codegen/targetChoice";
import { itemFromEntry } from "@/lib/hooks/useWorkspace";
import { forgetAllLiveRequests } from "@/lib/utils/liveRequestStore";
import BatchEditorPage from "@/pages/BatchEditorPage";
import EditorPage from "@/pages/EditorPage";
import type { TestDesign } from "@/types/design";
import { field, fill, press, tick } from "./harness";

vi.setConfig({ testTimeout: 60_000 });

const PREFIX = "curlcraft_suite_";
const TOKEN = "tok-1234567-live";
const CREATE = `curl -X POST https://api.bank.io/accounts -H 'Authorization: Bearer ${TOKEN}' -H 'Content-Type: application/json' -d '{"country":"IN","room":"4417"}'`;
const READ = `curl https://api.bank.io/accounts/1 -H 'Authorization: Bearer ${TOKEN}'`;

const entry = (id: string, curl: string, design?: TestDesign) => ({
  id,
  originalCurl: curl,
  parsed: { ...parseCurl(curl), ...(design && { test_design: design }) },
});
const two = (name = "Accounts") => ({
  items: [entry("a", CREATE), entry("b", READ)],
  failures: [],
  suite: emptySuite(name),
});
const single = () => {
  const { parsed, originalCurl } = entry("a", CREATE);
  return { parsed, originalCurl };
};

let view: ReturnType<typeof render> | null = null;
/** The app at an address, as a tab has it: the history and the storage are the browser's own. */
function openApp(path: string, state?: unknown) {
  if (state !== undefined) window.history.pushState({ usr: state, key: "k", idx: 0 }, "", path);
  const router = createBrowserRouter([
    { path: "/playground", element: <CurlPlayground /> },
    { path: "/batch-editor", element: <BatchEditorPage /> },
    { path: "/editor", element: <EditorPage /> },
  ]);
  view = render(
    <>
      <Toaster />
      <RouterProvider router={router} />
    </>
  );
  return router;
}
const editor = () =>
  screen.findAllByRole("button", { name: /Original cURL Command/ }, { timeout: 15_000 });
/** What a reload does: the page goes, and with it all it had in memory. */
async function reload() {
  window.dispatchEvent(new Event("pagehide"));
  view!.unmount();
  forgetAllLiveRequests();
  const router = openApp(window.location.pathname);
  await screen.findByRole("toolbar", { name: "Suite" }, { timeout: 15_000 });
  return router;
}
const stored = () =>
  Object.keys(localStorage)
    .filter((k) => k.startsWith(PREFIX))
    .map((k) => localStorage.getItem(k)!);
const keepButton = () => screen.findByRole("button", { name: /^Keep in this browser$/ });
const keptChip = () =>
  screen.findByRole("button", { name: /^Kept in this browser$/ }, { timeout: 15_000 });

/** Turns it on with the dialog under the suite's name. */
async function keep() {
  fireEvent.click(await keepButton());
  const dialog = await screen.findByRole("dialog", undefined, { timeout: 15_000 });
  press("Keep it", dialog);
  await keptChip();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}
const toastUndo = async (text: RegExp) =>
  within((await screen.findByText(text)).closest("li")!).getByRole("button", { name: "Undo" });
const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
/** No room for a suite, and for all else there is. */
const noRoom = () => {
  const set = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) {
    if (k.startsWith(PREFIX)) throw new DOMException("full", "QuotaExceededError");
    set.call(this, k, v);
  });
};
const FULL = { name: "Not kept: no room left" };
const settings = (target: string, className: string) => ({
  target,
  className,
  project: { groupId: `com.${className.toLowerCase()}`, artifactId: "a", version: "1" },
});
/** A suite kept on an earlier visit. */
const keptBefore = (name: string, given: object | null = null) =>
  writeKept(null, {
    name,
    requests: 2,
    text: writeSuiteFile(two().items.map(itemFromEntry), emptySuite(name), given),
  })!;
const textOf = (name: string) => readKept(keptSuites().find((s) => s.name === name)!.id)!.text;
const openFromList = async (name: string) => {
  fireEvent.click(await keptChip());
  press(`Open ${name}`, await screen.findByRole("dialog", undefined, { timeout: 15_000 }));
  await waitFor(() => expect(field("Suite name")).toHaveValue(name));
};
const leave = async (router: ReturnType<typeof openApp>) => {
  await act(async () => {
    void router.navigate("/playground");
  });
  await wait(100);
  return window.location.pathname;
};
const rename = (name: string) => fill(field("Suite name"), name);
const names = () => keptSuites().map((s) => s.name);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  forgetAllLiveRequests();
});
afterEach(() => {
  view?.unmount();
  view = null;
  toast.dismiss();
  vi.restoreAllMocks();
});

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
    view!.unmount();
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

it("a secret in a name, a tag, an environment or the form of the user's framework is hidden", () => {
  const item = itemFromEntry(
    entry("a", CREATE, { sources: { "/room": { kind: "secret", name: "ROOM" } } }),
    0
  );
  const base = emptySuite(`Room 4417 with ${TOKEN}`);
  const text = writeSuiteFile(
    [item],
    {
      ...base,
      flows: [{ id: "f", name: TOKEN, tags: [TOKEN], steps: [], links: [] }],
      environments: [{ name: `qa ${TOKEN}`, values: {} }],
      collections: { c: { [`qa ${TOKEN}`]: { STAGE: "blue" } } },
      framework: { ...base.framework, client: `client("${TOKEN}")` },
    },
    null
  );
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain("4417");
  expect(text).toContain('"name": "Room [REDACTED] with [REDACTED]"');
  // Words that hold none stay as they are.
  expect(writeSuiteFile([item], emptySuite("Rooms 44170"), null)).toContain("Rooms 44170");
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
    view!.unmount();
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

describe("what never happens", () => {
  it("one tab writing over what another tab changed", async () => {
    openApp("/batch-editor", two());
    await editor();
    await keep();
    const [mine] = keptSuites();
    writeKept(mine!.id, { name: "Accounts", requests: 2, text: "from the other tab" });
    rename("Accounts new");
    await waitFor(() => expect(names().sort()).toEqual(["Accounts", "Accounts new"]));
    expect(readKept(mine!.id)!.text).toBe("from the other tab");
    // The same name gets a number, on screen as well.
    const [own] = keptSuites();
    writeKept(own!.id, { name: "Orders", requests: 1, text: "other" });
    rename("Orders");
    await waitFor(() => expect(field("Suite name")).toHaveValue("Orders (2)"));
    expect(names().sort()).toEqual(["Accounts", "Orders", "Orders (2)"]);
  });

  it("a page that comes back older than the copy goes on with the older version", async () => {
    openApp("/batch-editor", two());
    await editor();
    await keep();
    window.dispatchEvent(new Event("pagehide"));
    const [mine] = keptSuites();
    const newer = readKept(mine!.id)!.text.replace('"name": "Accounts"', '"name": "Went on"');
    writeKept(mine!.id, { name: "Went on", requests: 2, text: newer });
    await reload();
    await waitFor(() => expect(field("Suite name")).toHaveValue("Went on"));
    rename("And on");
    await waitFor(() => expect(names()).toEqual(["And on"]));
  });

  it("an opened suite written into the copy of the one before it, or back", async () => {
    openApp("/batch-editor", two("First"));
    await editor();
    await keep();
    view!.unmount();
    openApp("/batch-editor", two("Second"));
    await editor();
    await keep();
    fireEvent.click(await keptChip());
    const dialog = await screen.findByRole("dialog", undefined, { timeout: 15_000 });
    expect(within(dialog).getByText("On screen")).toBeInTheDocument();
    press("Open First", dialog);
    await waitFor(() => expect(field("Suite name")).toHaveValue("First"));
    rename("First 1");
    await waitFor(() => expect(names().sort()).toEqual(["First 1", "Second"]));
    press("Undo in the suite");
    press("Undo in the suite");
    await waitFor(() => expect(field("Suite name")).toHaveValue("Second"));
    rename("Second 1");
    await waitFor(() => expect(names().sort()).toEqual(["First 1", "Second 1"]));
  });

  it("a deleted copy coming back by itself; Undo brings it back with what changed since", async () => {
    openApp("/batch-editor", two());
    await editor();
    await keep();
    fireEvent.click(await keptChip());
    press("Stop and delete the copy", await screen.findByRole("dialog"));
    await keepButton();
    rename("Accounts 2");
    await new Promise((done) => setTimeout(done, 700));
    expect(stored()).toEqual([]);
    fireEvent.click(await toastUndo(/copy in this browser is deleted/));
    await keptChip();
    await waitFor(() => expect(names()).toEqual(["Accounts 2"]));
  });

  it("a full browser going unnoticed, also after a reload", async () => {
    openApp("/batch-editor", two());
    await editor();
    await keep();
    const room = noRoom();
    rename("Too much");
    expect(await screen.findByRole("button", FULL)).toBeVisible();
    expect(await screen.findByText(/has no room left/)).toBeInTheDocument();
    // Back to what is kept: nothing is missing.
    press("Undo in the suite");
    await keptChip();
    rename("Too much");
    await screen.findByRole("button", FULL);
    const router = await reload();
    expect(field("Suite name")).toHaveValue("Too much");
    await screen.findByRole("button", FULL);
    expect(await leave(router)).toBe("/batch-editor");
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    room.mockRestore();
    await reload();
    await waitFor(() => expect(names()).toEqual(["Too much"]));
  });

  it("the last click before leaving getting lost: an undo, a language", async () => {
    const router = openApp("/batch-editor", {
      ...two(),
      settings: settings("java-restassured", "Mine"),
    });
    await editor();
    await keep();
    rename("Wrong");
    await waitFor(() => expect(names()).toEqual(["Wrong"]));
    press("Undo in the suite");
    act(() => setTargetChoice("python-pytest"));
    expect(await leave(router)).toBe("/playground");
    expect(names()).toEqual(["Accounts"]);
    expect(textOf("Accounts")).toContain("python-pytest");
    // The way back finds the page as it was left, with the command and its values.
    await act(async () => {
      await router.navigate(-1);
    });
    await editor();
    expect(field("Suite name")).toHaveValue("Accounts");
    expect(screen.queryByText(/Re-enter/)).toBeNull();
  });

  it("the settings of an opened suite staying after it is taken back", async () => {
    keptBefore("Other", settings("python-pytest", "Other"));
    act(() => setTargetChoice("java-restassured"));
    openApp("/batch-editor", { ...two("First"), settings: settings("java-restassured", "First") });
    await editor();
    await keep();
    await openFromList("Other");
    await wait(700);
    fireEvent.click(await toastUndo(/^Opened Other/));
    await waitFor(() => expect(field("Suite name")).toHaveValue("First"));
    await wait(700);
    expect(textOf("First")).toMatch(/java-restassured[^]*com\.first/);
    press("Redo in the suite");
    await wait(700);
    expect(textOf("Other")).toMatch(/python-pytest[^]*com\.other/);
    expect(textOf("First")).toMatch(/java-restassured[^]*com\.first/);
    act(() => setTargetChoice("java-restassured"));
  });

  it("two copies from two clicks", async () => {
    openApp("/batch-editor", two());
    await editor();
    fireEvent.click(await keepButton());
    const dialog = await screen.findByRole("dialog", undefined, { timeout: 15_000 });
    press("Keep it", dialog);
    press("Keep it", dialog);
    await keptChip();
    await wait(200);
    expect(stored()).toHaveLength(1);
  });

  it("an untouched suite forking because another tab chose another language", async () => {
    const handle = keptBefore("Set", settings("java-restassured", "Set"));
    openApp("/batch-editor", {
      ...two("Set"),
      settings: settings("java-restassured", "Set"),
      kept: handle,
    });
    await editor();
    await keptChip();
    await wait(600);
    writeKept(handle.id, { name: "Set", requests: 2, text: "from the other tab" });
    act(() => setTargetChoice("playwright-ts"));
    await wait(700);
    expect(names()).toEqual(["Set"]);
    expect(textOf("Set")).toBe("from the other tab");
    act(() => setTargetChoice("java-restassured"));
  });

  it("a suite left without a word when its only copy was just deleted, here or in another tab", async () => {
    keptBefore("Only");
    const router = openApp("/playground", null);
    press("Open Only", await screen.findByRole("region", { name: "Kept in this browser" }));
    fireEvent.click(await keptChip());
    press("Stop and delete the copy", await screen.findByRole("dialog"));
    await keepButton();
    expect(await leave(router)).toBe("/batch-editor");
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    fireEvent.click(await toastUndo(/copy in this browser is deleted/));
    await keptChip();
    await wait(600);
    act(() => {
      localStorage.removeItem(PREFIX + keptSuites()[0]!.id);
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });
    await keepButton();
    expect(await leave(router)).toBe("/batch-editor");
  });

  it("an Undo that finds no room any more saying nothing", async () => {
    keptBefore("Gone");
    openApp("/playground", null);
    press(
      "Delete Gone from this browser",
      await screen.findByRole("region", { name: "Kept in this browser" })
    );
    noRoom();
    fireEvent.click(await toastUndo(/^Deleted Gone/));
    expect(await screen.findByText(/could not be brought back/)).toBeInTheDocument();
  });

  it("a cleared request staying cleared once the suite is kept", async () => {
    openApp("/editor", single());
    await editor();
    press("Clear saved request");
    rename("After clear");
    await keep();
    await reload();
    await keptChip();
    expect(field("Suite name")).toHaveValue("After clear");
  });

  it("a suite that can't be read opening in part", async () => {
    writeKept(null, { name: "Broken", requests: 1, text: "{ not json" });
    openApp("/playground", null);
    press("Open Broken", await screen.findByRole("region", { name: "Kept in this browser" }));
    expect(await screen.findByText(/the file is damaged there/)).toBeInTheDocument();
    expect(window.location.pathname).toBe("/playground");
  });

  it("nothing kept, nothing shown; Delete all empties the list with a way back", async () => {
    openApp("/playground", null);
    expect(screen.queryByRole("region", { name: "Kept in this browser" })).toBeNull();
    writeKept(null, { name: "", requests: 1, text: "x" });
    writeKept(null, { name: "B", requests: 1, text: "x" });
    press("Delete all", await screen.findByRole("region", { name: "Kept in this browser" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Kept in this browser" })).toBeNull()
    );
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Unnamed suite")).toBeInTheDocument();
  });
});

it("the kept text is a suite file", async () => {
  openApp("/batch-editor", two());
  await editor();
  await keep();
  const file = readSuiteFile(readKept(keptSuites()[0]!.id)!.text);
  expect("content" in file && file.content.items).toHaveLength(2);
});
