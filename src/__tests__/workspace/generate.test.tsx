import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptySuite } from "@/lib/design/defaults";
import type { TestDesign } from "@/types/design";
import { choose, field, fill, openTab, openWorkspace, press, tick, type World } from "./harness";

vi.setConfig({ testTimeout: 60_000 });

const CREATE = {
  id: "create",
  curl: `curl -X POST https://a.io/v1/orders -H 'Authorization: Bearer tok-1234567' -H 'Content-Type: application/json' -d '{"sku":"A1"}'`,
};
const READ = {
  id: "read",
  curl: "curl https://a.io/v1/orders/:orderId -H 'Authorization: Bearer tok-1234567'",
};
const CASES: TestDesign = {
  cases: {
    fields: [{ place: "/sku", good: [{ value: { json: '"B2"' } }], bad: [] }],
    combine: "each",
    rules: [],
    pinned: [],
    deleted: [],
  },
};

const openGenerate = async (name: string | RegExp = "Generate All") => {
  press(name);
  return screen.findByRole("dialog", {}, { timeout: 15_000 });
};
const code = (dialog: HTMLElement) => dialog.querySelector("pre")?.textContent ?? "";

describe("generating a suite", () => {
  it("makes a project, with what it still needs, and goes to the place to fix", async () => {
    const world = await openWorkspace(
      [{ ...CREATE, design: CASES }, READ],
      emptySuite("Orders API")
    );
    const dialog = await openGenerate();
    expect(within(dialog).getByRole("radio", { name: /^Shared setup/ })).toBeChecked();
    expect(within(dialog).getByText(/2 requests, 2 cases/)).toBeInTheDocument();
    choose(field(/^Language/, dialog), "python-pytest");
    fill(field("Test module name", dialog), "my tests");
    expect(within(dialog).getByRole("button", { name: "Generate Code" })).toBeDisabled();
    fill(field("Test module name", dialog), "Orders");
    choose(field("Files", dialog), "perRequest");
    choose(field("Request and response in the log", dialog), "always");
    fill(field("Tags of every test", dialog), "regression");
    tick("GitHub Actions file", dialog);
    tick("Allure report", dialog);
    expect(world.settings()).toMatchObject({
      target: "python-pytest",
      layout: "perRequest",
      log: "always",
      tags: ["regression"],
      allure: true,
    });
    press("Generate Code", dialog);
    await within(dialog).findByText("Generated project", {}, { timeout: 15_000 });
    expect(within(dialog).getAllByText(/keeps the tests from running/)[0]).toBeInTheDocument();
    expect(within(dialog).getAllByText(/orders-api\.curlcraft\.json/).length).toBeGreaterThan(0);
    expect(code(dialog)).not.toBe("");
    expect(document.body.textContent).not.toContain("tok-1234567");
    press("← Back to Config", dialog);
    press("Generate Code", dialog);
    await within(dialog).findByText("Generated project", {}, { timeout: 15_000 });
    fireEvent.click(
      within(within(dialog).getByRole("region", { name: "Will not run yet" })).getAllByRole(
        "button"
      )[0]!
    );
    await waitFor(() => expect(world.state().selectedId).toBe("read"));
  });

  it("HttpClient writes the JSON cases too, and says that Jackson joins the tests", async () => {
    await openWorkspace([{ ...CREATE, design: CASES }, READ]);
    const dialog = await openGenerate();
    choose(field(/^Language/, dialog), "java-restassured");
    choose(field("Java version", dialog), "8");
    choose(field("Test framework", dialog), "junit5");
    tick("Request bodies as classes", dialog);
    expect(within(dialog).queryByText(/Jackson, a JSON library/)).toBeNull();
    choose(field(/^Language/, dialog), "java-httpclient");
    expect(
      within(dialog).getByText(/Jackson, a JSON library, joins the tests/)
    ).toBeInTheDocument();
    expect(field("Java version", dialog)).toHaveValue("11");
    fill(field("Group", dialog), "1bad");
    expect(within(dialog).getByRole("button", { name: "Generate Code" })).toBeDisabled();
    fill(field("Group", dialog), "io.bank");
    press("Generate Code", dialog);
    await within(dialog).findByText("Generated project", {}, { timeout: 15_000 });
    expect(within(dialog).queryByRole("region", { name: /left out/i })).toBeNull();
    expect(within(dialog).queryByText(/that change the JSON body/)).toBeNull();
  });

  it("everything in one file is the batch dialog as before, until something is designed", async () => {
    const world = await openWorkspace([CREATE, READ]);
    let dialog = await openGenerate();
    await world.user.click(within(dialog).getByRole("radio", { name: /^Everything in one file/ }));
    await waitFor(() =>
      expect(screen.queryByLabelText("Request and response in the log")).toBeNull()
    );
    dialog = screen.getByRole("dialog");
    await world.user.click(within(dialog).getByRole("radio", { name: /^Shared setup/ }));
    await waitFor(() =>
      expect(screen.getByLabelText("Request and response in the log")).toBeInTheDocument()
    );
  });

  it("my framework: the form follows the language and is saved with the suite", async () => {
    const world = await openWorkspace([CREATE, READ]);
    const dialog = await openGenerate();
    await world.user.click(within(dialog).getByRole("radio", { name: /^My framework/ }));
    choose(field(/^Language/, dialog), "java-restassured");
    fill(field("Base class", dialog), "com.bank.BaseTest");
    fill(field("Package", dialog), "com.bank.api");
    fill(field("Specification", dialog), "Specs.base()");
    fill(field("Test names", dialog), "should_{name}");
    tick("It already sets the base URL", dialog);
    tick("It already adds the credentials", dialog);
    expect(within(dialog).getByText(/Access cases are left out/)).toBeInTheDocument();
    expect(world.state().suite.framework).toMatchObject({
      baseClass: "com.bank.BaseTest",
      location: "com.bank.api",
      client: "Specs.base()",
      namePattern: "should_{name}",
      setsBaseUrl: true,
      addsCredentials: true,
    });
    press("Generate Code", dialog);
    await within(dialog).findByText("Generated project", {}, { timeout: 15_000 });
    expect(code(dialog)).toMatch(/extends (com\.bank\.)?BaseTest/);
    press("← Back to Config", dialog);
    choose(field(/^Language/, dialog), "playwright-ts");
    expect(field("Import test and expect from", dialog)).toBeInTheDocument();
    choose(field(/^Language/, dialog), "python-pytest");
    expect(field("Fixture", dialog)).toBeInTheDocument();
  });

  it("a suite with nothing left in the code can't be generated", async () => {
    await openWorkspace([
      { ...CREATE, design: { off: true } },
      { ...READ, design: { off: true } },
    ]);
    const dialog = await openGenerate();
    expect(within(dialog).getByRole("button", { name: "Generate Code" })).toBeDisabled();
  });
});

