/**
 * Picking a language and framework in the single and the batch code generation dialogs, and showing the files a
 * target returns.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";

// The real generators, unless a test holds the load back or makes it fail.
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

import CodeGenerationDialog from "@/components/features/curl/CodeGenerationDialog";
import BatchCodeGenerationDialog from "@/components/features/curl/BatchCodeGenerationDialog";
import ResultPanel from "@/components/features/curl/codegen/ResultPanel";
import { resultFromTarget } from "@/lib/utils/codeGeneration";
import type { ParsedCurl } from "@/types/curl";
import type { BatchItem } from "@/types/batch";

const parsed: ParsedCurl = {
  method: "GET",
  base_url: "https://shop.example.com",
  endpoint: "/orders",
};

const user = userEvent.setup();

function renderSingle(data: ParsedCurl = parsed) {
  return renderWithProviders(
    <CodeGenerationDialog open onOpenChange={vi.fn()} parsedData={data} />
  );
}

const pick = (label: string | RegExp, value: string) =>
  user.selectOptions(screen.getByLabelText(label), value);

beforeEach(() => {
  control.fail = null;
  control.gate = null;
});

describe("single request: language and framework", () => {
  it("REST Assured is picked first and asks for a generation type", () => {
    renderSingle();
    expect(screen.getByLabelText("Language & framework")).toHaveValue("java-restassured");
    expect(screen.getByText("Full Test Class")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate Code" })).toBeDisabled();
  });

  it("pytest names a module and a test, hides the Java-only settings and shows the files", async () => {
    renderSingle();
    await pick("Language & framework", "python-pytest");
    expect(screen.getByText(/A pytest test using requests/)).toBeInTheDocument();
    expect(screen.queryByText("Full Test Class")).not.toBeInTheDocument();
    expect(screen.queryByText("Generate POJO Classes")).not.toBeInTheDocument();
    expect(screen.getByText(/Test Module Name/)).toBeInTheDocument();
    expect(screen.getByText(/test_api_request/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Test framework/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Generate Code" }));
    await screen.findByText("Generated Code");
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs.some((t) => t?.includes("requirements.txt"))).toBe(true);
    expect(document.querySelector("pre")?.textContent).toContain("def test_");

    await user.click(screen.getByRole("tab", { name: /requirements\.txt/ }));
    expect(document.querySelector("pre")?.textContent).toContain("requests");
  });

  it("Playwright TypeScript names a suite", async () => {
    renderSingle();
    await pick("Language & framework", "playwright-ts");
    expect(screen.getByText(/Test Suite Name/)).toBeInTheDocument();
    expect(screen.getByText(/api-test\.spec\.ts/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Generate Code" }));
    await screen.findByText("Generated Code");
    expect(document.querySelector("pre")?.textContent).toContain("@playwright/test");
  });

  it("HttpClient keeps the Java class name and framework", async () => {
    renderSingle();
    await pick("Language & framework", "java-httpclient");
    expect(screen.getByText(/Test Class Name/)).toBeInTheDocument();
    expect(screen.getByText(/Method Name/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Generate Code" }));
    await screen.findByText("Generated Code");
    expect(document.querySelector("pre")?.textContent).toContain("HttpClient");
  });

  it("shows Generating while the generator loads, and the error if it cannot load", async () => {
    let release!: () => void;
    control.gate = new Promise((r) => (release = r));
    control.fail = new Error("offline");
    renderSingle();
    await pick("Language & framework", "playwright-java");
    await user.click(screen.getByRole("button", { name: "Generate Code" }));
    const busy = screen.getByRole("button", { name: "Generating…" });
    expect(busy).toBeDisabled();
    await act(async () => release());
    expect(
      (await screen.findAllByText(/Code could not be generated: offline/)).length
    ).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Generate Code" })).toBeEnabled();
  });

  it("drops a result that arrives after the request was edited", async () => {
    let release!: () => void;
    control.gate = new Promise((r) => (release = r));
    const { rerender } = renderSingle();
    await pick("Language & framework", "python-pytest");
    await user.click(screen.getByRole("button", { name: "Generate Code" }));
    rerender(
      <CodeGenerationDialog
        open
        onOpenChange={vi.fn()}
        parsedData={{ ...parsed, endpoint: "/orders/2" }}
      />
    );
    await act(async () => release());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("Generated Code")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate Code" })).toBeEnabled();
  });

  it("also drops a failure that arrives after the request was edited", async () => {
    let release!: () => void;
    control.gate = new Promise((r) => (release = r));
    control.fail = new Error("late");
    const { rerender } = renderSingle();
    await pick("Language & framework", "python-pytest");
    await user.click(screen.getByRole("button", { name: "Generate Code" }));
    rerender(
      <CodeGenerationDialog
        open
        onOpenChange={vi.fn()}
        parsedData={{ ...parsed, endpoint: "/orders/3" }}
      />
    );
    await act(async () => release());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(/late/)).not.toBeInTheDocument();
  });
});

const makeItem = (id: string, endpoint: string): BatchItem => ({
  id,
  originalCurl: `curl https://shop.example.com${endpoint}`,
  parsed: { method: "GET", base_url: "https://shop.example.com", endpoint },
  config: {
    option: "full",
    className: "BatchApiTest",
    methodName: `testGet_${id}`,
    assertionRequired: true,
    statusCode: "200",
    loggingRequired: true,
    needPojo: false,
  },
  name: `GET ${endpoint}`,
});

describe("batch: language and framework", () => {
  const renderBatch = (items = [makeItem("1", "/a"), makeItem("2", "/b")]) =>
    renderWithProviders(<BatchCodeGenerationDialog open onOpenChange={vi.fn()} items={items} />);

  it("shows the Java settings for REST Assured", () => {
    renderBatch();
    expect(screen.getByLabelText("Language & framework")).toHaveValue("java-restassured");
    expect(screen.getByLabelText("Test framework")).toBeInTheDocument();
    expect(screen.getByLabelText("pom.xml")).toBeInTheDocument();
    expect(screen.getByLabelText("given / when / then style")).toBeInTheDocument();
  });

  it("pytest hides the Java settings and generates one module with every test", async () => {
    renderBatch();
    await pick("Language & framework", "python-pytest");
    expect(screen.queryByLabelText("Test framework")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("pom.xml")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Java version")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("given / when / then style")).not.toBeInTheDocument();
    expect(screen.getByText("Test Module Name")).toBeInTheDocument();
    expect(screen.getByText("Tests and expected status")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Generate All" }));
    const panel = await screen.findByRole("tabpanel");
    await waitFor(() => expect(panel.textContent).toMatch(/def test_.*def test_/s));
    expect(
      screen.getAllByRole("tab").some((t) => t.textContent?.includes("requirements.txt"))
    ).toBe(true);
  });

  it("plain Java keeps the framework and Java version but has no pom choice", async () => {
    renderBatch();
    await pick("Language & framework", "playwright-java");
    expect(screen.getByLabelText("Test framework")).toBeInTheDocument();
    expect(screen.getByLabelText("Java version")).toBeEnabled();
    expect(screen.queryByLabelText("pom.xml")).not.toBeInTheDocument();
    expect(screen.getByText("Test Class Name")).toBeInTheDocument();
  });

  it("names a TypeScript suite, and says a failed request was left out", async () => {
    // Only the generator reads the transfer settings, so this request shows fine and fails to generate.
    const broken = makeItem("2", "/b");
    Object.defineProperty(broken.parsed, "transfer_config", {
      get() {
        throw new Error("unreadable");
      },
    });
    renderBatch([makeItem("1", "/a"), broken]);
    await pick("Language & framework", "playwright-ts");
    expect(screen.getByText("Test Suite Name")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Generate All" }));
    expect(
      await screen.findByText(/They were left out of the generated tests/)
    ).toBeInTheDocument();
  });
});

describe("result panel with a target's files", () => {
  it("shows each file as a tab, with its own hint, and falls back to the first file", async () => {
    const result = resultFromTarget(
      {
        files: [
          {
            tab: "test",
            label: "orders.spec.ts",
            name: "orders.spec.ts",
            content: "test()",
            language: "typescript",
          },
          { tab: "build", name: "package.json", content: "{}", hint: "Run npm install first." },
        ],
        warnings: ["A warning"],
      },
      "Orders",
      "getOrder"
    );
    const { rerender } = renderWithProviders(<ResultPanel result={result} secretValues={[]} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["orders.spec.ts", "package.json"]);
    await user.click(within(screen.getByRole("tablist")).getByText("package.json"));
    expect(screen.getByText("Run npm install first.")).toBeInTheDocument();
    expect(screen.getByText("A warning")).toBeInTheDocument();

    // A new result without the open tab shows its first file.
    rerender(
      <ResultPanel
        result={resultFromTarget(
          {
            files: [{ tab: "test", name: "test_orders.py", content: "def test_x(): pass" }],
            warnings: [],
          },
          "Orders",
          "getOrder"
        )}
        secretValues={[]}
      />
    );
    expect(document.querySelector("pre")?.textContent).toContain("def test_x");
  });
});
