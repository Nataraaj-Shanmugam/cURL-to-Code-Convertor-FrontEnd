import { test, expect } from "../fixtures";
import {
  FAKE_TOKEN,
  USERS_GET,
  USERS_POST,
  clipboardText,
  downloadFrom,
  editValue,
  filesInZip,
  generate,
  openEditor,
  openGenerate,
  openTab,
  reload,
  textOf,
} from "./helpers";
import type { Locator } from "@playwright/test";

/** Generate Code journeys (GEN-xx in docs/testing/e2e-journeys.md). */

const pickTarget = (dialog: Locator, id: string) =>
  dialog.getByLabel("Language & framework").selectOption(id);
const option = (dialog: Locator, name: string) => dialog.getByRole("checkbox", { name });
const openAdvanced = (dialog: Locator) =>
  dialog.getByRole("button", { name: /^(Maven & advanced|Advanced)/ }).click();

test.describe("One request, each language", () => {
  test("GEN-02 Java HttpClient: a project zip that Maven and Gradle can run", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await pickTarget(dialog, "java-httpclient");
    await dialog.getByLabel(/Test Class Name/).fill("UsersApiTest");
    await generate(dialog);
    await expect(dialog.getByRole("tabpanel")).toContainText("public class UsersApiTest");

    const zip = await downloadFrom(
      page,
      dialog.getByRole("button", { name: "Download All (.zip)" })
    );
    expect(zip.suggestedFilename()).toBe("UsersApiTest.zip");
    const files = await filesInZip(zip);
    expect([...files.keys()].sort()).toEqual(
      [
        ".env.example",
        ".gitignore",
        "build.gradle",
        "pom.xml",
        "src/test/java/UsersApiTest.java",
        "testng.xml",
      ].sort()
    );
    const code = files.get("src/test/java/UsersApiTest.java")!;
    expect(code).toContain('String url = "https://api.example.com/users";');
    expect(code).toContain('.header("Authorization", headerValue("Bearer " + env("API_TOKEN")))');
    expect(code).toContain("Assert.assertEquals(response.statusCode(), 200");
    expect(files.get(".env.example")).toContain("API_TOKEN=");
    expect(files.get(".gitignore")).toContain(".env");
    expect([...files.values()].join("\n")).not.toContain(FAKE_TOKEN);
  });

  test("GEN-03 Playwright TypeScript: a project that runs as unzipped", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await pickTarget(dialog, "playwright-ts");
    // The options that only REST Assured has are not offered.
    await expect(dialog.getByText("Generation Type")).toHaveCount(0);
    await expect(option(dialog, "Generate POJO Classes")).toHaveCount(0);
    await expect(dialog.getByLabel("Test framework")).toHaveCount(0);
    await generate(dialog);

    const zip = await downloadFrom(
      page,
      dialog.getByRole("button", { name: "Download All (.zip)" })
    );
    expect(zip.suggestedFilename()).toBe("ApiTest.zip");
    const files = await filesInZip(zip);
    expect([...files.keys()].sort()).toEqual(
      [
        ".env.example",
        ".gitignore",
        "api-test.spec.ts",
        "hide-secrets.ts",
        "package.json",
        "playwright.config.ts",
      ].sort()
    );
    const spec = files.get("api-test.spec.ts")!;
    expect(spec).toContain('await send(request, "https://api.example.com/users", {');
    expect(spec).toContain('expect(response.status(), "Unexpected status code").toBe(201);');
    expect(files.get("package.json")).toContain('"@playwright/test"');
    // Secrets stay out of the reports and out of version control.
    expect(files.get("playwright.config.ts")).toContain('reporter: [["./hide-secrets.ts"]');
    expect(files.get(".gitignore")).toMatch(/^\.env\*\n!\.env\*\.example\n/);
    expect([...files.values()].join("\n")).not.toContain(FAKE_TOKEN);
  });

  test("GEN-04 Playwright Java: a project zip, with JUnit 5 when chosen", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await pickTarget(dialog, "playwright-java");
    await dialog.getByLabel("Test framework").selectOption("junit5");
    await generate(dialog);
    const files = await filesInZip(
      await downloadFrom(page, dialog.getByRole("button", { name: "Download All (.zip)" }))
    );
    const code = files.get("src/test/java/ApiTest.java")!;
    expect(code).toContain("import org.junit.jupiter.api.Test;");
    expect(code).toContain("APIRequestContext");
    expect(files.get("pom.xml")).toContain("junit-jupiter");
    expect(files.has("testng.xml")).toBe(false);
  });

  test("GEN-05 Python pytest: a snake_case test and requirements.txt", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await pickTarget(dialog, "python-pytest");
    await dialog.getByLabel(/Test Name/).fill("createUser");
    await generate(dialog);
    await expect(dialog.getByRole("tabpanel")).toContainText("def test_create_user():");
    await expect(dialog.getByRole("tabpanel")).toContainText(
      "assert response.status_code == 201"
    );
    await expect(await openTab(dialog, "requirements.txt")).toContainText("requests");
    const file = await downloadFrom(
      page,
      dialog.getByRole("button", { name: "Download", exact: true })
    );
    expect(file.suggestedFilename()).toBe("requirements.txt");
    const files = await filesInZip(
      await downloadFrom(page, dialog.getByRole("button", { name: "Download All (.zip)" }))
    );
    expect([...files.keys()].sort()).toEqual(
      [".env.example", ".gitignore", "requirements.txt", "test_api_test.py"].sort()
    );
  });
});

