/**
 * The live code beside the editor: generation a moment after each edit, the language and secrets choices it
 * remembers, the cases where it waits (redacted values, a very large body), errors, and its place in the editor.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { render } from "../test-utils";

const control = vi.hoisted(() => ({
  fail: null as null | unknown,
  gate: null as null | Promise<void>,
}));
vi.mock("@/lib/codegen/targets/load", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/codegen/targets/load")>();
  return {
    loadTarget: async (...args: Parameters<typeof actual.loadTarget>) => {
      if (control.gate) await control.gate;
      if (control.fail !== null) throw control.fail;
      return actual.loadTarget(...args);
    },
  };
});

import LiveCodePreview from "@/components/features/curl/LiveCodePreview";
import ParsedCurlEditor from "@/components/features/curl/ParsedCurlEditor";
import { generatePreview, previewForm } from "@/lib/codegen/preview";
import {
  DEFAULT_PREVIEW_SETTINGS,
  loadPreviewOpen,
  loadPreviewSettings,
  savePreviewOpen,
  savePreviewSettings,
} from "@/lib/codegen/previewSettings";
import { SPLIT_PANE_QUERY, useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { HUGE_BODY_NODES } from "@/lib/utils/bodySize";
import { REDACTED_PLACEHOLDER } from "@/lib/utils/redaction";
import type { ParsedCurl } from "@/types/curl";

const parsed: ParsedCurl = {
  method: "POST",
  base_url: "https://shop.example.com",
  endpoint: "/orders",
  headers: { "Content-Type": "application/json" },
  data: { item: "book", qty: 2 },
};

const realMatchMedia = window.matchMedia;
type Listener = () => void;
let listeners: Listener[] = [];
let wideNow = true;

/** Makes the split-pane query match (or not), with listeners a test can fire. */
function setWide(wide: boolean) {
  wideNow = wide;
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === SPLIT_PANE_QUERY && wideNow;
    },
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: (_: string, fn: Listener) => listeners.push(fn),
    removeEventListener: (_: string, fn: Listener) => {
      listeners = listeners.filter((l) => l !== fn);
    },
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const user = userEvent.setup();
/** The code the live preview shows (the editor has other <pre> blocks). */
const code = () =>
  document.querySelector("section[aria-labelledby]")?.querySelector("pre")?.textContent ??
  document.querySelector("pre")?.textContent ??
  "";

beforeEach(() => {
  localStorage.clear();
  control.fail = null;
  control.gate = null;
  listeners = [];
  setWide(true);
});

afterEach(() => {
  window.matchMedia = realMatchMedia;
});

describe("preview settings", () => {
  it("default to REST Assured with secrets from environment variables", () => {
    expect(loadPreviewSettings()).toEqual(DEFAULT_PREVIEW_SETTINGS);
    expect(DEFAULT_PREVIEW_SETTINGS.secretsAsEnv).toBe(true);
  });

  it("are remembered, and a bad stored value falls back to the default", () => {
    savePreviewSettings({ target: "python-pytest", secretsAsEnv: false });
    expect(loadPreviewSettings()).toEqual({ target: "python-pytest", secretsAsEnv: false });

    localStorage.setItem(
      "curlcraft.preview",
      JSON.stringify({ target: "cobol", secretsAsEnv: "yes" })
    );
    expect(loadPreviewSettings()).toEqual(DEFAULT_PREVIEW_SETTINGS);

    localStorage.setItem("curlcraft.preview", "{not json");
    expect(loadPreviewSettings()).toEqual(DEFAULT_PREVIEW_SETTINGS);
  });

  it("remember whether the live code is open, open by default", () => {
    expect(loadPreviewOpen()).toBe(true);
    savePreviewOpen(false);
    expect(loadPreviewOpen()).toBe(false);
    savePreviewOpen(true);
    expect(loadPreviewOpen()).toBe(true);
  });

  it("survive storage that throws", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    try {
      expect(loadPreviewSettings()).toEqual(DEFAULT_PREVIEW_SETTINGS);
      expect(loadPreviewOpen()).toBe(true);
      expect(() => savePreviewSettings(DEFAULT_PREVIEW_SETTINGS)).not.toThrow();
      expect(() => savePreviewOpen(false)).not.toThrow();
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });

  it("make a full test file", () => {
    const form = previewForm({ target: "playwright-ts", secretsAsEnv: false });
    expect(form.option).toBe("full");
    expect(form.target).toBe("playwright-ts");
    expect(form.secretsAsEnv).toBe(false);
  });
});

