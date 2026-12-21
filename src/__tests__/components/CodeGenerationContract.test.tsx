import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import type { ParsedCurl } from "@/types/curl";
import type { CodeGenerationConfig } from "@/types/curl";

// Records what the dialog hands to the browser generator, and can make it throw.
const gen = vi.hoisted(() => ({
  calls: [] as { parsed: unknown; config: Record<string, unknown> }[],
  fail: null as null | Error,
}));
vi.mock("@/lib/codegen", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/codegen")>();
  return {
    ...actual,
    generateResponse: (parsed: ParsedCurl, config: CodeGenerationConfig) => {
      gen.calls.push({ parsed, config: config as unknown as Record<string, unknown> });
      if (gen.fail) throw gen.fail;
      return actual.generateResponse(parsed, config);
    },
  };
});

import CodeGenerationDialog from "@/components/features/curl/CodeGenerationDialog";

const post: ParsedCurl = {
  method: "POST",
  url: "https://api.example.com/users",
  base_url: "https://api.example.com",
  endpoint: "/users",
  headers: { "Content-Type": "application/json" },
  data: { name: "John" },
};

/** Parent that owns `open`, the way ParsedCurlEditor does: the dialog stays mounted while closed. */
function Harness({ parsed }: { parsed: ParsedCurl }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(true)}>reopen</button>
      <CodeGenerationDialog open={open} onOpenChange={setOpen} parsedData={parsed} />
    </>
  );
}

const user = userEvent.setup();
const lastConfig = () => gen.calls.at(-1)!.config;

const pickFull = () => user.click(screen.getByLabelText(/Full Test Class/));
const generate = () => user.click(screen.getByRole("button", { name: /^Generate Code$/ }));
const openAdvanced = () => user.click(screen.getByRole("button", { name: /Maven & advanced/ }));

beforeEach(() => {
  gen.calls.length = 0;
  gen.fail = null;
});

// Typing into several fields is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

describe("generate config contract (QR-3)", () => {
  it("hands the request and a config with serviceName and the POJO class name to the generator", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    await user.click(screen.getByRole("checkbox", { name: "Generate POJO Classes" }));
    await user.clear(screen.getByLabelText(/POJO Class Name/));
    await user.type(screen.getByLabelText(/POJO Class Name/), "UserRequest");
    await generate();
    await screen.findByText("Generated Code", { exact: true });

    const config = lastConfig();
    expect(gen.calls.at(-1)!.parsed).toEqual(post);
    expect(Object.keys(config).sort()).toEqual(
      [
        "assertResponseTime",
        "assertionRequired",
        "dataFormat",
        "generatePom",
        "includeRetry",
        "loggingRequired",
        "maxResponseTimeMs",
        "methodName",
        "needPojo",
        "option",
        "pojoClassName",
        "pomConfig",
        "serviceName",
        "statusCode",
        "testDescription",
        "testGroups",
        "testPriority",
        "useFluentApi",
        "secretsAsEnv",
        "testFramework",
      ].sort()
    );
    expect(config).toMatchObject({
      serviceName: "ApiTest",
      pojoClassName: "UserRequest",
      needPojo: true,
      dataFormat: "json",
    });
    expect(config).not.toHaveProperty("className");
  });

  it("shows the generated pom.xml with the chosen settings", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    await openAdvanced();
    await user.click(screen.getByRole("checkbox", { name: "Generate pom.xml" }));
    await user.clear(screen.getByLabelText(/Group ID/));
    await user.type(screen.getByLabelText(/Group ID/), "org.acme");
    await user.selectOptions(screen.getByLabelText("Java version"), "17");
    await generate();
    await screen.findByText("Generated Code", { exact: true });

    const pomConfig = lastConfig().pomConfig as {
      pomType: string;
      javaVersion: string;
      projectInfo: { groupId: string };
    };
    expect(lastConfig().generatePom).toBe(true);
    expect(pomConfig).toMatchObject({
      pomType: "full",
      javaVersion: "17",
      projectInfo: { groupId: "org.acme" },
    });

    await user.click(screen.getByRole("tab", { name: "pom.xml" }));
    const pom = document.querySelector("pre")?.textContent ?? "";
    expect(pom).toContain("maven-surefire-plugin");
    expect(pom).toContain("<groupId>org.acme</groupId>");
    expect(pom).toContain("17");
    expect(pom).not.toContain("org.projectlombok");
  });
});

