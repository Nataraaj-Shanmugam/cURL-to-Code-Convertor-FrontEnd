/** The Playground points of the preprod test of 3.2.1: several commands in one box, and the box after Back. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import CurlPlayground from "@/components/features/curl/CurlPlayground";
import { EXAMPLE_CURLS } from "@/constants/curl";
import { loadPlaygroundDraft, savePlaygroundDraft } from "@/lib/utils/playgroundDraft";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => ({
  ...(await vi.importActual("react-router-dom")),
  useNavigate: () => mockNavigate,
}));

const user = userEvent.setup();
beforeEach(() => mockNavigate.mockClear());

const ALL = `curl 'https://shop.example.com/api/orders' \\\n  -H 'accept: application/json' ;\ncurl -X DELETE 'https://shop.example.com/api/orders/7'`;

async function paste(text: string) {
  await user.click(screen.getAllByRole("textbox")[0]!);
  await user.paste(text);
}

describe("several commands in one box", () => {
  it("are counted, and parsed into one request each", async () => {
    renderWithProviders(<CurlPlayground />);
    await paste(ALL);
    expect(screen.getByTestId("line-count")).toHaveTextContent("2 commands");
    await user.click(screen.getByRole("button", { name: "Parse All (2)" }));
    expect(mockNavigate).toHaveBeenCalledWith("/batch-editor", {
      state: {
        failures: [],
        items: [
          expect.objectContaining({
            parsed: expect.objectContaining({ method: "GET", endpoint: "/api/orders" }),
          }),
          expect.objectContaining({
            parsed: expect.objectContaining({ method: "DELETE", endpoint: "/api/orders/7" }),
          }),
        ],
      },
    });
  });

  it("each keep their own box and error when one is broken", async () => {
    renderWithProviders(<CurlPlayground />);
    await paste(
      `curl "https://shop.example.com/a \\\n  -H "x: 1"\nwget https://shop.example.com/b\ncurl https://`
    );
    await user.click(screen.getByRole("button", { name: "Parse All (2)" }));
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
    expect(
      screen.getByText(/^cURL command 1: A double quote \("\) on line 1 after curl/)
    ).toBeInTheDocument();
    expect(screen.getByText(/^cURL command 2: /)).toBeInTheDocument();
  });

  it("do not stop the good ones from opening when one of them is broken", async () => {
    renderWithProviders(<CurlPlayground />);
    await paste(`curl 'https://shop.example.com/a\n${ALL}`);
    await user.click(screen.getByRole("button", { name: "Parse All (3)" }));
    const { state } = mockNavigate.mock.calls[0]![1] as {
      state: { items: unknown[]; failures: { index: number }[] };
    };
    expect(state.items).toHaveLength(2);
    expect(state.failures.map((f) => f.index)).toEqual([0]);
  });
});

describe("another program's command", () => {
  it("is turned away with what to do", async () => {
    renderWithProviders(<CurlPlayground />);
    await paste("wget https://shop.example.com");
    await user.click(screen.getByRole("button", { name: "Parse cURL" }));
    expect(
      screen.getByText('This starts with "wget", not curl. Paste a command that starts with curl.')
    ).toBeInTheDocument();
  });
});

describe("the boxes after Back", () => {
  it("hold what was in them, in memory only", async () => {
    const { unmount } = renderWithProviders(<CurlPlayground />);
    await paste(`curl https://shop.example.com -H 'Authorization: Bearer fake-token-1'`);
    await user.click(screen.getByRole("button", { name: "Add another cURL" }));
    unmount();
    renderWithProviders(<CurlPlayground />);
    const boxes = screen.getAllByRole("textbox");
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toHaveValue(
      `curl https://shop.example.com -H 'Authorization: Bearer fake-token-1'`
    );
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain("fake-token-1");
  });

  it("are empty again after Reset", async () => {
    const { unmount } = renderWithProviders(<CurlPlayground />);
    await paste("curl https://shop.example.com");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    unmount();
    expect(loadPlaygroundDraft().boxes).toEqual([]);
  });

  it("forget a draft of blank boxes", () => {
    savePlaygroundDraft({ boxes: [{ value: "curl https://shop.example.com" }] });
    savePlaygroundDraft({ boxes: [{ value: "  " }, { value: "" }] });
    expect(loadPlaygroundDraft().boxes).toEqual([]);
  });
});

describe("the examples", () => {
  it("do not repeat the method their badge shows", () => {
    for (const { label, method } of EXAMPLE_CURLS)
      expect(label.toUpperCase().split(" "), label).not.toContain(method);
    expect(new Set(EXAMPLE_CURLS.map((e) => e.label)).size).toBe(EXAMPLE_CURLS.length);
  });
});
