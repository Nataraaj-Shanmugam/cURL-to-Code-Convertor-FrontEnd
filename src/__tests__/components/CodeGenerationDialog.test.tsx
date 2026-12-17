import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";

// Real browser generation, unless a test makes it throw.
const control = vi.hoisted(() => ({ fail: null as null | unknown }));
vi.mock("@/lib/codegen", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/codegen")>();
  return {
    ...actual,
    generateResponse: (...args: Parameters<typeof actual.generateResponse>) => {
      if (control.fail !== null) throw control.fail;
      return actual.generateResponse(...args);
    },
  };
});

import CodeGenerationDialog from "@/components/features/curl/CodeGenerationDialog";
import { loadCodegenChoices } from "@/lib/utils/codegenChoices";
import type { ParsedCurl } from "@/types/curl";

const mockParsedData: ParsedCurl = {
  method: "POST",
  base_url: "https://api.example.com",
  endpoint: "/users",
  headers: {
    "Content-Type": "application/json",
    Authorization: "Bearer token",
  },
  data: { name: "John", email: "john@example.com" },
  query_params: { page: "1" },
};

describe("CodeGenerationDialog", () => {
  const user = userEvent.setup();
  const mockOnOpenChange = vi.fn();

  const renderDialog = (open = true) => {
    return renderWithProviders(
      <CodeGenerationDialog
        open={open}
        onOpenChange={mockOnOpenChange}
        parsedData={mockParsedData}
      />
    );
  };

  beforeEach(() => {
    mockOnOpenChange.mockClear();
    control.fail = null;
  });

  describe("config step", () => {
    it("should render dialog title", () => {
      renderDialog();

      expect(screen.getByText("Code Generation Configuration")).toBeInTheDocument();
    });

    it("should render generation type options", () => {
      renderDialog();

      expect(screen.getByText("Full Test Class")).toBeInTheDocument();
      expect(screen.getByText("Test Method Only")).toBeInTheDocument();
    });

    it("should show config options after selecting generation type", async () => {
      renderDialog();

      const fullRadio = screen.getByLabelText(/Full Test Class/);
      await user.click(fullRadio);

      expect(screen.getByText("Configuration")).toBeInTheDocument();
      expect(screen.getByLabelText(/Test Class Name/)).toBeInTheDocument();
      expect(screen.getByLabelText(/Method Name/)).toBeInTheDocument();
    });

    it("should show POJO options when POJO checkbox is checked", async () => {
      renderDialog();

      const fullRadio = screen.getByLabelText(/Full Test Class/);
      await user.click(fullRadio);

      const pojoCheckbox = screen.getByText("Generate POJO Classes");
      await user.click(pojoCheckbox);

      expect(screen.getByText(/POJO Class Name/)).toBeInTheDocument();
    });

    it("should show assertion status code input when assertions enabled", async () => {
      renderDialog();

      const fullRadio = screen.getByLabelText(/Full Test Class/);
      await user.click(fullRadio);

      expect(screen.getByText("Expected Status Code")).toBeInTheDocument();
    });

    it("opens on Full Test Class, ready to generate", () => {
      renderDialog();

      expect(screen.getByLabelText(/Full Test Class/)).toBeChecked();
      const generateButton = screen.getByText("Generate Code").closest("button");
      expect(generateButton).toBeEnabled();
    });

    it("should enable Generate button when option is selected", async () => {
      renderDialog();

      const fullRadio = screen.getByLabelText(/Full Test Class/);
      await user.click(fullRadio);

      expect(screen.getByText("Generate Code").closest("button")).toBeEnabled();
    });

    it("remembers the last generation type and language", async () => {
      const first = renderDialog();
      await user.click(screen.getByLabelText(/Test Method Only/));
      first.unmount();

      renderDialog();
      expect(screen.getByLabelText(/Test Method Only/)).toBeChecked();
      expect(loadCodegenChoices()).toEqual({ option: "method", target: "java-restassured" });

      await user.selectOptions(screen.getByLabelText("Language & framework"), "python-pytest");
      expect(loadCodegenChoices().target).toBe("python-pytest");
    });

    it("should have default values for class and method names", async () => {
      renderDialog();

      const fullRadio = screen.getByLabelText(/Full Test Class/);
      await user.click(fullRadio);

      const classInput = screen.getByDisplayValue("ApiTest");
      const methodInput = screen.getByDisplayValue("testApiRequest");

      expect(classInput).toBeInTheDocument();
      expect(methodInput).toBeInTheDocument();
    });

    it("should allow changing class and method names", async () => {
      renderDialog();

      const fullRadio = screen.getByLabelText(/Full Test Class/);
      await user.click(fullRadio);

      const classInput = screen.getByDisplayValue("ApiTest");
      await user.clear(classInput);
      await user.type(classInput, "UserApiTest");

      expect(classInput).toHaveValue("UserApiTest");
    });

    it("should not show class name input for method-only generation", async () => {
      renderDialog();

      const methodRadio = screen.getByLabelText(/Test Method Only/);
      await user.click(methodRadio);

      expect(screen.queryByLabelText(/Test Class Name/)).not.toBeInTheDocument();
      expect(screen.getByLabelText(/Method Name/)).toBeInTheDocument();
    });
  });

  describe("code generation (in the browser)", () => {
    it("generates in the page and displays the results, with no network call", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      renderDialog();

      const fullRadio = screen.getByLabelText(/Full Test Class/);
      await user.click(fullRadio);

      const generateButton = screen.getByText("Generate Code").closest("button")!;
      await user.click(generateButton);

      await waitFor(() => {
        expect(screen.getByText("Generated Code")).toBeInTheDocument();
      });

      // Should show test code tab; the POM comes from the backend, so there is none unless it was asked for
      expect(screen.getByText("Test Code")).toBeInTheDocument();
      expect(screen.queryByText(/pom\.xml/)).not.toBeInTheDocument();
      expect(document.querySelector("pre")?.textContent).toContain('"https://api.example.com"');
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    });

    it("should show POJO tab when POJO generation is enabled", async () => {
      renderDialog();

      const fullRadio = screen.getByLabelText(/Full Test Class/);
      await user.click(fullRadio);

      const pojoCheckbox = screen.getByText("Generate POJO Classes");
      await user.click(pojoCheckbox);

      const generateButton = screen.getByText("Generate Code").closest("button")!;
      await user.click(generateButton);

      await waitFor(() => {
        expect(screen.getByText("POJO Classes")).toBeInTheDocument();
      });
    });

    it.each([
      [new Error("Unsupported body"), "Code could not be generated: Unsupported body"],
      ["not an Error", "Code could not be generated."],
    ])(
      "shows an error and stays on the settings when generation throws (%s)",
      async (thrown, message) => {
        control.fail = thrown;
        renderDialog();
        await user.click(screen.getByLabelText(/Full Test Class/));
        await user.click(screen.getByRole("button", { name: /^Generate Code$/ }));

        expect(screen.getAllByText((content) => content.includes(message)).length).toBeGreaterThan(
          0
        );
        expect(screen.getByText("Code Generation Configuration")).toBeInTheDocument();
      }
    );
  });

  describe("result step", () => {
    const generateCode = async () => {
      renderDialog();

      const fullRadio = screen.getByLabelText(/Full Test Class/);
      await user.click(fullRadio);

      const generateButton = screen.getByText("Generate Code").closest("button")!;
      await user.click(generateButton);

      await waitFor(() => {
        expect(screen.getByText("Generated Code")).toBeInTheDocument();
      });
    };

    it("should have a plain Copy button when the token is read from the environment", async () => {
      await generateCode();

      // The bearer token is read from API_TOKEN by default, so the code holds no secret to redact.
      expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Copy with secrets" })).not.toBeInTheDocument();
    });

    it("should offer Copy redacted when the token is written into the code", async () => {
      renderDialog();
      await user.click(screen.getByLabelText(/Full Test Class/));
      await user.click(
        screen.getByRole("checkbox", { name: "Read secrets from environment variables" })
      );
      await user.click(screen.getByText("Generate Code").closest("button")!);
      await waitFor(() => expect(screen.getByText("Generated Code")).toBeInTheDocument());

      expect(screen.getByRole("button", { name: "Copy redacted" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Copy with secrets" })).toBeInTheDocument();
    });

    it("should have Download button for full test class", async () => {
      await generateCode();

      expect(screen.getByText("Download")).toBeInTheDocument();
    });

    it("should have Back to Config button", async () => {
      await generateCode();

      const backButton = screen.getByText("← Back to Config");
      expect(backButton).toBeInTheDocument();
    });

    it("should go back to config step on Back button click", async () => {
      await generateCode();

      const backButton = screen.getByText("← Back to Config");
      await user.click(backButton);

      expect(screen.getByText("Code Generation Configuration")).toBeInTheDocument();
    });

    it("should have Feedback button", async () => {
      await generateCode();

      expect(screen.getByText("Feedback")).toBeInTheDocument();
    });

    it("shows the generated POM in its own tab", async () => {
      renderDialog();
      await user.click(screen.getByLabelText(/Full Test Class/));
      await user.click(screen.getByRole("button", { name: /Maven & advanced/ }));
      await user.click(screen.getByRole("checkbox", { name: "Generate pom.xml" }));
      await user.click(screen.getByRole("button", { name: /^Generate Code$/ }));
      await screen.findByText("Generated Code", { exact: true });

      await user.click(screen.getByRole("tab", { name: "pom.xml" }));
      const pre = document.querySelector("pre");
      expect(pre?.textContent).toContain("maven-surefire-plugin");
      expect(pre?.textContent).toContain("rest-assured");
      expect(pre?.textContent).toContain("testng");
    });
  });

  describe("dialog lifecycle", () => {
    it("should not render when closed", () => {
      renderDialog(false);

      expect(screen.queryByText("Code Generation Configuration")).not.toBeInTheDocument();
    });

    it("should reset state on close", async () => {
      renderDialog();

      // Select an option
      const fullRadio = screen.getByLabelText(/Full Test Class/);
      await user.click(fullRadio);

      // Close the dialog
      const cancelButton = screen.getByText("Cancel");
      await user.click(cancelButton);

      expect(mockOnOpenChange).toHaveBeenCalledWith(false);
    });
  });
});