describe("generating one request", () => {
  it("a plain request opens the dialog of always, with its own name and status", async () => {
    await openWorkspace([{ ...CREATE, design: { name: "Create order", status: [202] } }]);
    const dialog = await openGenerate(/^Generate/);
    expect(within(dialog).getByRole("radio", { name: /^Everything in one file/ })).toBeChecked();
    expect(within(dialog).getByDisplayValue("createOrder")).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("202")).toBeInTheDocument();
  });

  it("a request with cases is a project of its own", async () => {
    await openWorkspace([{ ...CREATE, design: CASES }]);
    const dialog = await openGenerate(/^Generate/);
    expect(within(dialog).getByText(/1 request, 2 cases/)).toBeInTheDocument();
    press("Generate Code", dialog);
    await within(dialog).findByText("Generated project", {}, { timeout: 15_000 });
  });
});

describe("what a request has beside its cURL", () => {
  const design = (world: World) => world.design("a");
  const parsed = (world: World) => world.state().items[0]!.parsed;

  it("name, status, tags and leaving it out", async () => {
    const world = await openWorkspace([{ id: "a", curl: CREATE.curl }]);
    fill(field("Test name"), "Create an order");
    fill(field("Expected status"), "abc");
    expect(screen.getByText(/status/i, { selector: "[role=alert]" })).toBeInTheDocument();
    fill(field("Expected status"), "200 or 201");
    fill(field("Tags"), "smoke, PAY-123");
    tick("Leave out of the code");
    expect(design(world)).toMatchObject({
      name: "Create an order",
      status: [200, 201],
      tags: ["smoke", "PAY-123"],
      off: true,
    });
    tick("Leave out of the code");
    fill(field("Test name"), "");
    fill(field("Tags"), "");
    expect(design(world)).toEqual({ status: [200, 201] });
  });

  it("a part of the address becomes a variable, and plain text again", async () => {
    const world = await openWorkspace([{ id: "a", curl: "curl https://a.io/users/123/orders/77" }]);
    press("Part 123");
    expect(screen.getByLabelText("Variable")).toHaveValue("userId");
    fill(field("Variable"), "user id");
    expect(screen.getByRole("button", { name: "Make a variable" })).toBeDisabled();
    fill(field("Variable"), "userId");
    press("Make a variable");
    expect(parsed(world)).toMatchObject({
      path_template: "/users/{userId}/orders/77",
      test_design: { pathValues: { userId: "123" } },
    });
    press(/^Variable userId/);
    fill(field("Value"), "456");
    press("Save");
    expect(design(world).pathValues).toEqual({ userId: "456" });
    expect(parsed(world).endpoint).toBe("/users/456/orders/77");
    press(/^Variable userId/);
    press("Where it comes from");
    expect(await screen.findByRole("dialog", {}, { timeout: 15_000 })).toHaveTextContent(
      "Where userId comes from"
    );
    press("Cancel");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    press("Plain text again");
    expect(parsed(world).path_template).toBe("/users/456/orders/77");
  });

  it("a client certificate, its key and a private CA; the password is never shown", async () => {
    const world = await openWorkspace([{ id: "a", curl: "curl https://a.io" }]);
    press("Add client certificate");
    fill(field("Certificate"), "client.pem");
    fill(field("Private key"), "client.key");
    fill(field("Private CA"), "ca.pem");
    const password = field("Password of the key");
    expect(password).toHaveAttribute("type", "password");
    fill(password, "pw");
    expect(parsed(world).ssl_config?.basic).toEqual({
      cert: "client.pem",
      key: "client.key",
      cacert: "ca.pem",
      pass: "pw",
    });
    fill(field("Private CA"), "");
    expect(parsed(world).ssl_config?.basic).not.toHaveProperty("cacert");
  });

  it("removes the headers a browser added, from the whole suite", async () => {
    const chrome =
      "curl https://a.io/x -H 'sec-ch-ua: x' -H 'User-Agent: M' -H 'Origin: https://a.io' -H 'Accept: application/json'";
    const world = await openWorkspace([
      { id: "a", curl: chrome },
      { id: "b", curl: chrome.replace("/x", "/y") },
    ]);
    press(/^Remove \d browser headers/);
    const dialog = await screen.findByRole("dialog", {}, { timeout: 15_000 });
    const origin = within(dialog).getByRole("checkbox", { name: /^Origin/ });
    expect(origin).not.toBeChecked();
    fireEvent.click(origin);
    fireEvent.click(origin);
    press(/^Remove \d headers/, dialog);
    for (const item of world.state().items)
      expect(Object.keys(item.parsed.headers ?? {})).toEqual(["Origin", "Accept"]);
  });

  it("AWS signing goes to the user's own code", async () => {
    const world = await openWorkspace([
      { id: "a", curl: "curl --aws-sigv4 'aws:amz:eu-west-1:s3' -u AKIA:sk-123456 https://a.io" },
    ]);
    press("Sign AWS requests with my own code");
    expect(design(world).sources?.["header Authorization"]).toEqual({ kind: "custom" });
    expect(parsed(world).auth_config).toBeUndefined();
  });

  it("the host opens the environments", async () => {
    await openWorkspace([{ id: "a", curl: "curl https://a.io/x" }]);
    press(/^BASE_URL/);
    expect(await screen.findByRole("dialog", {}, { timeout: 15_000 })).toHaveTextContent(
      "Environments"
    );
  });

  it("the live code follows the design", async () => {
    const world = await openWorkspace([{ id: "a", curl: CREATE.curl, design: CASES }]);
    await openTab(world, /Data cases/);
    expect(await screen.findByRole("grid", {}, { timeout: 15_000 })).toBeInTheDocument();
  });
});
