import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import ImportDialog, { PASTE_DEBOUNCE_MS } from "@/components/features/import/ImportDialog";
import * as importUtils from "@/lib/parsers/importUtils";
import { render } from "../test-utils";
import postmanCollection from "../fixtures/postman-collection.json";
import relativeServerSpec from "../fixtures/openapi3-relative-server.json";

vi.mock("@/lib/parsers/importUtils", async (importOriginal) => {
  const actual = await importOriginal<typeof importUtils>();
  return { ...actual, parseInput: vi.fn(actual.parseInput) };
});

const parseInput = vi.mocked(importUtils.parseInput);
type ParseResult = Awaited<ReturnType<typeof importUtils.parseInput>>;

function setup() {
  const fns = { onOpenChange: vi.fn(), onImportSingle: vi.fn(), onImportMultiple: vi.fn() };
  render(<ImportDialog open {...fns} />);
  return fns;
}
const box = () => screen.getByPlaceholderText(/Paste your Postman Collection/);
const paste = (value: string) => fireEvent.change(box(), { target: { value } });
const pause = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const collectionNamed = (name: string, requestName: string) =>
  ({
    info: { name, schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
    item: [{ name: requestName, request: { method: "GET", url: "https://h.test/x" } }],
  }) as const;

beforeEach(() => {
  parseInput.mockClear();
});

describe("ImportDialog: typing and stale results (B13)", () => {
  it("waits for a pause in typing and parses only the last text", async () => {
    setup();
    const full = JSON.stringify(postmanCollection);
    paste(full.slice(0, 10));
    paste(full.slice(0, 20));
    paste(full);
    expect(parseInput).not.toHaveBeenCalled();
    expect(await screen.findByText("Postman Collection")).toBeInTheDocument();
    expect(parseInput).toHaveBeenCalledTimes(1);
    expect(parseInput).toHaveBeenCalledWith(full);
  });

  it("drops a slow result that comes back after newer text was parsed", async () => {
    let finishSlow: (value: ParseResult) => void = () => {};
    const slowText = JSON.stringify(collectionNamed("old", "Old request"));
    const fastText = JSON.stringify(collectionNamed("new", "New request"));
    parseInput.mockImplementationOnce(
      () =>
        new Promise<ParseResult>((done) => {
          finishSlow = done;
        })
    );
    setup();

    paste(slowText);
    await pause(PASTE_DEBOUNCE_MS + 50);
    expect(parseInput).toHaveBeenCalledTimes(1);

    paste(fastText);
    expect(await screen.findByText("New request")).toBeInTheDocument();

    await act(async () => {
      finishSlow({ format: "postman", data: JSON.parse(slowText) });
      await new Promise((done) => setTimeout(done, 20));
    });
    expect(screen.queryByText("Old request")).toBeNull();
    expect(screen.getByText("New request")).toBeInTheDocument();
  });

  it("closing during the pause cancels the pending parse", async () => {
    const { onOpenChange } = setup();
    paste(JSON.stringify(postmanCollection));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await pause(PASTE_DEBOUNCE_MS + 50);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(parseInput).not.toHaveBeenCalled();
  });

  it("clearing the box removes the results", async () => {
    setup();
    paste(JSON.stringify(postmanCollection));
    await screen.findByText("Postman Collection");
    paste("   ");
    await waitFor(() => expect(screen.queryByText("Postman Collection")).toBeNull());
  });
});

describe("ImportDialog: OpenAPI with no host (B16)", () => {
  it("says the host is a stand-in to replace", async () => {
    setup();
    paste(JSON.stringify(relativeServerSpec));
    const note = await screen.findByTestId("placeholder-host");
    expect(note).toHaveTextContent('"/api/v3" has no host');
    expect(note).toHaveTextContent("https://api.example.com stands in for it");
  });
});

describe("ImportDialog: import waits for the latest text", () => {
  it("holds the import button while new text is waiting to be parsed", async () => {
    setup();
    paste(JSON.stringify(postmanCollection));
    await screen.findByText("Postman Collection");
    const importButton = screen.getByRole("button", { name: /Import Selected/ });
    expect(importButton).toBeEnabled();
    paste(JSON.stringify(collectionNamed("edited", "Edited request")));
    expect(importButton).toBeDisabled();
    expect(await screen.findByText("Edited request")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Import Selected/ })).toBeEnabled();
  });
});
