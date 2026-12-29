/** The editor points of the preprod test of 3.2.1: editing keys, values not saved yet, what is shown and offered. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import ParsedCurlEditor from "@/components/features/curl/ParsedCurlEditor";
import { parseCurl } from "@/lib/curl/parser";
import { SPLIT_PANE_QUERY } from "@/lib/hooks/useMediaQuery";
import {
  REDACTED_PLACEHOLDER,
  countVisibleRedactions,
  redactParsedCurl,
} from "@/lib/utils/redaction";
import type { ParsedCurl } from "@/types/curl";

const POST = `curl -X POST "https://shop.example.com/orders?page=1" -H "Content-Type: application/json" -H "X-Trace: one" -d '{"item":"book","qty":2,"to":{"city":"Pune"}}'`;
const user = userEvent.setup();

const show = (
  curl: string | ParsedCurl,
  props: Partial<Parameters<typeof ParsedCurlEditor>[0]> = {}
) =>
  renderWithProviders(
    <ParsedCurlEditor initialData={typeof curl === "string" ? parseCurl(curl) : curl} {...props} />
  );
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const box = (label: string) => screen.getByLabelText(`Value of ${label}`);

describe("editing a value by keyboard", () => {
  it("puts the cursor in the box, saves on Enter and goes back to the pencil", async () => {
    show(POST);
    await user.click(button("Edit X-Trace"));
    expect(box("X-Trace")).toHaveFocus();
    await user.clear(box("X-Trace"));
    await user.type(box("X-Trace"), "two{Enter}");
    expect(screen.queryByLabelText("Value of X-Trace")).toBeNull();
    expect(screen.getByText("two")).toBeInTheDocument();
    expect(button("Edit X-Trace")).toHaveFocus();
    expect(button("Undo")).toBeEnabled();
  });

  it("puts the old value back on Esc", async () => {
    show(POST);
    await user.click(button("Edit X-Trace"));
    await user.type(box("X-Trace"), "zzz{Escape}");
    expect(screen.queryByLabelText("Value of X-Trace")).toBeNull();
    expect(screen.getByText("one")).toBeInTheDocument();
    expect(button("Undo")).toBeDisabled();
    // Opened again, the box holds the stored value, not the one that was given up.
    await user.click(button("Edit X-Trace"));
    expect(box("X-Trace")).toHaveValue("one");
  });

  it("does the same for a body value, and for a whole object with Ctrl+Enter", async () => {
    const onChange = vi.fn();
    show(POST, { onChange });
    await user.click(button("Edit qty"));
    expect(box("qty")).toHaveFocus();
    await user.clear(box("qty"));
    await user.type(box("qty"), "5{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ qty: 5 }) })
    );

    await user.click(button("Edit to"));
    expect(box("to")).toHaveFocus();
    await user.clear(box("to"));
    await user.click(box("to"));
    await user.paste('{"city":');
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(box("to")).toBeInTheDocument(); // not JSON yet
    await user.paste('"Delhi"}');
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(screen.queryByLabelText("Value of to")).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { item: "book", qty: 5, to: { city: "Delhi" } } })
    );
  });

  it("edits a text body with the same keys", async () => {
    show(`curl https://shop.example.com -H 'Content-Type: application/xml' -d '<a>1</a>'`);
    await user.click(button("Edit body"));
    const area = box("body");
    expect(area).toHaveFocus();
    await user.clear(area);
    await user.type(area, "<a>2</a>{Enter}");
    expect(area).toHaveValue("<a>2</a>\n");
    await user.keyboard("{Escape}");
    expect(screen.getByText("<a>1</a>")).toBeInTheDocument();
  });

  it("adds an entry on Enter, but replaces one only on a press", async () => {
    const onChange = vi.fn();
    show(POST, { onChange });
    await user.click(button("Add Entry to Headers"));
    await user.type(screen.getByLabelText("Key"), "X-New");
    await user.type(screen.getByLabelText("Value"), "yes{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ headers: expect.objectContaining({ "X-New": "yes" }) })
    );
    onChange.mockClear();
    await user.click(button("Add Entry to Headers"));
    await user.type(screen.getByLabelText("Key"), "x-new");
    await user.type(screen.getByLabelText("Value"), "no{Enter}{Enter}");
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent(
      "already exists"
    );
    expect(onChange).not.toHaveBeenCalled();
    await user.click(button("Replace"));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("a value typed but not saved", () => {
  const narrow = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      ...narrow(query),
      matches: query === SPLIT_PANE_QUERY,
    })) as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = narrow;
  });

  it("is in the live code, in Generate Code and in what the owner is told", async () => {
    const onChange = vi.fn();
    show(POST, { onChange, livePreview: { open: true, onOpenChange: () => {} } });
    await user.click(button("Edit Endpoint"));
    await user.clear(box("Endpoint"));
    await user.type(box("Endpoint"), "/orders/typed");
    await waitFor(() => expect(screen.getByRole("tabpanel")).toHaveTextContent("/orders/typed"), {
      timeout: 5000,
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          endpoint: "/orders/typed",
          url: "https://shop.example.com/orders/typed?page=1",
        })
      )
    );

    await user.click(button("Generate Code"));
    const dialog = await screen.findByRole("dialog", {}, { timeout: 5000 });
    await user.click(within(dialog).getByRole("button", { name: "Generate Code" }));
    expect(await within(dialog).findByRole("tabpanel")).toHaveTextContent("/orders/typed");
  }, 20_000);

  it("leaves the code as it was while an object's JSON is half typed", async () => {
    const onChange = vi.fn();
    show(POST, { onChange });
    await user.click(button("Edit to"));
    await user.type(box("to"), "{Backspace}");
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("a box that is open but not typed in", () => {
  it("shows and keeps what Undo brings back", async () => {
    const onChange = vi.fn();
    show(POST, { onChange });
    await user.click(button("Edit X-Trace"));
    await user.clear(box("X-Trace"));
    await user.type(box("X-Trace"), "two{Enter}");
    await user.click(button("Edit X-Trace"));
    await user.click(button("Undo"));
    expect(box("X-Trace")).toHaveValue("one");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ headers: expect.objectContaining({ "X-Trace": "one" }) })
    );
  });

  it("does not undo a new address typed in another box", async () => {
    const onChange = vi.fn();
    show(POST, { onChange });
    await user.click(button("Edit Base URL"));
    await user.click(button("Edit Endpoint"));
    await user.clear(box("Endpoint"));
    await user.type(box("Endpoint"), "https://b.example.com/things{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ base_url: "https://b.example.com", endpoint: "/things" })
    );
  });
});

describe("a list or an object in a section", () => {
  it("is saved as JSON or not at all", async () => {
    const onChange = vi.fn();
    show("curl 'https://shop.example.com/x?tag=a&tag=b'", { onChange });
    await user.click(button("Edit tag"));
    await user.clear(box("tag"));
    await user.click(box("tag"));
    await user.paste('["a",');
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(screen.getByRole("alert")).toHaveTextContent("not valid JSON");
    expect(button("Save tag")).toBeDisabled();
    expect(box("tag")).toHaveAccessibleDescription(/not valid JSON/);
    expect(onChange).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(button("Edit tag")).toHaveFocus();
    await user.click(button("Edit tag"));
    await user.clear(box("tag"));
    await user.click(box("tag"));
    await user.paste('["a",');
    await user.paste('"c"]');
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ query_params: { tag: ["a", "c"] } })
    );
  });
});

describe("what the editor shows", () => {
  it("shows the address once, with nothing to tick on what a request can't do without", () => {
    show(POST);
    expect(screen.getByText("https://shop.example.com")).toBeInTheDocument();
    expect(screen.getByText("/orders")).toBeInTheDocument();
    expect(screen.queryByText("URL")).toBeNull();
    expect(button("Edit Method")).toBeInTheDocument();
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeEnabled();
  });

  it("still shows the URL where its parts are missing", () => {
    show({ method: "GET", url: "{{host}}/orders" } as ParsedCurl);
    expect(button("Edit URL")).toBeInTheDocument();
  });

  it("asks only for values that have a box: not for the hidden URL, not for a note", () => {
    const saved = redactParsedCurl(
      parseCurl(`curl "https://user:fake-pass-1@shop.example.com/orders?api_key=fake-key-1" --foo`)
    );
    expect(JSON.stringify(saved.url)).toContain(REDACTED_PLACEHOLDER);
    show(saved);
    const rows = screen.getAllByText("Redacted: re-enter value").length;
    expect(countVisibleRedactions(saved)).toBe(rows);
    expect(screen.getByRole("alert")).toHaveTextContent(`Re-enter ${rows} redacted value`);
  });

  it("shows the parser's warnings as notes, not as request data", () => {
    show(`curl https://a.example.com https://b.example.com?token=fake-token-1 --foo`);
    const notes = screen.getByRole("status", { name: "Notes on this command" });
    expect(notes).toHaveTextContent("Only the first URL is used");
    expect(notes).toHaveTextContent("--foo");
    expect(notes).not.toHaveTextContent("fake-token-1");
    expect(screen.queryByRole("button", { name: "Warnings" })).toBeNull();
    expect(screen.queryByText("Item 0")).toBeNull();
  });

  it("gives a certificate key a row to type it in again after a reload", async () => {
    const saved = redactParsedCurl(
      parseCurl(`curl -k https://shop.example.com --cert client.pem --key client.key`)
    );
    const before = countVisibleRedactions(saved);
    expect(before).toBeGreaterThan(0);
    show(saved);
    expect(button("Generate Code")).toBeDisabled();
    // The switch stays a chip; the files are rows.
    expect(button("Delete flag Skip certificate check")).toBeInTheDocument();
    for (let i = 0; i < before; i++) {
      const row = screen
        .getAllByText("Redacted: re-enter value")[0]!
        .closest("div.grid") as HTMLElement;
      await user.click(within(row).getByRole("button", { name: /^Edit / }));
      // The box opens with the placeholder selected, so typing replaces it.
      await user.keyboard("client.key{Enter}");
    }
    expect(button("Generate Code")).toBeEnabled();
  });

  it("mentions secrets in the saved-copy note only when there are some", () => {
    const persistence = { state: "saved" as const, onClear: () => {} };
    const { unmount } = show(`curl https://shop.example.com`, {
      persistence,
      originalCurl: "curl https://shop.example.com",
    });
    expect(screen.getByText(/is kept for this browser session/)).not.toHaveTextContent(/secret/);
    unmount();
    show(`curl https://shop.example.com -H "Authorization: Bearer fake-token-1"`, { persistence });
    expect(screen.getByText(/is kept for this browser session/)).toHaveTextContent(
      "(re-enter the secrets)"
    );
  });

  it("has one main action in the batch editor", () => {
    show(POST, { quietGenerate: true });
    expect(button("Generate Code").className).not.toContain("bg-primary");
  });
});

describe("Add Section > Request Body", () => {
  // jsdom has no scrollIntoView, which the open select calls.
  beforeAll(() => {
    Element.prototype.scrollIntoView ??= () => {};
  });

  async function addBody(text: string) {
    await user.click(button(/^Add Section/));
    await user.click(screen.getByLabelText("Select Section"));
    await user.click(await screen.findByRole("option", { name: "Request Body" }));
    expect(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Add Section" })
    ).toBeDisabled();
    await user.click(screen.getByLabelText("Body"));
    await user.paste(text);
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Add Section" })
    );
  }

  it.each([
    ['{"name": "Asha"}', { data: { name: "Asha" }, data_type: "json" }, "application/json"],
    [
      "a=1&b=2",
      { data: "a=1&b=2", data_type: "form-urlencoded" },
      "application/x-www-form-urlencoded",
    ],
    ["<a>1</a>", { data: "<a>1</a>", data_type: "raw" }, "application/xml"],
    ["hello", { data: "hello", data_type: "raw" }, "text/plain"],
  ])("adds %s with its content type", async (text, body, type) => {
    const onChange = vi.fn();
    show("curl -X POST https://shop.example.com/users", { onChange });
    await addBody(text);
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ ...body, headers: { "Content-Type": type } })
    );
    expect(button("Request Body")).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps a content type that is there", async () => {
    const onChange = vi.fn();
    show(
      `curl -X POST https://shop.example.com/users -H 'content-type: application/vnd.api+json'`,
      { onChange }
    );
    await addBody("[1]");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: [1],
        headers: { "content-type": "application/vnd.api+json" },
      })
    );
  });
});