describe("generatePreview", () => {
  it("makes a REST Assured class", async () => {
    const result = await generatePreview(parsed, DEFAULT_PREVIEW_SETTINGS);
    expect(result.testCode).toContain("given()");
  });

  it("makes REST Assured code for a GET with no body", async () => {
    const result = await generatePreview(
      { method: "GET", base_url: "https://shop.example.com", endpoint: "/orders" },
      DEFAULT_PREVIEW_SETTINGS
    );
    expect(result.testCode).toContain(".get(");
  });

  it("makes code in the other languages", async () => {
    const result = await generatePreview(parsed, { target: "python-pytest", secretsAsEnv: true });
    expect(result.testCode).toContain("def test_");
  });
});

describe("useMediaQuery", () => {
  it("follows the query as it changes", () => {
    setWide(false);
    const { result, unmount } = renderHook(() => useMediaQuery(SPLIT_PANE_QUERY));
    expect(result.current).toBe(false);
    act(() => {
      wideNow = true;
      listeners.forEach((l) => l());
    });
    expect(result.current).toBe(true);
    unmount();
    expect(listeners).toHaveLength(0);
  });

  it("is false where the browser has no matchMedia", () => {
    // @ts-expect-error: a browser without matchMedia
    window.matchMedia = undefined;
    const { result } = renderHook(() => useMediaQuery(SPLIT_PANE_QUERY));
    expect(result.current).toBe(false);
  });
});

function renderPreview(props: Partial<Parameters<typeof LiveCodePreview>[0]> = {}) {
  const onHide = vi.fn();
  const onMoreOptions = vi.fn();
  const utils = render(
    <LiveCodePreview parsed={parsed} onHide={onHide} onMoreOptions={onMoreOptions} {...props} />
  );
  return { ...utils, onHide, onMoreOptions };
}

describe("LiveCodePreview", () => {
  it("shows the code a moment after it mounts", async () => {
    renderPreview();
    expect(screen.getByRole("heading", { name: "Live code" })).toBeInTheDocument();
    expect(screen.getByText("Generating…")).toBeInTheDocument();
    await waitFor(() => expect(code()).toContain("given()"));
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
  });

  it("changes language, remembers it and regenerates", async () => {
    renderPreview();
    await waitFor(() => expect(code()).toContain("given()"));
    await user.selectOptions(screen.getByLabelText("Language & framework"), "playwright-ts");
    await waitFor(() => expect(code()).toContain("@playwright/test"));
    expect(loadPreviewSettings().target).toBe("playwright-ts");
  });

  it("remembers the secrets choice", async () => {
    renderPreview();
    const box = screen.getByRole("checkbox", { name: "Read secrets from environment variables" });
    expect(box).toBeChecked();
    await user.click(box);
    expect(box).not.toBeChecked();
    expect(loadPreviewSettings().secretsAsEnv).toBe(false);
  });

  it("regenerates when the request changes", async () => {
    const { rerender, onHide, onMoreOptions } = renderPreview();
    await waitFor(() => expect(code()).toContain("/orders"));
    rerender(
      <LiveCodePreview
        parsed={{ ...parsed, endpoint: "/returns" }}
        onHide={onHide}
        onMoreOptions={onMoreOptions}
      />
    );
    await waitFor(() => expect(code()).toContain("/returns"));
  });

  it("keeps only the newest result when edits overlap", async () => {
    let open: () => void = () => {};
    control.gate = new Promise<void>((resolve) => (open = resolve));
    localStorage.setItem(
      "curlcraft.preview",
      JSON.stringify({ target: "python-pytest", secretsAsEnv: true })
    );
    const { rerender, onHide, onMoreOptions } = renderPreview();
    // Let the first run start and wait at the gate, then edit and let both finish.
    await new Promise((r) => setTimeout(r, 300));
    rerender(
      <LiveCodePreview
        parsed={{ ...parsed, endpoint: "/returns" }}
        onHide={onHide}
        onMoreOptions={onMoreOptions}
      />
    );
    await new Promise((r) => setTimeout(r, 300));
    control.gate = null;
    open();
    await waitFor(() => expect(code()).toContain("/returns"));
    expect(code()).not.toContain("/orders");
  });

  it("shows why code cannot be made", async () => {
    control.fail = new Error("the generator broke");
    localStorage.setItem(
      "curlcraft.preview",
      JSON.stringify({ target: "python-pytest", secretsAsEnv: true })
    );
    renderPreview();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Code could not be generated: the generator broke"
    );
    expect(screen.queryByText("Generating…")).not.toBeInTheDocument();
  });

  it("ends the error with a full stop when there is no message", async () => {
    control.fail = "nothing";
    localStorage.setItem(
      "curlcraft.preview",
      JSON.stringify({ target: "python-pytest", secretsAsEnv: true })
    );
    renderPreview();
    expect(await screen.findByRole("alert")).toHaveTextContent("Code could not be generated.");
  });

  it("shows the reason in place of code while it is blocked", async () => {
    renderPreview({ blockedReason: "Re-enter 1 redacted value to see the code." });
    expect(screen.getByText("Re-enter 1 redacted value to see the code.")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 350));
    expect(document.querySelector("pre")).toBeNull();
  });

  it("waits for Update code when the body is very large", async () => {
    const items = Array.from({ length: HUGE_BODY_NODES + 5 }, (_, i) => i);
    renderPreview({ parsed: { ...parsed, data: { items } } });
    expect(
      screen.getByText("This body is very large, so the code updates when you ask.")
    ).toBeInTheDocument();
    expect(document.querySelector("pre")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Update code" }));
    await waitFor(() => expect(code()).toContain("given()"), { timeout: 5000 });
    // The button stays, for the next update.
    await user.click(screen.getByRole("button", { name: "Update code" }));
    await waitFor(() => expect(screen.queryByText("Updating…")).not.toBeInTheDocument(), {
      timeout: 5000,
    });
  });

  it("does not regenerate a very large body on an edit made after Update code", async () => {
    const items = Array.from({ length: HUGE_BODY_NODES + 5 }, (_, i) => i);
    const big = { ...parsed, data: { items } };
    const { rerender, onHide, onMoreOptions } = renderPreview({ parsed: big });
    await user.click(screen.getByRole("button", { name: "Update code" }));
    await waitFor(() => expect(code()).toContain("given()"), { timeout: 5000 });
    const before = code();

    rerender(
      <LiveCodePreview
        parsed={{ ...big, endpoint: "/changed-endpoint" }}
        onHide={onHide}
        onMoreOptions={onMoreOptions}
      />
    );
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
    expect(code()).toBe(before);
    expect(
      screen.getByText("The request has changed since this code was made.")
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Update code" }));
    await waitFor(() => expect(code()).toContain("/changed-endpoint"), { timeout: 5000 });
  });

  it("hides and opens more options", async () => {
    const { onHide, onMoreOptions } = renderPreview();
    await user.click(screen.getByRole("button", { name: "Hide live code" }));
    expect(onHide).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: /More options/ }));
    expect(onMoreOptions).toHaveBeenCalledTimes(1);
  });
});

