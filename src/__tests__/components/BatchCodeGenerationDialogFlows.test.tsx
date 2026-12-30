import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import BatchCodeGenerationDialog from "@/components/features/curl/BatchCodeGenerationDialog";
import * as batch from "@/lib/codegen/batch";
import type { BatchItem } from "@/types/batch";
import type { ParsedCurl } from "@/types/curl";

// These tests mount the dialog and type into several inputs; allow for a busy machine.
vi.setConfig({ testTimeout: 30_000 });

/** Requests whose generation is made to fail, by name, with the message to fail with. */
const failures = new Map<string, string>();
vi.mock("@/lib/codegen/batch", async (importOriginal) => {
  const actual = await importOriginal<typeof batch>();
  return {
    ...actual,
    generateBatchItem: vi.fn((job: batch.BatchJob, index: number, registry: never[]) => {
      const item = job.items[index]!;
      const message = failures.get(item.name);
      return message !== undefined
        ? { ok: false, name: item.name, message }
        : actual.generateBatchItem(job, index, registry);
    }),
  };
});
const generateBatchItem = vi.mocked(batch.generateBatchItem);
afterEach(() => {
  failures.clear();
  generateBatchItem.mockClear();
});
/** The jobs the dialog ran, one entry per request. */
const sentItems = () => generateBatchItem.mock.calls.map(([job, index]) => job.items[index]!);

const makeItem = (
  id: string,
  method: string,
  endpoint: string,
  extra: Partial<ParsedCurl> = {}
): BatchItem => ({
  id,
  originalCurl: `curl -X ${method} https://api.example.com${endpoint}`,
  parsed: { method, base_url: "https://api.example.com", endpoint, ...extra },
  name: `${method} ${endpoint}`,
});

const open = (items: BatchItem[]) =>
  renderWithProviders(<BatchCodeGenerationDialog open onOpenChange={vi.fn()} items={items} />);

const generateBtn = () => screen.getByRole("button", { name: "Generate All" });
const methodInput = (name: string) =>
  screen.getByRole("textbox", { name: `Method name for ${name}` });
const statusInput = (name: string) =>
  screen.getByRole("spinbutton", { name: `Expected status for ${name}` });

const ITEMS = () => [makeItem("1", "GET", "/users"), makeItem("2", "POST", "/users")];

describe("BatchCodeGenerationDialog validation (QF-7, QS-8)", () => {
  it("rejects an empty method name, a name with spaces and duplicates, and a bad class name", async () => {
    const user = userEvent.setup();
    open(ITEMS());
    expect(generateBtn()).toBeEnabled();

    await user.clear(methodInput("GET /users"));
    expect(generateBtn()).toBeDisabled();
    expect(screen.getByText("Required")).toBeInTheDocument();
    expect(methodInput("GET /users")).toHaveAttribute("aria-invalid", "true");

    await user.type(methodInput("GET /users"), "same name");
    expect(screen.getByText(/valid Java identifier/)).toBeInTheDocument();
    expect(generateBtn()).toBeDisabled();

    await user.clear(methodInput("GET /users"));
    await user.type(methodInput("GET /users"), "dup");
    await user.clear(methodInput("POST /users"));
    await user.type(methodInput("POST /users"), "dup");
    expect(screen.getByText("Already used by another request")).toBeInTheDocument();
    expect(generateBtn()).toBeDisabled();

    await user.clear(methodInput("POST /users"));
    await user.type(methodInput("POST /users"), "other");
    expect(generateBtn()).toBeEnabled();

    const className = screen.getByLabelText("Test Class Name");
    await user.clear(className);
    await user.type(className, "My Test Class");
    expect(generateBtn()).toBeDisabled();
    await user.click(generateBtn());
    expect(generateBatchItem).not.toHaveBeenCalled();

    await user.clear(className);
    await user.type(className, "MyTestClass");
    await user.click(generateBtn());
    expect(await screen.findByRole("tabpanel")).toHaveTextContent(/public class MyTestClass/);
    expect(sentItems().map((i) => i.methodName)).toEqual(["dup", "other"]);
  });
});