describe("restored options (QR-2, QR-4, QR-5, T20)", () => {
  it("collapses the Maven & advanced section by default", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    expect(screen.getByRole("button", { name: /Maven & advanced/ })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    expect(screen.queryByLabelText("Java version")).not.toBeInTheDocument();
    await openAdvanced();
    const java = screen.getByRole("checkbox", { name: "Generate pom.xml" });
    await user.click(java);
    expect(
      within(screen.getByLabelText("Java version"))
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual(["Java 8", "Java 11", "Java 17", "Java 21"]);
  });

  it("auto-detects the data format from the request and lets the user override it", async () => {
    const xml: ParsedCurl = {
      ...post,
      headers: { "Content-Type": "application/xml" },
      data: "<user><name>x</name></user>",
    };
    renderWithProviders(<Harness parsed={xml} />);
    await pickFull();
    await openAdvanced();
    expect(screen.getByText("Auto-detected: XML")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^XML/ })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: /JSON \+ XML/ }));
    expect(screen.queryByText(/Auto-detected/)).not.toBeInTheDocument();
    await generate();
    await screen.findByText("Generated Code", { exact: true });
    expect(lastConfig().dataFormat).toBe("both");
  });

  it("sends the response time check and test groups", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    await openAdvanced();
    await user.click(screen.getByRole("checkbox", { name: "Response time check" }));
    await user.clear(screen.getByLabelText(/Max response time/));
    await user.type(screen.getByLabelText(/Max response time/), "750");
    await user.clear(screen.getByLabelText("Test groups"));
    await user.type(screen.getByLabelText("Test groups"), "smoke, api");
    await generate();
    await screen.findByText("Generated Code", { exact: true });
    expect(lastConfig()).toMatchObject({
      assertResponseTime: true,
      maxResponseTimeMs: 750,
      testGroups: ["smoke", "api"],
    });
  });

  it.each(["GET", "DELETE", "HEAD"])(
    "disables POJO generation for %s and never sends it",
    async (method) => {
      renderWithProviders(<Harness parsed={{ ...post, method, data: undefined }} />);
      await pickFull();
      expect(screen.getByRole("checkbox", { name: "Generate POJO Classes" })).toBeDisabled();
      expect(screen.getByText("Not available for GET/DELETE/HEAD")).toBeInTheDocument();
      await generate();
      await screen.findByText("Generated Code", { exact: true });
      expect(lastConfig().needPojo).toBe(false);
    }
  );

  it("keeps POJO generation for POST", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    expect(screen.getByRole("checkbox", { name: "Generate POJO Classes" })).toBeEnabled();
  });

  it("forces a dependencies-only POM for Method-only", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await user.click(screen.getByLabelText(/Test Method Only/));
    await openAdvanced();
    await user.click(screen.getByRole("checkbox", { name: "Generate pom.xml" }));
    expect(screen.getByLabelText("POM type")).toBeDisabled();
    expect(screen.queryByLabelText(/Group ID/)).not.toBeInTheDocument();
    await generate();
    await screen.findByText("Generated Code", { exact: true });
    expect((lastConfig().pomConfig as { pomType: string }).pomType).toBe("dependencies_only");
    expect(screen.getByRole("tab", { name: "Dependencies (pom.xml)" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "testng.xml" })).not.toBeInTheDocument();
  });

  describe("downloads", () => {
    const downloaded: string[] = [];
    beforeEach(() => {
      downloaded.length = 0;
      URL.createObjectURL = vi.fn(() => "blob:x");
      URL.revokeObjectURL = vi.fn();
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
        this: HTMLAnchorElement
      ) {
        downloaded.push(this.download);
      });
    });
    afterEach(() => vi.restoreAllMocks());

    it("offers testng.xml with a full POM and Download All saves every file", async () => {
      renderWithProviders(<Harness parsed={post} />);
      await pickFull();
      await user.click(screen.getByRole("checkbox", { name: "Generate POJO Classes" }));
      await openAdvanced();
      await user.click(screen.getByRole("checkbox", { name: "Generate pom.xml" }));
      await generate();
      await screen.findByText("Generated Code", { exact: true });

      await user.click(screen.getByRole("tab", { name: "testng.xml" }));
      expect(document.querySelector("pre")?.textContent).toMatch(
        /<class name="([\w.]+\.)?ApiTest"\/>/
      );
      expect(screen.getByText(/runs testng\.xml/)).toBeInTheDocument();

      // A Java project is one .zip (its layout is checked in codeGeneration.test.ts)
      await user.click(screen.getByRole("button", { name: "Download All (.zip)" }));
      await waitFor(() => expect(downloaded).toEqual(["ApiTest.zip"]));
    });

    it("lets a Method-only result be downloaded", async () => {
      renderWithProviders(<Harness parsed={post} />);
      await user.click(screen.getByLabelText(/Test Method Only/));
      await generate();
      await screen.findByText("Generated Code", { exact: true });
      await user.click(screen.getByRole("button", { name: "Download" }));
      expect(downloaded).toEqual(["testApiRequest.java"]);
      expect(screen.queryByRole("button", { name: "Download All" })).not.toBeInTheDocument();
    });
  });
});