describe("live code in the editor", () => {
  function renderEditor(data: ParsedCurl = parsed, open = true) {
    const onOpenChange = vi.fn();
    const utils = render(
      <ParsedCurlEditor initialData={data} livePreview={{ open, onOpenChange }} />
    );
    return { ...utils, onOpenChange };
  }

  it("sits beside the editor on a wide screen", async () => {
    renderEditor();
    expect(await screen.findByRole("heading", { name: "Live code" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Live code" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await waitFor(() => expect(code()).toContain("given()"));
  });

  it("the toolbar button and the close button turn it off", async () => {
    const { onOpenChange } = renderEditor();
    await user.click(screen.getByRole("button", { name: "Live code" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await user.click(await screen.findByRole("button", { name: "Hide live code" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("the toolbar button turns it on when hidden", async () => {
    const { onOpenChange } = renderEditor(parsed, false);
    expect(screen.queryByRole("heading", { name: "Live code" })).not.toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Live code" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    await user.click(button);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
  });

  it("More options opens the Generate Code dialog", async () => {
    renderEditor();
    await user.click(await screen.findByRole("button", { name: /More options/ }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("is inert behind an open dialog, so its buttons cannot be reached", async () => {
    renderEditor();
    const section = (await screen.findByRole("heading", { name: "Live code" })).closest("section")!;
    expect(section.parentElement).not.toHaveAttribute("inert");
    await user.click(screen.getByRole("button", { name: /More options/ }));
    await screen.findByRole("dialog");
    expect(section.parentElement).toHaveAttribute("inert");
    expect(section.parentElement).toHaveAttribute("aria-hidden", "true");
  });

  it("asks for redacted values before showing code", async () => {
    renderEditor({ ...parsed, headers: { Authorization: REDACTED_PLACEHOLDER } });
    expect(
      await screen.findByText("Re-enter 1 redacted value to see the code.")
    ).toBeInTheDocument();
  });

  it("is not offered on a narrow screen", () => {
    setWide(false);
    renderEditor();
    expect(screen.queryByRole("heading", { name: "Live code" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Live code" })).not.toBeInTheDocument();
  });
});
