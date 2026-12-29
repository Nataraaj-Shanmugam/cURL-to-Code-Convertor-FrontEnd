import { test, expect } from "../fixtures";
import { downloadFrom, editValue, filesInZip, openBatch, openTab, reload } from "./helpers";
import type { Locator, Page } from "@playwright/test";

/** Batch journeys (BAT-xx in docs/testing/e2e-journeys.md). */

const TOKEN = "fake-batch-token-31";
const USERS = `curl "https://api.example.com/users" -H "Authorization: Bearer ${TOKEN}"`;
const ORDERS =
  'curl -X POST "https://shop.example.com/orders" -H "Content-Type: application/json" -d \'{"sku":"A1"}\'';

const requests = (page: Page) => page.getByRole("list", { name: "Requests" });

async function openGenerateAll(page: Page) {
  await page.getByRole("button", { name: "Generate All", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /^Everything in one file/ }).click();
  await expect(dialog.getByText("Generate Code for 2 Requests")).toBeVisible();
  return dialog;
}

async function generateAll(dialog: Locator) {
  await dialog.getByRole("button", { name: "Generate All", exact: true }).click();
  await expect(dialog.getByText("Generated Batch Code")).toBeVisible();
}

const zipOf = async (page: Page, dialog: Locator) => {
  const zip = await downloadFrom(page, dialog.getByRole("button", { name: "Download All (.zip)" }));
  return { name: zip.suggestedFilename(), files: await filesInZip(zip) };
};