describe("BatchCodeGenerationDialog suggested names (QF-21)", () => {
  it("derives method names from the current method and endpoint, uniquely", () => {
    const edited = makeItem("1", "PUT", "/v2/people");
    open([edited, makeItem("2", "PUT", "/v2/people")]);

    const inputs = screen.getAllByRole("textbox", { name: /Method name for/ });
    expect(inputs.map((i) => (i as HTMLInputElement).value)).toEqual([
      "testPut_v2_people",
      "testPut_v2_people_2",
    ]);
  });
});

describe("BatchCodeGenerationDialog expected status (T29, QF-20)", () => {
  it("defaults to 201 for POST, 204 for DELETE and 200 otherwise, and sends them", async () => {
    const user = userEvent.setup();
    open([
      makeItem("1", "GET", "/a"),
      makeItem("2", "POST", "/b"),
      makeItem("3", "DELETE", "/c"),
      makeItem("4", "PUT", "/d"),
    ]);

    expect(
      ["GET /a", "POST /b", "DELETE /c", "PUT /d"].map(
        (n) => (statusInput(n) as HTMLInputElement).value
      )
    ).toEqual(["200", "201", "204", "200"]);
    await user.click(generateBtn());
    expect(await screen.findByRole("tabpanel")).toHaveTextContent(/public class BatchApiTest/);
    expect(sentItems().map((i) => i.statusCode)).toEqual(["200", "201", "204", "200"]);
  });

  it("lets one row override its status without touching the others", async () => {
    const user = userEvent.setup();
    open(ITEMS());

    await user.clear(statusInput("POST /users"));
    await user.type(statusInput("POST /users"), "202");
    await user.click(generateBtn());
    expect(await screen.findByRole("tabpanel")).toHaveTextContent(/public class BatchApiTest/);

    expect(sentItems().map((i) => i.statusCode)).toEqual(["200", "202"]);
  });

  it("refuses an empty status or one outside 100-599", async () => {
    const user = userEvent.setup();
    open(ITEMS());

    await user.clear(statusInput("GET /users"));
    expect(screen.getByText("Required")).toBeInTheDocument();
    expect(generateBtn()).toBeDisabled();

    await user.type(statusInput("GET /users"), "999");
    expect(screen.getByText(/100 to 599/)).toBeInTheDocument();
    expect(statusInput("GET /users")).toHaveAttribute("aria-invalid", "true");
    expect(generateBtn()).toBeDisabled();
    expect(generateBatchItem).not.toHaveBeenCalled();

    await user.clear(statusInput("GET /users"));
    await user.type(statusInput("GET /users"), "404");
    expect(generateBtn()).toBeEnabled();
  });
});

