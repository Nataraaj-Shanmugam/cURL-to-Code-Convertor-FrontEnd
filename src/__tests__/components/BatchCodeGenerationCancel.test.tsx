import { describe, it, expect, vi, afterEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import BatchCodeGenerationDialog from "@/components/features/curl/BatchCodeGenerationDialog";
import * as runner from "@/lib/codegen/runBatch";
import type { BatchItem } from "@/types/batch";

/** A batch that reports one request done, then waits until it is stopped (or `fail` is called). */
let signals: AbortSignal[] = [];
let fail: (message: string) => void = () => {};
vi.mock("@/lib/codegen/runBatch", async (importOriginal) => {
  const actual = await importOriginal<typeof runner>();
  return {
    ...actual,
    runBatch: vi.fn(
      (_job, { onProgress, signal }: runner.RunBatchOptions) =>
        new Promise((_resolve, reject) => {
          signals.push(signal!);
          onProgress?.(1);
          signal!.addEventListener("abort", () => reject(new actual.BatchCancelledError()));
          fail = (message) => reject(new Error(message));
        })
    ),
  };
});
afterEach(() => {
  signals = [];
});

const item = (id: string, endpoint: string): BatchItem => ({
  id,
  originalCurl: `curl https://h.test${endpoint}`,
  parsed: { method: "GET", base_url: "https://h.test", endpoint },
  config: {
    option: "full",
    className: "X",
    methodName: "m",
    assertionRequired: true,
    statusCode: "200",
    loggingRequired: true,
    needPojo: false,
  },
  name: `GET ${endpoint}`,
});

function open() {
  const onOpenChange = vi.fn();
  renderWithProviders(
    <BatchCodeGenerationDialog
      open
      onOpenChange={onOpenChange}
      items={[item("1", "/a"), item("2", "/b")]}
    />
  );
  return onOpenChange;
}

describe("BatchCodeGenerationDialog: stopping a batch (B14)", () => {
  it("shows progress, and Stop ends the batch and lets it run again", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Generate All" }));

    expect(await screen.findByRole("button", { name: /Generating\.\.\. \(1\/2\)/ })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Test framework")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Stop" }));

    expect(signals[0]!.aborted).toBe(true);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Generation stopped. Nothing was generated."
    );
    expect(screen.getByRole("button", { name: "Generate All" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Generate All" }));
    expect(
      screen.queryByText("Generation stopped. Nothing was generated.")
    ).not.toBeInTheDocument();
    expect(signals).toHaveLength(2);
  });

  it("closing the dialog stops a running batch", async () => {
    const user = userEvent.setup();
    const onOpenChange = open();
    await user.click(screen.getByRole("button", { name: "Generate All" }));
    await screen.findByRole("button", { name: "Stop" });

    await user.keyboard("{Escape}");

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(signals[0]!.aborted).toBe(true);
  });

  it("shows the message when the batch fails as a whole", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Generate All" }));
    await screen.findByRole("button", { name: "Stop" });

    fail("worker crashed");

    expect(await screen.findByRole("alert")).toHaveTextContent("worker crashed");
    expect(screen.getByRole("button", { name: "Generate All" })).toBeEnabled();
  });
});