describe("validation (QF-9)", () => {
  it("a hidden class name does not block Method-only generation", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    await user.clear(screen.getByLabelText(/Test Class Name/));
    await user.type(screen.getByLabelText(/Test Class Name/), "my class");
    expect(screen.getByText(/Must be a valid Java identifier/)).toBeInTheDocument();

    await user.click(screen.getByLabelText(/Test Method Only/));
    expect(screen.queryByText(/Must be a valid Java identifier/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Generate Code$/ })).toBeEnabled();
    await generate();
    await screen.findByText("Generated Code", { exact: true });
  });

  it("a POJO name left invalid with POJO unticked does not block Generate", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    const pojo = screen.getByRole("checkbox", { name: "Generate POJO Classes" });
    await user.click(pojo);
    await user.clear(screen.getByLabelText(/POJO Class Name/));
    await user.type(screen.getByLabelText(/POJO Class Name/), "bad name!");
    await user.click(pojo);
    await generate();
    await screen.findByText("Generated Code", { exact: true });
  });

  it("shows the error next to the field and opens the collapsed section that holds it", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    await openAdvanced();
    await user.click(screen.getByRole("checkbox", { name: "Generate pom.xml" }));
    await user.clear(screen.getByLabelText(/Group ID/));
    await openAdvanced(); // collapse
    expect(screen.queryByLabelText(/Group ID/)).not.toBeInTheDocument();

    await generate();
    const group = await screen.findByLabelText(/Group ID/);
    expect(group).toHaveAttribute("aria-invalid", "true");
    expect(document.getElementById(group.getAttribute("aria-describedby")!)).toHaveTextContent(
      "Required"
    );
    await waitFor(() => expect(group).toHaveFocus());
    expect(screen.getByText(/Fix the 1 highlighted field/)).toBeInTheDocument();
  });
});

describe("failed generate (QU-7)", () => {
  it("shows the error in the pinned footer, outside the scrolling body, and scrolls it into view", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    gen.fail = new Error("Generator exploded");
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    await generate();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Generator exploded/);
    const generateButton = screen.getByRole("button", { name: /^Generate Code$/ });
    const footer = generateButton.parentElement!.parentElement!;
    expect(footer).toContainElement(alert);
    expect(footer.className).toContain("shrink-0");
    expect(footer.parentElement!.className).toContain("flex-col");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });
});

describe("closing and cancelling", () => {
  it("keeps the result and the config when the dialog is closed with Esc and reopened (QU-24)", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    await user.clear(screen.getByLabelText(/Test Class Name/));
    await user.type(screen.getByLabelText(/Test Class Name/), "MyTest");
    await generate();
    await screen.findByText("Generated Code", { exact: true });

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByText("Generated Code", { exact: true })).not.toBeInTheDocument()
    );
    await user.click(screen.getByRole("button", { name: "reopen" }));
    expect(await screen.findByText("Generated Code", { exact: true })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Test Code" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Back to Config/ }));
    expect(screen.getByLabelText(/Test Class Name/)).toHaveValue("MyTest");
  });

  it("drops a result that no longer matches the request after it is edited", async () => {
    const { rerender } = renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    await generate();
    await screen.findByText("Generated Code", { exact: true });

    rerender(<Harness parsed={{ ...post, endpoint: "/other" }} />);
    expect(await screen.findByText("Code Generation Configuration")).toBeInTheDocument();
    expect(screen.queryByText("Generated Code", { exact: true })).not.toBeInTheDocument();
  });
});

describe("test style options", () => {
  const token = ["eyJhbGciOiJIUzI1NiJ9", "sig"].join(".");
  const withToken: ParsedCurl = {
    ...post,
    headers: { ...post.headers, Authorization: `Bearer ${token}` },
  };

  it("hands TestNG, the spec style and environment secrets to the generator by default", async () => {
    renderWithProviders(<Harness parsed={post} />);
    await pickFull();
    expect(
      screen.getByRole("checkbox", { name: "Read secrets from environment variables" })
    ).toBeChecked();
    await generate();
    expect(lastConfig()).toMatchObject({
      testFramework: "testng",
      useFluentApi: false,
      secretsAsEnv: true,
    });
  });

  it("writes the secret into the code only when environment variables are turned off", async () => {
    renderWithProviders(<Harness parsed={withToken} />);
    await pickFull();
    await user.click(
      screen.getByRole("checkbox", { name: "Read secrets from environment variables" })
    );
    await generate();
    expect(lastConfig()).toMatchObject({ secretsAsEnv: false });
    await screen.findByText("Generated Code", { exact: true });
    expect(screen.queryByRole("tab", { name: ".env.example" })).not.toBeInTheDocument();
  });

  it("hands JUnit 5, given/when/then and environment secrets to the generator, and shows .env.example", async () => {
    renderWithProviders(<Harness parsed={withToken} />);
    await pickFull();
    await user.selectOptions(screen.getByLabelText("Test framework"), "junit5");
    await user.click(screen.getByRole("checkbox", { name: "given / when / then style" }));
    await generate();

    expect(lastConfig()).toMatchObject({
      testFramework: "junit5",
      useFluentApi: true,
      secretsAsEnv: true,
    });
    await screen.findByText("Generated Code", { exact: true });
    const panel = screen.getByRole("tabpanel");
    expect(panel.textContent).toContain("org.junit.jupiter");
    expect(panel.textContent).toContain("System.getenv(");

    await user.click(screen.getByRole("tab", { name: ".env.example" }));
    expect(screen.getByText(/copy this file to \.env and fill in the values/)).toBeInTheDocument();
    expect(screen.getByRole("tabpanel").textContent).toMatch(/[A-Z_]+=/);
    expect(screen.getByRole("tabpanel").textContent).not.toContain(token);
  });
});