describe("BatchCodeGenerationDialog failures (QF-8)", () => {
  it("shows an error and stays on the config step when every request fails", async () => {
    const user = userEvent.setup();
    failures.set("GET /users", "boom").set("POST /users", "boom");
    open(ITEMS());

    await user.click(generateBtn());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Code generation failed for all 2 requests");
    expect(alert).toHaveTextContent("GET /users: boom");
    expect(alert).toHaveTextContent("POST /users: boom");
    expect(screen.queryByText("Generated Batch Code")).not.toBeInTheDocument();
    expect(generateBtn()).toBeEnabled(); // can be retried
  });

  it("says so for a single request that fails", async () => {
    const user = userEvent.setup();
    failures.set("GET /users", "boom");
    open([makeItem("1", "GET", "/users")]);

    await user.click(generateBtn());

    expect(await screen.findByRole("alert")).toHaveTextContent("Code generation failed.");
  });

  it("warns on the result step, naming the requests that failed, when only some fail", async () => {
    const user = userEvent.setup();
    failures.set("POST /users", "bad body");
    open(ITEMS());

    await user.click(generateBtn());

    expect(await screen.findByText("Generated Batch Code")).toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("1 of 2 requests");
    expect(alert).toHaveTextContent("POST /users: bad body");
  });

  it("shows no warning when everything succeeds", async () => {
    const user = userEvent.setup();
    open(ITEMS());

    await user.click(generateBtn());

    await screen.findByText("Generated Batch Code");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("BatchCodeGenerationDialog request shape (QF-17)", () => {
  it("generates from each item exactly as it is held", async () => {
    const user = userEvent.setup();
    const obj = { name: "x" };
    open([makeItem("1", "POST", "/a", { data: obj }), makeItem("2", "POST", "/b", { data: obj })]);

    await user.click(generateBtn());
    expect(await screen.findByRole("tabpanel")).toHaveTextContent(/public class BatchApiTest/);

    expect(sentItems().map((i) => i.parsed.data)).toEqual([obj, obj]);
  });
});

describe("BatchCodeGenerationDialog settings (B15)", () => {
  const panelText = async () => {
    const panel = await screen.findByRole("tabpanel");
    await waitFor(() => expect(panel).toHaveTextContent(/public class BatchApiTest/));
    return panel.textContent ?? "";
  };

  it("applies the framework, style, logging and secrets settings to every method", async () => {
    const user = userEvent.setup();
    open([
      makeItem("1", "GET", "/a", { headers: { Authorization: "Bearer abc123tokenvalue" } }),
      makeItem("2", "POST", "/b"),
    ]);

    await user.selectOptions(screen.getByLabelText("Test framework"), "junit5");
    await user.click(screen.getByRole("checkbox", { name: "given / when / then style" }));
    await user.click(screen.getByRole("checkbox", { name: "Log requests and responses" }));
    expect(
      screen.getByRole("checkbox", { name: "Read secrets from environment variables" })
    ).toBeChecked();
    await user.click(generateBtn());

    const code = await panelText();
    expect(code).toContain("import org.junit.jupiter.api.Test;");
    expect(code).not.toContain("org.testng");
    expect(code).toContain(".when()");
    expect(code).not.toContain("log().all()");
    expect(code).toContain('String apiToken = env("API_TOKEN");');
    expect(code).not.toContain("abc123tokenvalue");
  });

  it("lists the environment variables in .env.example and gives no testng.xml for JUnit 5", async () => {
    const user = userEvent.setup();
    open([makeItem("1", "GET", "/a", { headers: { Authorization: "Bearer abc123tokenvalue" } })]);

    await user.selectOptions(screen.getByLabelText("Test framework"), "junit5");
    await user.selectOptions(screen.getByLabelText("pom.xml"), "full");
    expect(
      screen.getByRole("checkbox", { name: "Read secrets from environment variables" })
    ).toBeChecked();
    await user.click(generateBtn());
    await panelText();

    expect(screen.queryByRole("tab", { name: /testng\.xml/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: ".env.example" }));
    const env = await screen.findByRole("tabpanel");
    expect(env).toHaveTextContent("API_TOKEN=");
    expect(env).not.toHaveTextContent("abc123tokenvalue");
  });

  it("gives a full pom.xml and testng.xml when asked, for the chosen Java version", async () => {
    const user = userEvent.setup();
    open(ITEMS());

    await user.selectOptions(screen.getByLabelText("pom.xml"), "full");
    await user.selectOptions(screen.getByLabelText("Java version"), "17");
    await user.click(generateBtn());
    await screen.findByText("Generated Batch Code");

    await user.click(screen.getByRole("tab", { name: /pom\.xml/ }));
    const pom = await screen.findByRole("tabpanel");
    expect(pom).toHaveTextContent("<maven.compiler.source>17</maven.compiler.source>");
    expect(screen.getByRole("tab", { name: /testng\.xml/ })).toBeInTheDocument();
  });

  it("gives no pom.xml when None is chosen, and then has no Java version to pick", async () => {
    const user = userEvent.setup();
    open(ITEMS());

    await user.selectOptions(screen.getByLabelText("pom.xml"), "none");
    expect(screen.getByLabelText("Java version")).toBeDisabled();
    await user.click(generateBtn());
    await screen.findByText("Generated Batch Code");

    expect(screen.queryByRole("tab", { name: /pom\.xml/ })).not.toBeInTheDocument();
  });

  it("does not check expected statuses when the status check is off", async () => {
    const user = userEvent.setup();
    open(ITEMS());

    await user.clear(statusInput("GET /users"));
    expect(generateBtn()).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Check the status code" }));
    expect(generateBtn()).toBeEnabled();
    await user.click(generateBtn());

    expect(await panelText()).not.toContain("assertEquals");
  });
});

describe("BatchCodeGenerationDialog secrets in the result (QU-6, D-3)", () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  afterEach(() => writeText.mockClear());

  const setup = async () => {
    const user = userEvent.setup(); // installs its own clipboard stub, so override it afterwards
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    open([makeItem("1", "GET", "/a", { headers: { Authorization: "Bearer abc123tokenvalue" } })]);
    // Keep the secret in the code, so the result has something to mask.
    await user.click(
      screen.getByRole("checkbox", { name: "Read secrets from environment variables" })
    );
    await user.click(generateBtn());
    await screen.findByText("Generated Batch Code");
    return user;
  };

  // D-3: the batch result handles secrets exactly like the single-request result (shared ResultPanel).
  it("masks secrets on screen until revealed, like the single result", async () => {
    const user = await setup();
    const dialog = screen.getByRole("dialog");
    expect(dialog).not.toHaveTextContent("abc123tokenvalue");
    expect(dialog).toHaveTextContent("••••••••");
    expect(screen.getByText("Secrets are masked on screen.")).toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: "Redact secrets when copying" })
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reveal value of generated code" }));
    expect(dialog).toHaveTextContent("abc123tokenvalue");
    expect(screen.getByText("Secrets are visible on screen.")).toBeInTheDocument();
  });

  it('"Copy redacted" is the default copy and masks secrets in the copied text', async () => {
    const user = await setup();
    // Revealing on screen does not change what the default copy puts on the clipboard.
    await user.click(screen.getByRole("button", { name: "Reveal value of generated code" }));
    await user.click(screen.getByRole("button", { name: "Copy redacted" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0]![0] as string;
    expect(copied).not.toContain("abc123tokenvalue");
    expect(copied).toContain("[REDACTED]");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it('copies the code as generated only through "Copy with secrets"', async () => {
    const user = await setup();
    await user.click(screen.getByRole("button", { name: "Copy with secrets" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]![0]).toContain("abc123tokenvalue");
  });

  it("offers the same download redaction choice as the single result, off by default", async () => {
    await setup();
    expect(
      screen.getByRole("checkbox", { name: "Redact secrets in downloaded files" })
    ).not.toBeChecked();
    expect(screen.getByRole("tab", { name: "Combined Test Class" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
  });
});

describe("BatchCodeGenerationDialog file layout", () => {
  it("generates one class per request and offers a .zip of all files", async () => {
    const user = userEvent.setup();
    open(ITEMS());
    const layout = screen.getByRole("combobox", { name: "Files" });
    expect(layout).toHaveValue("single");
    expect(screen.getByText("Every request is a method in one file.")).toBeInTheDocument();

    await user.selectOptions(layout, "perRequest");
    expect(screen.getByRole("option", { name: "One class per request" })).toBeInTheDocument();
    expect(screen.getByText(/Download All saves them as BatchApiTest\.zip/)).toBeInTheDocument();

    await user.click(generateBtn());
    const tabs = await screen.findAllByRole("tab");
    const names = tabs.map((t) => t.textContent);
    expect(names.filter((n) => n?.endsWith("Test.java"))).toHaveLength(2);
    expect(screen.getByRole("button", { name: /Download All \(\.zip\)/ })).toBeInTheDocument();
  });

  it("names the per-request choice after the language", async () => {
    const user = userEvent.setup();
    open(ITEMS());
    await user.selectOptions(screen.getByRole("combobox", { name: /Language/ }), "python-pytest");
    expect(screen.getByRole("option", { name: "One module per request" })).toBeInTheDocument();
    expect(screen.getByText("Every request is a test in one file.")).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: /Language/ }), "playwright-ts");
    expect(screen.getByRole("option", { name: "One spec file per request" })).toBeInTheDocument();
  });

  it("keeps Download All as separate files in the one-file layout", async () => {
    const user = userEvent.setup();
    open(ITEMS());
    await user.click(generateBtn());
    await screen.findAllByRole("tab");
    expect(screen.queryByRole("button", { name: /\.zip/ })).not.toBeInTheDocument();
  });
});
