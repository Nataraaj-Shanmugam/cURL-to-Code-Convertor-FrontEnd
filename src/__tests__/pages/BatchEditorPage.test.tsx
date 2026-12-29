import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Routes, Route } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { renderWithProviders } from "../test-utils";
import BatchEditorPage from "@/pages/BatchEditorPage";
import CurlPlayground from "@/components/features/curl/CurlPlayground";
import type { ParsedCurlEntry, BatchParseFailure } from "@/types/batch";
import { REDACTED_PLACEHOLDER } from "@/lib/utils/redaction";
import { forgetAllLiveRequests } from "@/lib/utils/liveRequestStore";

// Mounting the full editor is slow on a busy machine; these tests drive real editors.
vi.setConfig({ testTimeout: 60_000 });

// Sonner keeps its toasts in a module-level store, so they would leak into the next test.
afterEach(() => {
  toast.dismiss();
});

const entry = (method: string, endpoint: string): ParsedCurlEntry => ({
  originalCurl: `curl -X ${method} https://api.example.com${endpoint}`,
  parsed: {
    method,
    url: `https://api.example.com${endpoint}`,
    base_url: "https://api.example.com",
    endpoint,
    headers: { Accept: "application/json" },
  },
});

const ITEMS = [entry("GET", "/a"), entry("POST", "/b"), entry("DELETE", "/c")];

const renderPage = (state?: { items?: ParsedCurlEntry[]; failures?: BatchParseFailure[] }) =>
  renderWithProviders(
    <>
      <Toaster />
      <Routes>
        <Route path="/batch-editor" element={<BatchEditorPage />} />
        <Route path="/playground" element={<div>Playground route</div>} />
      </Routes>
    </>,
    { routerProps: { initialEntries: [{ pathname: "/batch-editor", state }] } }
  );

/** The page once the chosen request's editor has loaded. */
const openPage = async (state: Parameters<typeof renderPage>[0]) => {
  const view = renderPage(state);
  // The editor is a chunk of its own; loading it the first time can take a busy machine more than a second.
  await screen.findByRole("button", { name: /Original cURL Command/ }, { timeout: 10_000 });
  return view;
};

/** The Undo button of the toast announcing this removal (earlier toasts may still be animating out). */
const undoFor = async (name: string) =>
  within((await screen.findByText(`Removed ${name}`)).closest("li")!).getByRole("button", {
    name: "Undo",
  });