test.describe("Batch journeys", () => {
  test("BAT-06 an edited request is marked, and Generate All uses the edit", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [USERS, ORDERS]);
    await expect(page.getByTestId("edited-dot")).toHaveCount(0);
    await editValue(page.getByTestId("batch-editor-panel"), "Endpoint", "/members");
    await expect(page.getByTestId("edited-dot")).toHaveCount(1);
    await expect(
      requests(page).getByRole("button", { name: "GET /members", exact: true })
    ).toBeVisible();

    const dialog = await openGenerateAll(page);
    await generateAll(dialog);
    await expect(dialog.getByRole("tabpanel")).toContainText('get("/members")');
  });

  test("BAT-13 REST Assured as a full project: one class, both hosts, pom.xml, build.gradle and testng.xml in a zip", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [USERS, ORDERS]);
    const dialog = await openGenerateAll(page);
    await dialog.getByLabel("Test Class Name").fill("ShopSuiteTest");
    await dialog.getByLabel("pom.xml").selectOption("full");
    await dialog.getByLabel("Java version").selectOption("17");
    await generateAll(dialog);
    await expect(dialog.getByRole("tab", { name: "Combined Test Class" })).toBeVisible();
    const { name, files } = await zipOf(page, dialog);
    expect(name).toBe("ShopSuiteTest.zip");
    expect([...files.keys()].sort()).toEqual(
      [
        ".env.example",
        ".gitignore",
        "build.gradle",
        "pom.xml",
        "src/test/java/ShopSuiteTest.java",
        "testng.xml",
      ].sort()
    );
    const code = files.get("src/test/java/ShopSuiteTest.java")!;
    expect(code).toContain("https://api.example.com");
    expect(code).toContain("https://shop.example.com");
    expect(code).not.toContain(TOKEN);
    expect(files.get("testng.xml")).toContain('<class name="ShopSuiteTest"/>');
    expect(files.get("pom.xml")).toContain("<maven.compiler.source>17<");
  });

  test("BAT-14 one class per request: each gets its own file in the zip", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [USERS, ORDERS]);
    const dialog = await openGenerateAll(page);
    await dialog.getByLabel("Files").selectOption("perRequest");
    await dialog.getByLabel("Test framework").selectOption("junit5");
    await dialog.getByLabel("pom.xml").selectOption("full");
    await generateAll(dialog);
    const { files } = await zipOf(page, dialog);
    expect(files.get("src/test/java/GetUsersTest.java")).toContain("public class GetUsersTest");
    expect(files.get("src/test/java/PostOrdersTest.java")).toContain("public class PostOrdersTest");
    expect(files.get("pom.xml")).toContain("junit-jupiter");
    expect(files.has("testng.xml")).toBe(false);
  });

  test("BAT-15 Java HttpClient and Playwright Java: one class for the batch", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [USERS, ORDERS]);
    const dialog = await openGenerateAll(page);
    for (const [target, sign] of [
      ["java-httpclient", "java.net.http.HttpClient"],
      ["playwright-java", "APIRequestContext"],
    ] as const) {
      await dialog.getByLabel("Language & framework").selectOption(target);
      await generateAll(dialog);
      const { files } = await zipOf(page, dialog);
      const code = files.get("src/test/java/BatchApiTest.java")!;
      expect(code, target).toContain(sign);
      expect(code, target).toContain("public void testGet_users()");
      expect(code, target).toContain("public void testPost_orders()");
      await dialog.getByRole("button", { name: "Back to Config" }).click();
    }
  });

  test("BAT-16 Playwright TypeScript: one spec file per request, in a zip", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [USERS, ORDERS]);
    const dialog = await openGenerateAll(page);
    await dialog.getByLabel("Language & framework").selectOption("playwright-ts");
    // Java and REST Assured settings are not offered.
    await expect(dialog.getByLabel("Test framework")).toHaveCount(0);
    await expect(dialog.getByLabel("pom.xml")).toHaveCount(0);
    await dialog.getByLabel("Files").selectOption({ label: "One spec file per request" });
    await dialog.getByLabel("Test Suite Name").fill("ShopSuite");
    await generateAll(dialog);
    const { name, files } = await zipOf(page, dialog);
    expect(name).toBe("ShopSuite.zip");
    expect([...files.keys()].sort()).toEqual(
      [
        ".env.example",
        ".gitignore",
        "get-users-test.spec.ts",
        "hide-secrets.ts",
        "package.json",
        "playwright.config.ts",
        "post-orders-test.spec.ts",
      ].sort()
    );
    expect(files.get("post-orders-test.spec.ts")).toContain("https://shop.example.com/orders");
  });

  test("BAT-17 Python pytest: one module with a test per request", async ({ mockPage: page }) => {
    await openBatch(page, [USERS, ORDERS]);
    const dialog = await openGenerateAll(page);
    await dialog.getByLabel("Language & framework").selectOption("python-pytest");
    await generateAll(dialog);
    const code = dialog.getByRole("tabpanel");
    await expect(code).toContainText("def test_get_users():");
    await expect(code).toContainText("def test_post_orders():");
    await expect(await openTab(dialog, "requirements.txt")).toContainText("requests");
  });

  test("BAT-18 the shared settings reach every test: style, logging, status check, no pom", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [USERS, ORDERS]);
    const dialog = await openGenerateAll(page);
    await dialog.getByRole("checkbox", { name: "given / when / then style" }).check();
    await dialog.getByRole("checkbox", { name: "Log requests and responses" }).uncheck();
    await dialog.getByRole("checkbox", { name: "Check the status code" }).uncheck();
    await dialog.getByLabel("pom.xml").selectOption("none");
    await generateAll(dialog);
    const code = dialog.getByRole("tabpanel");
    await expect(code).toContainText(".when()");
    await expect(code).not.toContainText("statusCode(200)");
    await expect(code).not.toContainText("log().all()");
    await expect(dialog.getByRole("tab", { name: /pom\.xml/ })).toHaveCount(0);
  });

  test("BAT-19 a changed test name and expected status are used", async ({ mockPage: page }) => {
    await openBatch(page, [USERS, ORDERS]);
    const dialog = await openGenerateAll(page);
    await dialog.getByRole("textbox", { name: "Method name for POST /orders" }).fill("placesOrder");
    await dialog.getByRole("spinbutton", { name: "Expected status for POST /orders" }).fill("202");
    await generateAll(dialog);
    const code = dialog.getByRole("tabpanel");
    await expect(code).toContainText("public void placesOrder()");
    await expect(code).toContainText("Assert.assertEquals(statusCode, 202");
  });

  test("BAT-20 Stop ends a run that is under way and nothing is generated", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [USERS, ORDERS]);
    // Hold back the script that does the work, so the run is still going when Stop is pressed.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.context().route(/batchWorker/, async (route) => {
      await gate;
      await route.continue().catch(() => undefined);
    });
    const dialog = await openGenerateAll(page);
    await dialog.getByRole("button", { name: "Generate All", exact: true }).click();
    await expect(dialog.getByRole("button", { name: /^Generating/ })).toBeDisabled();
    await dialog.getByRole("button", { name: "Stop" }).click();
    await expect(dialog.getByRole("status")).toHaveText(
      "Generation stopped. Nothing was generated."
    );
    await expect(dialog.getByText("Generated Batch Code")).toHaveCount(0);

    release();
    await generateAll(dialog); // and it can be started again
  });

  test("BAT-23 after a reload the batch is back; its secret can be typed in again, and Generate All reads it from its variable", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [USERS, ORDERS]);
    await expect
      .poll(() => page.evaluate(() => JSON.stringify(window.history.state)))
      .toContain("[REDACTED]");
    await reload(page);
    const button = page.getByRole("button", { name: "Generate All", exact: true });
    await expect(requests(page).getByRole("listitem")).toHaveCount(2);
    await expect(button).toBeEnabled();
    await expect(page.getByText("Read from API_TOKEN").first()).toBeVisible();
    await editValue(
      page.getByTestId("batch-editor-panel"),
      "Authorization",
      "Bearer fake-token-second"
    );
    await expect(page.getByText("Read from API_TOKEN")).toHaveCount(0);
    const dialog = await openGenerateAll(page);
    await generateAll(dialog);
    await expect(dialog.getByRole("tabpanel")).toContainText('env("API_TOKEN")');
    await expect(dialog.getByRole("tabpanel")).not.toContainText("[REDACTED]");
  });

  test("BAT-24 leaving and coming back with Forward restores the batch with its live values", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [USERS, ORDERS]);
    await expect
      .poll(() => page.evaluate(() => JSON.stringify(window.history.state)))
      .toContain("[REDACTED]");
    await page.goBack();
    await expect(page).toHaveURL(/\/playground$/);
    await page.goForward();
    await expect(requests(page).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Generate All", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Reveal value of Authorization" }).click();
    await expect(page.getByTestId("batch-editor-panel")).toContainText(TOKEN);
  });

  test("BAT-29 the page has one scrollbar, and the request list stays in view beside a long request", async ({
    mockPage: page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 700 });
    await openBatch(page, [USERS, ORDERS]);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scrollers = await page
      .getByTestId("batch-editor-panel")
      .evaluate((el) =>
        [el, ...el.querySelectorAll("*")].filter(
          (e) =>
            // The live code beside the editor scrolls in its own box, as it does for one request.
            !e.closest("section")?.querySelector('[aria-label="Hide live code"]') &&
            /auto|scroll/.test(getComputedStyle(e).overflowY) &&
            e.scrollHeight > e.clientHeight + 1
        ).length
      );
    expect(scrollers).toBe(0);
    await expect(page.getByRole("button", { name: "Generate All", exact: true })).toBeInViewport();
    await expect(requests(page)).toBeInViewport();
  });
});
