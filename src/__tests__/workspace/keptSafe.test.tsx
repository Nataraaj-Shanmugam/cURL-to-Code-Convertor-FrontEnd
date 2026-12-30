/** Suites kept in the browser: nothing is lost in silence, and none is written over another. */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { deleteKept, keptSuites, readKept, writeKept } from "@/lib/design/keptSuites";
import { setTargetChoice } from "@/lib/codegen/targetChoice";
import { field, press } from "./harness";

vi.setConfig({ testTimeout: 60_000 });

import {
  PREFIX,
  two,
  single,
  openApp,
  editor,
  reload,
  stored,
  keepButton,
  keptChip,
  keep,
  toastUndo,
  wait,
  noRoom,
  FULL,
  settings,
  keptBefore,
  textOf,
  openFromList,
  leave,
  rename,
  names,
  closeApp,
  setUp,
} from "./keptApp";

setUp();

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
    closeApp();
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

  it("one visit's own later copy taken for another tab's", async () => {
    const other = keptBefore("Big");
    const router = openApp("/playground", null);
    await act(async () => {
      await router.navigate("/batch-editor", { state: two() });
    });
    await editor();
    await keep();
    const room = noRoom();
    rename("Changed");
    await screen.findByRole("button", FULL);
    await wait(700);
    room.mockRestore();
    act(() => void deleteKept([other.id]));
    // Browser Back: the history can't be written any more, only the copy.
    await act(async () => {
      window.history.back();
      await new Promise((done) => setTimeout(done, 300));
    });
    expect(window.location.pathname).toBe("/playground");
    await act(async () => {
      window.history.forward();
      await new Promise((done) => setTimeout(done, 300));
    });
    await screen.findByRole("toolbar", { name: "Suite" }, { timeout: 15_000 });
    await wait(700);
    expect(field("Suite name")).toHaveValue("Changed");
    expect(names()).toEqual(["Changed"]);
  });

  it("an older version on screen called kept when the copy is newer", async () => {
    openApp("/batch-editor", two());
    await editor();
    await keep();
    const [mine] = keptSuites();
    const newer = readKept(mine!.id)!.text.replace('"name": "Accounts"', '"name": "Newer"');
    writeKept(mine!.id, { name: "Newer", requests: 2, text: newer });
    await reload();
    await waitFor(() => expect(field("Suite name")).toHaveValue("Newer"));
    press("Undo in the suite");
    await waitFor(() => expect(names().sort()).toEqual(["Accounts", "Newer"]));
    expect(textOf("Newer")).toContain('"name": "Newer"');
  });

  it("a newer copy that can't be used being written over, or taken for this suite", async () => {
    const newerText = (change: (text: string) => string) => {
      const [mine] = keptSuites();
      const text = change(readKept(mine!.id)!.text);
      writeKept(mine!.id, { name: "Theirs", requests: 2, text });
      return text;
    };
    openApp("/batch-editor", two());
    await editor();
    await keep();
    newerText(() => "{ damaged");
    await reload();
    await waitFor(() => expect(names().sort()).toEqual(["Accounts", "Theirs"]));
    expect(textOf("Theirs")).toBe("{ damaged");

    act(() => void deleteKept([keptSuites().find((s) => s.name === "Theirs")!.id]));
    const theirs = newerText((text) =>
      text.replace('"curlcraft": 1', '"curlcraft": 9').replace('"name": "Accounts"', '"name": "V9"')
    );
    await reload();
    await waitFor(() => expect(field("Suite name")).toHaveValue("V9"));
    rename("Changed here");
    await wait(700);
    expect(textOf("Theirs")).toBe(theirs);
    expect(names()).toEqual(["Theirs"]);
    await keepButton();
  });

  it("the newer copy opening again over later work", async () => {
    openApp("/batch-editor", two());
    await editor();
    await keep();
    const [mine] = keptSuites();
    const newer = readKept(mine!.id)!.text.replace('"name": "Accounts"', '"name": "Went on"');
    writeKept(mine!.id, { name: "Went on", requests: 2, text: newer });
    await reload();
    await waitFor(() => expect(field("Suite name")).toHaveValue("Went on"));
    rename("After");
    await waitFor(() => expect(names()).toEqual(["After"]));
    for (const box of screen.getAllByRole("checkbox", { name: /^(Tick|Select) / }))
      fireEvent.click(box);
    press(/^Delete/, screen.getByTestId("batch-request-list"));
    fireEvent.click(await screen.findByRole("button", { name: "Bring them back" }));
    await screen.findByRole("toolbar", { name: "Suite" });
    await wait(700);
    expect(field("Suite name")).toHaveValue("After");
    rename("Later");
    await waitFor(() => expect(names()).toEqual(["Later"]));
  });

  it("undo and redo across two openings of the same suite making a copy", async () => {
    keptBefore("B");
    openApp("/batch-editor", two("A"));
    await editor();
    await keep();
    await openFromList("B");
    await openFromList("A");
    for (const step of ["Undo", "Undo", "Redo", "Redo"]) {
      press(`${step} in the suite`);
      await wait(650);
    }
    rename("A1");
    await waitFor(() => expect(names().sort()).toEqual(["A1", "B"]));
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
    // Without the copy, cleared means cleared.
    act(() => void deleteKept(keptSuites().map((s) => s.id)));
    press("Clear saved request");
    rename("Once more");
    await wait(700);
    expect(screen.getByText(/Saved copy cleared/)).toBeInTheDocument();
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("api.bank.io");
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