/** Deletes a request from its menu in the list. */
async function removeRequest(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("button", { name: `Actions for ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
}

/** Sidebar row (select button) for the request with this label. */
const row = (name: string) =>
  within(screen.getByRole("list", { name: "Requests" })).getByRole("button", { name });
const rowNames = () =>
  within(screen.getByRole("list", { name: "Requests" }))
    .getAllByRole("listitem")
    .map((li) => within(li).getAllByRole("button")[0]!.textContent);

/**
 * The original cURL of the editor that is on screen. It sits behind a collapsed header (D-12), and the
 * editors of other requests are hidden, so the one accessible toggle belongs to the visible editor.
 */
async function shownOriginal(user: ReturnType<typeof userEvent.setup>) {
  const toggle = screen.getByRole("button", { name: /Original cURL Command/ });
  if (toggle.getAttribute("aria-expanded") !== "true") await user.click(toggle);
  return document.getElementById(toggle.getAttribute("aria-controls")!)?.textContent;
}

/** Replace the endpoint of the visible editor via its inline field editor, optionally saving the field. */
async function editEndpoint(
  user: ReturnType<typeof userEvent.setup>,
  value: string,
  commit = true
) {
  await user.click(screen.getByRole("button", { name: "Edit Endpoint" }));
  const input = await screen.findByDisplayValue(/^\//);
  await user.clear(input);
  await user.type(input, value);
  if (commit) await user.click(screen.getByRole("button", { name: "Save Endpoint" }));
}

describe("BatchEditorPage", () => {
  describe("loading", () => {
    it("shows the empty state when there is nothing to edit", () => {
      renderPage();
      expect(screen.getByRole("heading", { name: "No Requests" })).toBeInTheDocument();
    });

    it("lists every request it was given and selects the first", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });

      expect(rowNames()).toEqual(["GET /a", "POST /b", "DELETE /c"]);
      expect(row("GET /a")).toHaveAttribute("aria-current", "true");
      expect(await shownOriginal(user)).toBe("curl -X GET https://api.example.com/a");
    });

    it("lists the commands that failed to parse, each with its message", async () => {
      await openPage({
        items: [ITEMS[0]!, ITEMS[1]!],
        failures: [
          { index: 1, curl: "curl nonsense one", message: "Invalid cURL command format" },
          { index: 3, curl: "curl nonsense two", message: "Unsupported option --foo" },
        ],
      });

      const alert = screen.getByRole("alert");
      expect(within(alert).getByText(/2 commands could not be parsed/)).toBeInTheDocument();
      const entries = within(alert).getAllByTestId("parse-failure");
      expect(entries[0]).toHaveTextContent("Command 2: Invalid cURL command format");
      expect(within(entries[0]!).getByTestId("parse-failure-snippet")).toHaveTextContent(
        "curl nonsense one"
      );
      // the raw command is not editable until the user asks to edit it
      expect(within(entries[0]!).queryByRole("textbox")).not.toBeInTheDocument();
      expect(
        within(entries[0]!).getByRole("button", { name: "Edit and retry command 2" })
      ).toBeInTheDocument();
      expect(entries[1]).toHaveTextContent("Command 4: Unsupported option --foo");
      // The successful commands are still there.
      expect(rowNames()).toHaveLength(2);
    });

    it("lets the user dismiss the parse errors", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS, failures: [{ index: 0, curl: "x", message: "bad" }] });

      await user.click(screen.getByRole("button", { name: "Dismiss parse errors" }));

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(rowNames()).toHaveLength(3);
    });

    it("still explains the failures when every command failed", () => {
      renderPage({ items: [], failures: [{ index: 0, curl: "x", message: "bad" }] });

      expect(screen.getByRole("heading", { name: "No Requests" })).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("Command 1: bad");
    });
  });

  describe("switching between requests", () => {
    it("shows the selected request and hides the others", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });

      await user.click(row("POST /b"));

      expect(await shownOriginal(user)).toBe("curl -X POST https://api.example.com/b");
      expect(screen.getAllByRole("button", { name: /Original cURL Command/ })).toHaveLength(1); // the other editors are hidden
      expect(row("POST /b")).toHaveAttribute("aria-current", "true");
    });

    it("keeps an edit that was applied to a field when switching away and back", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });

      await editEndpoint(user, "/a-edited");
      await user.click(row("POST /b"));
      await user.click(row("GET /a-edited"));

      // The sidebar reflects the live edit, and the editor still shows it.
      expect(rowNames()[0]).toBe("GET /a-edited");
      expect(
        screen.getAllByText("/a-edited").find((el) => el.checkVisibility?.() !== false)
      ).toBeTruthy();
    });

    it("keeps a half-typed edit (never committed) when switching away and back", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });

      await editEndpoint(user, "/half-typed", false);
      await user.click(row("POST /b"));
      expect(screen.queryByDisplayValue("/half-typed")).not.toBeVisible();
      // The list, and so Generate All, already has what was typed.
      await waitFor(() => expect(rowNames()[0]).toBe("GET /half-typed"));
      await user.click(row("GET /half-typed"));

      expect(screen.getByDisplayValue("/half-typed")).toBeVisible();
    });

    it("does not apply an edit to a different request", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });
      await user.click(row("POST /b"));

      await editEndpoint(user, "/b-edited");

      expect(rowNames()).toEqual(["GET /a", "POST /b-edited", "DELETE /c"]);
    });
  });

  describe("layout and actions", () => {
    it("lets the page scroll instead of the editor, and has one main button", () => {
      renderPage({ items: ITEMS });
      expect(screen.getByTestId("batch-editor-panel").className).not.toMatch(/overflow/);
      expect(screen.getByRole("button", { name: "Generate All" }).className).toContain("bg-primary");
      expect(screen.getByRole("button", { name: "Generate Code" }).className).not.toContain("bg-primary");
    });

    it("adds each command when several are typed into a failed one's box", async () => {
      const user = userEvent.setup();
      renderPage({ items: ITEMS, failures: [{ index: 3, curl: "curl 'https://a.example.com", message: "x" }] });
      await user.click(screen.getByRole("button", { name: "Edit and retry command 4" }));
      const area = screen.getByLabelText("cURL for command 4");
      await user.clear(area);
      await user.click(area);
      await user.paste("curl https://a.example.com\ncurl https://b.example.com");
      await user.click(screen.getByRole("button", { name: "Retry command 4" }));
      expect(screen.queryByTestId("parse-failure")).not.toBeInTheDocument();
      expect(rowNames()).toHaveLength(ITEMS.length + 2);
    });
  });

  describe("removing requests", () => {
    it("removes the request and selects its neighbour", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });

      await removeRequest(user, "GET /a");

      expect(rowNames()).toEqual(["POST /b", "DELETE /c"]);
      expect(row("POST /b")).toHaveAttribute("aria-current", "true");
      expect(await shownOriginal(user)).toBe("curl -X POST https://api.example.com/b");
    });

    it("after removing an earlier request, edits go to the request being edited, not the next one", async () => {
      // Regression: the editor was keyed by index, so after a removal it was not remounted and the
      // next edit overwrote whichever request had slid into the removed one's slot.
      const user = userEvent.setup();
      await openPage({ items: ITEMS });
      await user.click(row("POST /b"));
      await removeRequest(user, "GET /a");

      await editEndpoint(user, "/b-saved");

      expect(rowNames()).toEqual(["POST /b-saved", "DELETE /c"]);
    });

    it("removing the request currently being edited does not leak its edits into the next one", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });
      await editEndpoint(user, "/a-edited");

      await removeRequest(user, "GET /a-edited");

      expect(rowNames()).toEqual(["POST /b", "DELETE /c"]);
      expect(screen.queryByText("/a-edited")).not.toBeInTheDocument();
      expect(await shownOriginal(user)).toBe("curl -X POST https://api.example.com/b");
    });

    it("folds the list away when one request is left, and Undo brings the other back", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS.slice(0, 2) });

      await removeRequest(user, "GET /a");

      expect(screen.queryByRole("list", { name: "Requests" })).not.toBeInTheDocument();
      expect(await shownOriginal(user)).toBe("curl -X POST https://api.example.com/b");
      await user.click(await undoFor("GET /a"));
      expect(rowNames()).toEqual(["GET /a", "POST /b"]);
    });
  });

  describe("unsaved edits guard (QF-6, QR-16, QU-9)", () => {
    it("asks before leaving with edits, and keeps them when the user stays", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });
      await editEndpoint(user, "/a-edited");

      await user.click(screen.getByRole("button", { name: /Back to Playground/ }));

      expect(
        await screen.findByRole("dialog", { name: "Discard unsaved edits?" })
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(screen.queryByText("Playground route")).not.toBeInTheDocument();
      expect(rowNames()[0]).toBe("GET /a-edited");
    });

    it("leaves once the user confirms the discard", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });
      await editEndpoint(user, "/a-edited");

      await user.click(screen.getByRole("button", { name: /Back to Playground/ }));
      await user.click(await screen.findByRole("button", { name: "Discard and leave" }));

      expect(await screen.findByText("Playground route")).toBeInTheDocument();
    });

    it("does not interrupt leaving when nothing was edited", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });

      await user.click(screen.getByRole("button", { name: /Back to Playground/ }));

      expect(await screen.findByText("Playground route")).toBeInTheDocument();
    });

    it("registers a beforeunload prompt only while an edit is unsaved", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });
      const prompts = () => {
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
      expect(prompts()).toBe(false);

      await editEndpoint(user, "/a-edited");
      expect(prompts()).toBe(true);

      await editEndpoint(user, "/a");
      expect(prompts()).toBe(false);
    });

    it("marks an edited request in the list", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });
      expect(screen.queryByTestId("edited-dot")).not.toBeInTheDocument();

      await editEndpoint(user, "/a-edited");

      expect(
        within(screen.getByRole("list", { name: "Requests" })).getAllByTestId("edited-dot")
      ).toHaveLength(1);
      expect(row("GET /a-edited")).toHaveAccessibleDescription("Edited");
    });
  });

  describe("sidebar and toolbar", () => {
    it("shows the method once and names each row by its visible text (QU-20)", async () => {
      await openPage({ items: ITEMS });
      const list = screen.getByRole("list", { name: "Requests" });

      expect(list).not.toHaveTextContent(/GET\s*GET|POST\s*POST|DELETE\s*DELETE/);
      for (const label of ["GET /a", "POST /b", "DELETE /c"]) {
        const button = row(label);
        expect(button).not.toHaveAttribute("aria-label");
        expect(button).toHaveTextContent(label);
      }
    });

    it("has no Save button: edits are mirrored as they are made (QR-15)", async () => {
      await openPage({ items: ITEMS });

      expect(screen.queryByRole("button", { name: /^Save$/ })).not.toBeInTheDocument();
    });

    it("offers a request selector for small screens that switches the editor (QU-8)", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });
      const select = screen.getByRole("combobox", { name: "Request" });
      expect(select).toHaveValue(
        row("GET /a").closest("li") ? (select as HTMLSelectElement).value : ""
      );
      expect(
        within(select)
          .getAllByRole("option")
          .map((o) => o.textContent)
      ).toEqual(["GET /a", "POST /b", "DELETE /c"]);

      await user.selectOptions(select, "POST /b");

      expect(row("POST /b")).toHaveAttribute("aria-current", "true");
      expect(await shownOriginal(user)).toBe("curl -X POST https://api.example.com/b");
    });

    it("removes the selected request from the small-screen toolbar too", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });

      await user.click(screen.getByRole("button", { name: "Remove selected request" }));

      expect(rowNames()).toEqual(["POST /b", "DELETE /c"]);
    });
  });

  describe("undoing a removal (QU-9)", () => {
    it("offers Undo in a toast and puts the request back where it was, edits included", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });
      await user.click(row("POST /b"));
      await editEndpoint(user, "/b-edited");

      await removeRequest(user, "POST /b-edited");
      expect(rowNames()).toEqual(["GET /a", "DELETE /c"]);
      expect(await screen.findByText("Removed POST /b-edited")).toBeInTheDocument();

      await user.click(await undoFor("POST /b-edited"));

      expect(rowNames()).toEqual(["GET /a", "POST /b-edited", "DELETE /c"]);
      expect(row("POST /b-edited")).toHaveAttribute("aria-current", "true");
    });

    it("a restored edited request still counts as unsaved", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS });
      await editEndpoint(user, "/a-edited");
      await removeRequest(user, "GET /a-edited");
      await user.click(await undoFor("GET /a-edited"));

      await user.click(screen.getByRole("button", { name: /Back to Playground/ }));

      expect(
        await screen.findByRole("dialog", { name: "Discard unsaved edits?" })
      ).toBeInTheDocument();
    });
  });

  describe("fixing and retrying failed commands (QF-16)", () => {
    const failing = [
      { index: 1, curl: "curl bad-command", message: "Invalid cURL command format" },
    ];
    it("keeps the failed command editable, and a fixed command joins the batch", async () => {
      const user = userEvent.setup();
      await openPage({ items: [ITEMS[0]!], failures: failing });

      await user.click(screen.getByRole("button", { name: "Edit and retry command 2" }));
      const box = screen.getByRole("textbox", { name: "cURL for command 2" });
      await user.clear(box);
      await user.type(box, "curl -X PUT https://api.example.com/fixed");
      await user.click(screen.getByRole("button", { name: "Retry command 2" }));

      await waitFor(() => expect(rowNames()).toEqual(["GET /a", "PUT /fixed"]));
      expect(screen.queryByTestId("parse-failure")).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(row("PUT /fixed")).toHaveAttribute("aria-current", "true");
    });

    it("keeps the others of the same box when one of them is fixed", async () => {
      const user = userEvent.setup();
      const failed = (part: number) => ({ index: 0, part, curl: `curl "$B/${part}"`, message: "x" });
      await openPage({ items: [ITEMS[0]!], failures: [failed(1), failed(2)] });

      await user.click(screen.getByRole("button", { name: "Edit and retry command 1.2" }));
      const box = screen.getByRole("textbox", { name: "cURL for command 1.2" });
      await user.clear(box);
      await user.type(box, "curl https://api.example.com/fixed");
      await user.click(screen.getByRole("button", { name: "Retry command 1.2" }));

      await waitFor(() => expect(rowNames()).toEqual(["GET /a", "GET /fixed"]));
      expect(
        screen.getByRole("button", { name: "Edit and retry command 1.3" })
      ).toBeInTheDocument();
    });

    it("keeps the entry, with the new error, when the retry fails again", async () => {
      const user = userEvent.setup();
      await openPage({ items: ITEMS, failures: failing });

      await user.click(screen.getByRole("button", { name: "Edit and retry command 2" }));
      await user.click(screen.getByRole("button", { name: "Retry command 2" }));

      expect(await screen.findByText("No URL found in cURL command")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "cURL for command 2" })).toHaveValue(
        "curl bad-command"
      );
      expect(rowNames()).toHaveLength(3);
    });

    it("works from the empty state, when every command failed", async () => {
      const user = userEvent.setup();
      renderPage({ items: [], failures: failing });
      await user.click(screen.getByRole("button", { name: "Edit and retry command 2" }));
      const box = screen.getByRole("textbox", { name: "cURL for command 2" });
      await user.clear(box);
      await user.type(box, "curl https://api.example.com/fixed");

      await user.click(screen.getByRole("button", { name: "Retry command 2" }));

      // One request is a suite of one: the plain editor, without a list.
      expect(await screen.findByRole("button", { name: "Edit Endpoint" })).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Requests" })).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "No Requests" })).not.toBeInTheDocument();
    });
  });

  describe("Playground → Batch Editor (no route-state injection)", () => {
    const renderFlow = () =>
      renderWithProviders(
        <Routes>
          <Route path="/playground" element={<CurlPlayground />} />
          <Route path="/batch-editor" element={<BatchEditorPage />} />
          <Route path="/editor" element={<div>Single editor route</div>} />
        </Routes>,
        { routerProps: { initialEntries: ["/playground"] } }
      );

    const fill = async (user: ReturnType<typeof userEvent.setup>, values: string[]) => {
      for (let i = 1; i < values.length; i++)
        await user.click(screen.getByText("Add another cURL"));
      const boxes = screen.getAllByRole("textbox");
      for (let i = 0; i < values.length; i++) if (values[i]) await user.type(boxes[i]!, values[i]!);
    };

    it('Parse All lands on the batch editor with the parsed requests (not "No Requests")', async () => {
      const user = userEvent.setup();
      renderFlow();

      await fill(user, [
        "curl -X POST https://api.example.com/users",
        "curl -X GET https://api.example.com/orders",
      ]);
      await user.click(screen.getByRole("button", { name: /Parse All \(2\)/ }));

      expect(await screen.findByRole("list", { name: "Requests" })).toBeInTheDocument();
      expect(screen.queryByText("No Requests")).not.toBeInTheDocument();
      expect(rowNames()).toEqual(["POST /users", "GET /orders"]);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("keeps the commands that parsed and reports the one that did not", async () => {
      const user = userEvent.setup();
      renderFlow();

      await fill(user, [
        "curl https://api.example.com/users",
        "curl invalid-garbage",
        "curl https://api.example.com/orders",
      ]);
      await user.click(screen.getByRole("button", { name: /Parse All \(3\)/ }));

      await waitFor(() => expect(rowNames()).toHaveLength(2));
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Command 2: No URL found in cURL command");
      expect(within(alert).getByTestId("parse-failure-snippet")).toHaveTextContent(
        "curl invalid-garbage"
      );
    });

    it("opens the single editor, not the batch editor, for one filled and one blank entry", async () => {
      const user = userEvent.setup();
      renderFlow();

      await fill(user, ["curl https://api.example.com/users", ""]);
      await user.click(screen.getByRole("button", { name: "Parse cURL" }));

      expect(await screen.findByText("Single editor route")).toBeInTheDocument();
    });
  });
});

describe("BatchEditorPage: secrets in history.state", () => {
  const TOKEN = "batch-bearer-SECRET-123456";
  const PASSWORD = "batch-password-SECRET-987";
  const secretEntry: ParsedCurlEntry = {
    originalCurl: `curl -X POST https://api.example.com/login -H 'Authorization: Bearer ${TOKEN}'`,
    parsed: {
      method: "POST",
      base_url: "https://api.example.com",
      endpoint: "/login",
      headers: { Authorization: `Bearer ${TOKEN}` },
      data: { password: PASSWORD },
    },
  };
  const failure: BatchParseFailure = {
    index: 1,
    curl: `curl https://x -H 'X-Api-Key: ${PASSWORD}'`,
    message: "bad",
  };
  const payload = { items: [secretEntry, entry("GET", "/a")], failures: [failure] };

  beforeEach(() => {
    forgetAllLiveRequests();
    window.history.replaceState({ usr: payload, key: "b", idx: 4 }, "");
  });
  afterEach(() => window.history.replaceState(null, ""));

  const historyUsr = () => (window.history.state as { usr: unknown }).usr;
  const generateAll = () => screen.getAllByRole("button", { name: "Generate All" })[0]!;

  it("replaces the payload in history.state with a redacted copy and keeps the live values on screen", async () => {
    renderPage(payload);
    await waitFor(() =>
      expect(JSON.stringify(window.history.state)).toContain(REDACTED_PLACEHOLDER)
    );
    const stored = JSON.stringify(window.history.state);
    expect(stored).not.toContain(TOKEN);
    expect(stored).not.toContain(PASSWORD);
    expect(window.history.state).toMatchObject({ key: "b", idx: 4 });
    // the failure snippet on screen is masked too
    expect(document.body.textContent).not.toContain(PASSWORD);
    // the live editor still works with real values
    expect(generateAll()).toBeEnabled();
    expect(screen.queryByText(/redacted values? to generate code/i)).not.toBeInTheDocument();
  });

  it('shows a failed command masked, and its raw cURL only after "Edit and retry"', async () => {
    renderPage(payload);
    const row = await screen.findByTestId("parse-failure");
    expect(row).not.toHaveTextContent(PASSWORD);
    expect(within(row).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Retry command 2" })).not.toBeInTheDocument();

    await userEvent
      .setup()
      .click(within(row).getByRole("button", { name: "Edit and retry command 2" }));

    expect(within(row).getByRole("textbox", { name: "cURL for command 2" })).toHaveValue(
      failure.curl
    );
    expect(within(row).getByRole("button", { name: "Retry command 2" })).toBeInTheDocument();
  });

  it("Back/Forward within the tab restores the live values from memory", async () => {
    const first = renderPage(payload);
    await waitFor(() =>
      expect(JSON.stringify(window.history.state)).toContain(REDACTED_PLACEHOLDER)
    );
    first.unmount();

    renderPage(historyUsr() as typeof payload);
    expect(generateAll()).toBeEnabled();
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Reveal value of Authorization" }));
    expect(document.body.textContent).toContain(TOKEN);
  });

  it("after a reload only the redacted copy is left: its secrets are known by name, so Generate All works", async () => {
    const first = renderPage(payload);
    await waitFor(() =>
      expect(JSON.stringify(window.history.state)).toContain(REDACTED_PLACEHOLDER)
    );
    first.unmount();
    forgetAllLiveRequests(); // a reload starts with empty memory

    renderPage(historyUsr() as typeof payload);
    expect(generateAll()).toBeEnabled();
    expect(
      await screen.findByText(/Secret values were left out when this was saved/)
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(TOKEN);
  });
});