test.describe("REST Assured options", () => {
  test("GEN-08 POJOs for an XML body use JAXB", async ({ mockPage: page }) => {
    await openEditor(
      page,
      "curl -X POST https://api.example.com/x -H \"Content-Type: application/xml\" -d '<user><name>Jane</name></user>'"
    );
    const dialog = await openGenerate(page);
    await option(dialog, "Generate POJO Classes").check();
    await dialog.getByLabel(/POJO Class Name/).fill("UserXml");
    await generate(dialog);
    await expect(dialog.getByRole("tabpanel")).toContainText("UserXml requestBody");
    const pojo = await openTab(dialog, "POJO Classes");
    await expect(pojo).toContainText('@XmlRootElement(name = "user")');
    await expect(pojo).toContainText("public class UserXml");
  });

  test("GEN-09 POJOs are not offered for a request without a body", async ({ mockPage: page }) => {
    await openEditor(page, USERS_GET);
    const dialog = await openGenerate(page);
    await expect(option(dialog, "Generate POJO Classes")).toBeDisabled();
    await expect(dialog.getByText("Not available for GET/DELETE/HEAD")).toBeVisible();
    await generate(dialog);
    await expect(dialog.getByRole("tab", { name: "POJO Classes" })).toHaveCount(0);
  });

  test("GEN-10 JUnit 5 in the given / when / then style, with an expected status", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await dialog.getByLabel("Test framework").selectOption("junit5");
    await option(dialog, "given / when / then style").check();
    await dialog.getByLabel("Expected Status Code").fill("201");
    await generate(dialog);
    const code = dialog.getByRole("tabpanel");
    await expect(code).toContainText("import org.junit.jupiter.api.Test;");
    await expect(code).toContainText("Response response = given()");
    await expect(code).toContainText(".when()");
    await expect(code).toContainText(".statusCode(201)");
    await expect(code).not.toContainText("testng");
  });

  test("GEN-11 assertions and logging can be left out", async ({ mockPage: page }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await option(dialog, "Include Assertions").uncheck();
    await expect(dialog.getByLabel("Expected Status Code")).toHaveCount(0);
    await option(dialog, "Include Logging").uncheck();
    await generate(dialog);
    const code = dialog.getByRole("tabpanel");
    await expect(code).toContainText('request.post("/users")');
    await expect(code).not.toContainText("Assert.assertEquals");
    await expect(code).not.toContainText("log().all()");
  });

  test("GEN-12 a response-time limit and test groups go into the test", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await openAdvanced(dialog);
    await option(dialog, "Response time check").check();
    await dialog.getByLabel("Max response time (ms)").fill("750");
    await dialog.getByLabel("Test groups").fill("smoke, nightly");
    await generate(dialog);
    const code = dialog.getByRole("tabpanel");
    await expect(code).toContainText('groups = {"smoke", "nightly"}');
    await expect(code).toContainText("750");
  });

  test("GEN-13 the project's own coordinates and Java version go into pom.xml and build.gradle", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await openAdvanced(dialog);
    await option(dialog, "Generate pom.xml").check();
    await dialog.getByLabel("Java version").selectOption("21");
    await dialog.getByLabel(/Group ID/).fill("com.acme.qa");
    await dialog.getByLabel(/Artifact ID/).fill("users-tests");
    await dialog.getByLabel(/^Version/).fill("2.5.0");
    await generate(dialog);
    const pom = await openTab(dialog, "pom.xml");
    await expect(pom).toContainText("<groupId>com.acme.qa</groupId>");
    await expect(pom).toContainText("<artifactId>users-tests</artifactId>");
    await expect(pom).toContainText("<version>2.5.0</version>");
    await expect(pom).toContainText("<maven.compiler.source>21</maven.compiler.source>");
    await expect(await openTab(dialog, "build.gradle")).toContainText("com.acme.qa");
  });

  test("GEN-14 dependencies only: a fragment to paste, not a project", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await openAdvanced(dialog);
    await option(dialog, "Generate pom.xml").check();
    await dialog.getByLabel("POM type").selectOption("dependencies_only");
    await expect(dialog.getByLabel(/Group ID/)).toHaveCount(0);
    await generate(dialog);
    const pom = await openTab(dialog, "Dependencies (pom.xml)");
    await expect(pom).toContainText("<artifactId>rest-assured</artifactId>");
    await expect(pom).not.toContainText("<modelVersion>");
    await expect(dialog.getByRole("tab", { name: "build.gradle" })).toHaveCount(0);
  });

  test("GEN-15 the data format can be overridden, then set back to the detected one", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await openAdvanced(dialog);
    await expect(dialog.getByText(/^Auto-detected: JSON/)).toBeVisible();
    await option(dialog, "Generate pom.xml").check();
    await dialog.locator("#data-format-both").check();
    await expect(dialog.getByText("XML dependencies:")).toBeVisible();
    await generate(dialog);
    await expect(await openTab(dialog, "pom.xml")).toContainText("jakarta.xml.bind-api");

    await dialog.getByRole("button", { name: /Back to Config/ }).click();
    await dialog.getByRole("button", { name: /^Use detected/ }).click();
    await expect(dialog.getByText(/^Auto-detected: JSON/)).toBeVisible();
    await generate(dialog);
    await expect(await openTab(dialog, "pom.xml")).not.toContainText("jakarta.xml.bind-api");
  });
});

