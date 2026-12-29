/** One language for every code panel, and a status and project name that fit the request and the language. */
import { describe, expect, it } from "vitest";
import { act, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import BatchCodeGenerationDialog from "@/components/features/curl/BatchCodeGenerationDialog";
import CodeGenerationDialog from "@/components/features/curl/CodeGenerationDialog";
import LiveCodePreview from "@/components/features/curl/LiveCodePreview";
import { generatePreview } from "@/lib/codegen/preview";
import { setTargetChoice, useTargetChoice } from "@/lib/codegen/targetChoice";
import { parseCurl } from "@/lib/curl/parser";
import { useBatchEditor } from "@/lib/hooks/useBatchEditor";

const POST = parseCurl(`curl https://shop.example.com/users -d '{"a":1}'`);
const user = userEvent.setup();

describe("the language", () => {
  it("picked in one panel is the one in the others", async () => {
    const { result } = renderHook(() => useBatchEditor([{ parsed: POST, originalCurl: "" }]));
    renderWithProviders(
      <>
        <LiveCodePreview parsed={POST} onHide={() => {}} onMoreOptions={() => {}} />
        <CodeGenerationDialog open onOpenChange={() => {}} parsedData={POST} />
      </>
    );
    const live = document.getElementById("preview-target") as HTMLSelectElement;
    const dialog = document.getElementById("target") as HTMLSelectElement;
    await user.selectOptions(dialog, "python-pytest");
    expect(live.value).toBe("python-pytest");
    act(() => setTargetChoice("playwright-ts"));
    expect(dialog.value).toBe("playwright-ts");

    renderWithProviders(
      <BatchCodeGenerationDialog open onOpenChange={() => {}} items={result.current.items} />
    );
    expect((document.getElementById("batch-target") as HTMLSelectElement).value).toBe(
      "playwright-ts"
    );
  });

  it("lasts for the visit where the browser keeps nothing", () => {
    const { result } = renderHook(() => useTargetChoice());
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("blocked");
    };
    try {
      act(() => setTargetChoice("python-pytest"));
      expect(result.current).toBe("python-pytest");
    } finally {
      Storage.prototype.setItem = set;
      act(() => setTargetChoice("java-restassured"));
    }
    expect(result.current).toBe("java-restassured");
  });
});

describe("the expected status", () => {
  it("fits the method in Generate Code, until the user types one", async () => {
    const { rerender } = renderWithProviders(
      <CodeGenerationDialog open onOpenChange={() => {}} parsedData={POST} />
    );
    const status = () => screen.getByLabelText("Expected Status Code");
    expect(status()).toHaveValue(201);
    rerender(
      <CodeGenerationDialog
        open
        onOpenChange={() => {}}
        parsedData={{ ...POST, method: "DELETE" }}
      />
    );
    expect(status()).toHaveValue(204);
    await user.clear(status());
    await user.type(status(), "202");
    rerender(
      <CodeGenerationDialog open onOpenChange={() => {}} parsedData={{ ...POST, method: "PUT" }} />
    );
    expect(status()).toHaveValue(202);
  });

  it.each([
    ["java-restassured", /statusCode\(201\)|assertEquals\(.*201/],
    ["java-httpclient", /201/],
    ["playwright-ts", /toBe\(201\)/],
    ["playwright-java", /201/],
    ["python-pytest", /== 201/],
  ] as const)("is the same in the live %s code", async (target, expected) => {
    const result = await generatePreview(POST, { target, secretsAsEnv: true });
    expect(result.testCode).toMatch(expected);
  });
});

describe("the project name", () => {
  it("is not REST Assured's for another language, and stays what the user typed", async () => {
    setTargetChoice("playwright-java");
    renderWithProviders(<CodeGenerationDialog open onOpenChange={() => {}} parsedData={POST} />);
    await user.click(screen.getByRole("button", { name: /advanced/i }));
    const name = () => screen.getByLabelText(/Artifact ID/);
    expect(name()).toHaveValue("api-tests");
    act(() => setTargetChoice("java-httpclient"));
    expect(name()).toHaveValue("api-tests");
    await user.clear(name());
    await user.type(name(), "shop-tests");
    act(() => setTargetChoice("playwright-java"));
    expect(name()).toHaveValue("shop-tests");
  });
});