test.describe("Checks, secrets and files", () => {
  test("GEN-17 a missing project field opens its section, says what to fix, then generates", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await pickTarget(dialog, "java-httpclient");
    await openAdvanced(dialog);
    await dialog.getByLabel(/Group ID/).fill("");
    await openAdvanced(dialog); // close it again
    await expect(dialog.getByLabel(/Group ID/)).toHaveCount(0);
    await dialog.getByLabel("Expected Status Code").fill("999");
    await dialog.getByRole("button", { name: "Generate Code", exact: true }).click();

    await expect(dialog.getByRole("alert")).toContainText("Fix the 2 highlighted fields above");
    await expect(dialog.getByText("Enter a status code between 100 and 599")).toBeVisible();
    await expect(dialog.getByLabel(/Group ID/)).toHaveAttribute("aria-invalid", "true");
    await dialog.getByLabel(/Group ID/).fill("com.acme");
    await dialog.getByLabel("Expected Status Code").fill("204");
    await generate(dialog);
    await expect(dialog.getByRole("tabpanel")).toContainText("204");
  });

  test("GEN-18 the code reads secrets from the environment and .env.example lists their names", async ({
    mockPage: page,
  }) => {
    await openEditor(page, `${USERS_POST} -H "X-Api-Key: fake-key-e2e-9" -u "demo:fake-pass-77"`);
    const dialog = await openGenerate(page);
    await generate(dialog);
    const code = dialog.getByRole("tabpanel");
    await expect(code).toContainText('env("API_TOKEN")');
    const envFile = await openTab(dialog, ".env.example");
    await expect(envFile).toContainText("API_TOKEN=");
    await expect(envFile).toContainText(/API_KEY=/);
    await expect(envFile).toContainText(/PASSWORD=/);
    await expect(dialog).not.toContainText("fake-key-e2e-9");
    await expect(dialog).not.toContainText("fake-pass-77");
    // Nothing secret is left in the code, so there is one plain Copy.
    await expect(dialog.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Copy with secrets" })).toHaveCount(0);
  });

  test("GEN-20 with secrets in the code, a downloaded file holds them unless redaction is ticked", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await option(dialog, "Read secrets from environment variables").uncheck();
    await generate(dialog);
    const download = dialog.getByRole("button", { name: "Download", exact: true });
    expect(await textOf(await downloadFrom(page, download))).toContain(FAKE_TOKEN);
    await option(dialog, "Redact secrets in downloaded files").check();
    const redacted = await textOf(await downloadFrom(page, download));
    expect(redacted).not.toContain(FAKE_TOKEN);
    expect(redacted).toContain("[REDACTED]");
  });

  test("GEN-21 a limit of the chosen language is shown as a warning with the result", async ({
    mockPage: page,
  }) => {
    await openEditor(page, "curl --max-time 30 https://api.example.com/slow");
    const dialog = await openGenerate(page);
    await pickTarget(dialog, "python-pytest");
    await generate(dialog);
    await expect(dialog.getByText("Warnings:")).toBeVisible();
    await expect(dialog.getByText(/--max-time becomes the read timeout/)).toBeVisible();
  });

  test("GEN-22 Back to Config keeps the choices; a changed option changes the code", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await dialog.getByLabel(/Test Class Name/).fill("FirstTest");
    await generate(dialog);
    await expect(dialog.getByRole("tabpanel")).toContainText("public class FirstTest");
    await dialog.getByRole("button", { name: /Back to Config/ }).click();
    await expect(dialog.getByLabel(/Test Class Name/)).toHaveValue("FirstTest");
    await dialog.getByLabel(/Method Name/).fill("createsUser");
    await generate(dialog);
    await expect(dialog.getByRole("tabpanel")).toContainText("public void createsUser()");
  });

  test("GEN-24 editing the request drops the old result; the next one has the edit", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await generate(dialog);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await editValue(page, "Endpoint", "/members");
    await openGenerate(page); // back on the form, not on the old code
    await generate(dialog);
    await expect(dialog.getByRole("tabpanel")).toContainText('request.post("/members")');
  });

  test("GEN-25 the last language is remembered after a reload", async ({ mockPage: page }) => {
    await openEditor(page, "curl https://api.example.com/users");
    let dialog = await openGenerate(page);
    await pickTarget(dialog, "python-pytest");
    await page.keyboard.press("Escape");
    await reload(page);
    dialog = await openGenerate(page);
    await expect(dialog.getByLabel("Language & framework")).toHaveValue("python-pytest");
  });

  test("GEN-31 the live code and Generate Code agree on the language, the status and the colours", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const live = page.getByRole("region", { name: "Live code" });
    await expect(live.getByRole("tabpanel")).toContainText("201");
    // Java has its colours, like the other languages.
    const colour = (text: string) =>
      live
        .getByRole("tabpanel")
        .locator("span", { hasText: new RegExp(`^${text}$`) })
        .first()
        .evaluate((el) => getComputedStyle(el).color);
    expect(await colour("public")).not.toBe(await colour("ApiTest"));

    const dialog = await openGenerate(page);
    await expect(dialog.getByLabel("Expected Status Code")).toHaveValue("201");
    await pickTarget(dialog, "playwright-java");
    await dialog.getByRole("button", { name: /Maven & advanced/ }).click();
    await expect(dialog.getByLabel(/Artifact ID/)).toHaveValue("api-tests");
    await page.keyboard.press("Escape");
    await expect(live.getByLabel("Language & framework")).toHaveValue("playwright-java");
  });

  test("GEN-26 feedback from a result can attach the code, with secrets replaced", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const dialog = await openGenerate(page);
    await option(dialog, "Read secrets from environment variables").uncheck();
    await generate(dialog);
    await dialog.getByRole("button", { name: "Feedback" }).click();
    const feedback = page.getByRole("dialog", { name: "How was your experience?" });
    await feedback.getByRole("radio", { name: "Functionality bug" }).click();
    await feedback.getByLabel(/Details/).fill("The generated class misses a header.");
    await feedback.getByRole("checkbox", { name: /Include my generated code/ }).check();
    await feedback.getByRole("button", { name: "Review feedback" }).click();
    const preview = feedback.getByRole("region", { name: "Feedback preview" });
    await expect(preview).toContainText("public class ApiTest");
    await expect(preview).not.toContainText(FAKE_TOKEN);
    const href = await feedback
      .getByRole("link", { name: /Open GitHub issue/ })
      .getAttribute("href");
    expect(decodeURIComponent(href!)).not.toContain(FAKE_TOKEN);
  });

  test("GEN-06 a method on its own is copied whole and downloaded under its class name", async ({
    mockPage: page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openEditor(page);
    const dialog = await openGenerate(page);
    await dialog.getByRole("radio", { name: "Test Method Only" }).click();
    await dialog.getByLabel(/Method Name/).fill("createsUser");
    await generate(dialog);
    await dialog.getByRole("button", { name: "Copy", exact: true }).click();
    await expect.poll(() => clipboardText(page)).toContain("public void createsUser()");
    const copied = await clipboardText(page);
    expect(copied).toContain("https://api.example.com");
    expect(copied).not.toContain("public class");
    const file = await downloadFrom(
      page,
      dialog.getByRole("button", { name: "Download", exact: true })
    );
    expect(file.suggestedFilename()).toBe("createsUser.java");
  });

  test("GEN-28 a password inside the JSON body stays in the code, and a warning says so", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      `curl -X POST https://api.example.com/login -H "Content-Type: application/json" -d '{"user":"demo","password":"fake-pass-77"}'`
    );
    const dialog = await openGenerate(page);
    await generate(dialog);
    await expect(dialog.getByText("Warnings:")).toBeVisible();
    await expect(dialog.getByRole("listitem").filter({ hasText: /password/i })).toBeVisible();
    await expect(dialog).not.toContainText("fake-pass-77"); // masked on screen all the same
  });
});
