import { test, expect } from "../fixtures";
import {
  FAKE_TOKEN,
  USERS_GET,
  USERS_POST,
  clipboardText,
  downloadFrom,
  editValue,
  openEditor,
  openTab,
  reload,
  sectionButton,
  textOf,
} from "./helpers";
import type { Page } from "@playwright/test";

/** Editor journeys (EDT-xx in docs/testing/e2e-journeys.md). */

const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const redo = (page: Page) => page.getByRole("button", { name: "Redo", exact: true });
const toolbar = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const liveCode = (page: Page) => page.getByRole("region", { name: "Live code" });

/** The request as Preview would send it: the reconstructed cURL. */
async function previewCurl(page: Page) {
  await toolbar(page, "Preview").click();
  const dialog = page.getByRole("dialog", { name: "Request Preview" });
  await dialog.getByRole("button", { name: "Reconstructed cURL", exact: true }).click();
  return { dialog, curl: dialog.getByLabel("reconstructed cURL text") };
}

test.describe("Editing a request", () => {
  test("EDT-04 method, base URL and endpoint are edited in place and Preview shows the new request", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    await editValue(page, "Method", "HEAD");
    await editValue(page, "Base URL", "https://staging.example.com");
    await editValue(page, "Endpoint", "/v2/users");

    const { curl } = await previewCurl(page);
    await expect(curl).toContainText("https://staging.example.com/v2/users?page=1&limit=10");
    await expect(curl).toContainText("-I"); // HEAD
    await expect(curl).not.toContainText("api.example.com");
  });

  test("EDT-48 a whole address put in Endpoint replaces the base URL, endpoint and query parameters", async ({
    mockPage: page,
  }) => {
    await openEditor(page, "curl 'https://api.example.com/users/{id}?limit=10'");
    // The address is shown once, as its parts.
    await expect(page.getByRole("button", { name: "Edit URL", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Edit Endpoint", exact: true }).click();
    await page.getByLabel("Value of Endpoint").fill("https://other.example.com/things?x=5");
    await page.keyboard.press("Enter");
    await expect(page.getByText("https://other.example.com", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("/things", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit x", exact: true })).toBeAttached();
    await expect(page.getByRole("button", { name: "Edit limit", exact: true })).toHaveCount(0);
    await expect(liveCode(page).getByRole("tabpanel")).toContainText('"/things"');
    await expect(liveCode(page).getByRole("tabpanel")).not.toContainText("/users");
  });

  test("EDT-49 a value is edited with the keyboard alone: Enter saves, Esc puts it back", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    const edit = page.getByRole("button", { name: "Edit Accept", exact: true });
    const box = page.getByLabel("Value of Accept", { exact: true });
    // On screen without pointing at the row.
    await expect(edit).toHaveCSS("opacity", "1");
    await edit.press("Enter");
    await expect(box).toBeFocused();
    await box.fill("text/csv");
    await page.keyboard.press("Enter");
    await expect(box).toHaveCount(0);
    await expect(edit).toBeFocused();
    await expect(liveCode(page).getByRole("tabpanel")).toContainText("text/csv");

    await edit.press("Enter");
    await box.fill("wrong");
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(page.getByText("text/csv", { exact: true }).first()).toBeVisible();

    await page.getByRole("button", { name: "Add Entry to Headers" }).click();
    const dialog = page.getByRole("dialog", { name: "Add New Entry" });
    await dialog.getByLabel("Key").fill("X-Trace");
    await dialog.getByLabel("Value").fill("abc");
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Edit X-Trace", exact: true })).toBeVisible();
  });

  test("EDT-50 a value typed but not saved is in the live code and in the generated code", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    await page.getByRole("button", { name: "Edit Endpoint", exact: true }).click();
    await page.getByLabel("Value of Endpoint").fill("/members");
    await expect(liveCode(page).getByRole("tabpanel")).toContainText('"/members"');
    await expect(page.getByLabel("Value of Endpoint")).toBeVisible(); // still open

    await toolbar(page, "Generate Code").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Generate Code", exact: true }).click();
    await expect(dialog.getByRole("tabpanel")).toContainText('"/members"');
  });

  test("EDT-51 the live code stays on screen while the lower sections are edited", async ({
    mockPage: page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 700 });
    await openEditor(page);
    await expect(liveCode(page).getByRole("tabpanel")).toContainText("public class ApiTest");
    const zip = page.getByRole("button", { name: "Edit zip", exact: true });
    await zip.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
    await zip.scrollIntoViewIfNeeded();
    const box = (await liveCode(page).boundingBox())!;
    expect(box.y).toBeLessThan(200);
    expect(box.y + box.height).toBeGreaterThan(300);
  });

  test("EDT-05 a header, a query parameter and a cookie are edited", async ({ mockPage: page }) => {
    await openEditor(page, USERS_GET);
    await editValue(page, "Accept", "application/vnd.api+json");
    await editValue(page, "page", "7");
    await editValue(page, "theme", "light");

    const { curl } = await previewCurl(page);
    await expect(curl).toContainText("Accept: application/vnd.api+json");
    await expect(curl).toContainText("page=7&limit=10");
    await expect(curl).toContainText("theme=light");
  });

  test("EDT-06 body values are edited and keep their type: text stays text, a number stays a number", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    await editValue(page, "name", "12345");
    await editValue(page, "age", "31");
    await editValue(page, "city", "Bengaluru");

    const { curl } = await previewCurl(page);
    await expect(curl).toContainText(/"name":\s*"12345"/);
    await expect(curl).toContainText(/"age":\s*31\b/);
    await expect(curl).toContainText(/"city":\s*"Bengaluru"/);
  });

  test("EDT-07 a plain text body is edited in one box", async ({ mockPage: page }) => {
    await openEditor(
      page,
      'curl -X POST https://api.example.com/notes -H "Content-Type: text/plain" -d "hello world"'
    );
    await page.getByRole("button", { name: "Edit body", exact: true }).click();
    await page
      .getByTestId("batch-editor-panel")
      .or(page.locator("main"))
      .first()
      .locator("textarea")
      .fill("good bye");
    await page.getByRole("button", { name: "Save body", exact: true }).click();
    await expect(liveCode(page).getByRole("tabpanel")).toContainText(
      'String requestBody = "good bye";'
    );
  });

  test("EDT-08 a proxy is edited as host, port and sign-in", async ({ mockPage: page }) => {
    await openEditor(
      page,
      "curl -x http://puser:fake-proxy-pass@proxy.example.com:8080 https://api.example.com/x"
    );
    await page.getByRole("button", { name: "Edit Proxy", exact: true }).click();
    await page.getByRole("textbox", { name: "Host", exact: true }).fill("proxy2.example.com");
    await page.getByRole("textbox", { name: "Port", exact: true }).fill("3128");
    await page.getByRole("button", { name: "Save Proxy", exact: true }).click();
    await expect(liveCode(page).getByRole("tabpanel")).toContainText(
      'ProxySpecification.host("proxy2.example.com").withPort(3128)'
    );
  });

  test("EDT-10 deleting the last entry of a section removes the section", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    await expect(sectionButton(page, "Cookies")).toBeVisible();
    await page.getByRole("button", { name: "Delete theme", exact: true }).click();
    await expect(sectionButton(page, "Cookies")).toHaveCount(0);
    const { curl } = await previewCurl(page);
    await expect(curl).not.toContainText("theme");
  });

  test("EDT-11 ticked entries are deleted together; Clear only unticks them", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    const tick = (name: string) =>
      page.getByRole("checkbox", { name: `Select ${name} for deletion`, exact: true });
    await tick("page").click();
    await tick("Accept").click();
    await page.getByRole("button", { name: "Clear (2)" }).click();
    await expect(page.getByRole("button", { name: /^Delete \(/ })).toHaveCount(0);
    await expect(tick("page")).not.toBeChecked();

    await tick("page").click();
    await tick("Accept").click();
    await page.getByRole("button", { name: "Delete (2)" }).click();
    await expect(tick("page")).toHaveCount(0);
    await expect(tick("Accept")).toHaveCount(0);
    await expect(tick("limit")).toBeVisible();
    const { curl } = await previewCurl(page);
    await expect(curl).toContainText("/users?limit=10");
    await expect(curl).not.toContainText("Accept");
  });

  test("EDT-12 a new header is added and reaches the code", async ({ mockPage: page }) => {
    await openEditor(page, USERS_GET);
    await page.getByRole("button", { name: "Add Entry to Headers" }).click();
    const dialog = page.getByRole("dialog", { name: "Add New Entry" });
    await expect(dialog.getByRole("button", { name: "Add Entry" })).toBeDisabled();
    await dialog.getByLabel("Key").fill("X-Trace");
    await dialog.getByLabel("Value").fill("abc");
    await dialog.getByRole("button", { name: "Add Entry" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Edit X-Trace", exact: true })).toBeAttached();
    await expect(liveCode(page).getByRole("tabpanel")).toContainText('"X-Trace", "abc"');
  });

  test("EDT-13 adding a header that exists, in any case, asks before replacing it", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    await page.getByRole("button", { name: "Add Entry to Headers" }).click();
    const dialog = page.getByRole("dialog", { name: "Add New Entry" });
    await dialog.getByLabel("Key").fill("accept");
    await dialog.getByLabel("Value").fill("text/csv");
    await dialog.getByRole("button", { name: "Add Entry" }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      '"Accept" already exists (header names ignore case)'
    );
    await dialog.getByRole("button", { name: "Replace" }).click();

    await expect(page.getByRole("button", { name: "Edit accept", exact: true })).toBeAttached();
    await expect(page.getByRole("button", { name: "Edit Accept", exact: true })).toHaveCount(0);
    await expect(page.getByText("text/csv", { exact: true }).first()).toBeVisible();
  });

  test("EDT-14 a missing section is added, and a flag put in it", async ({ mockPage: page }) => {
    await openEditor(page, "curl https://api.example.com/users");
    await page.getByRole("button", { name: /^Add Section/ }).click();
    const dialog = page.getByRole("dialog", { name: "Add Missing Section" });
    await dialog.getByRole("combobox").click();
    await page.getByRole("option", { name: "SSL/TLS Configuration" }).click();
    await dialog.getByRole("button", { name: "Add Section" }).click();

    await expect(sectionButton(page, "SSL/TLS Configuration")).toBeVisible();
    await page.getByRole("button", { name: "Add Flag to SSL/TLS Configuration" }).click();
    const flag = page.getByRole("dialog", { name: "Add Flag" });
    await flag.getByLabel("Flag Name").fill("insecure");
    await flag.getByRole("button", { name: "Add Flag" }).click();
    await expect(page.getByText("Skip certificate check", { exact: true })).toBeVisible();
    await expect(liveCode(page).getByRole("tabpanel")).toContainText("relaxedHTTPSValidation");

    await page.getByRole("button", { name: "Delete flag Skip certificate check" }).click();
    await expect(liveCode(page).getByRole("tabpanel")).not.toContainText("relaxedHTTPSValidation");
  });

  test("EDT-53 a body is added to a request that has none", async ({ mockPage: page }) => {
    await openEditor(page, "curl -X POST https://api.example.com/users");
    await page.getByRole("button", { name: /^Add Section/ }).click();
    const dialog = page.getByRole("dialog", { name: "Add Missing Section" });
    await dialog.getByRole("combobox").click();
    // Each part of a request once, and only parts that reach the code.
    await expect(page.getByRole("option")).toHaveText([
      "Query Parameters",
      "Headers",
      "Cookies",
      "Request Body",
      "Form Data",
      "Auth Configuration",
      "Network Configuration",
      "SSL/TLS Configuration",
      "Proxy Configuration",
      "Transfer Configuration",
    ]);
    await page.getByRole("option", { name: "Request Body" }).click();
    await dialog.getByLabel("Body").fill('{"name": "Asha"}');
    await dialog.getByRole("button", { name: "Add Section" }).click();
    await expect(sectionButton(page, "Request Body")).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit name", exact: true })).toBeVisible();
    const { curl } = await previewCurl(page);
    await expect(curl).toContainText("Asha");
    await expect(curl).toContainText("Content-Type: application/json");
  });

  test("EDT-15 a section is deleted only after confirming", async ({ mockPage: page }) => {
    await openEditor(page, USERS_GET);
    const remove = page.getByRole("button", { name: "Delete Section Query Parameters" });
    await remove.click();
    const dialog = page.getByRole("dialog", { name: "Delete section?" });
    await expect(dialog).toContainText('"Query Parameters" section and all its entries');
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(sectionButton(page, "Query Parameters")).toBeVisible();

    await remove.click();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(sectionButton(page, "Query Parameters")).toHaveCount(0);
    const { curl } = await previewCurl(page);
    await expect(curl).not.toContainText("limit=10");
  });

  test("EDT-16 undo and redo step through edits, by button", async ({ mockPage: page }) => {
    await openEditor(page, USERS_GET);
    await expect(undo(page)).toBeDisabled();
    await editValue(page, "page", "2");
    await editValue(page, "page", "3");
    const value = page
      .getByRole("button", { name: "Edit page", exact: true })
      .locator("xpath=../..");

    await undo(page).click();
    await expect(value.locator("pre")).toHaveText("2");
    await undo(page).click();
    await expect(value.locator("pre")).toHaveText("1");
    await expect(undo(page)).toBeDisabled();
    await redo(page).click();
    await redo(page).click();
    await expect(value.locator("pre")).toHaveText("3");
    await expect(redo(page)).toBeDisabled();
  });

  test("EDT-17 Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z do the same, but not while typing in a field", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    await editValue(page, "limit", "50");
    const value = page
      .getByRole("button", { name: "Edit limit", exact: true })
      .locator("xpath=../..")
      .locator("pre");
    await page.keyboard.press("Control+z");
    await expect(value).toHaveText("10");
    await page.keyboard.press("Control+y");
    await expect(value).toHaveText("50");
    await page.keyboard.press("Control+z");
    await expect(value).toHaveText("10");
    await page.keyboard.press("Control+Shift+z");
    await expect(value).toHaveText("50");

    // In a field, Ctrl+Z is the browser's own text undo: the saved edit stays.
    await page.getByRole("button", { name: "Edit page", exact: true }).click();
    await page.getByRole("textbox", { name: "Value of page", exact: true }).focus();
    await page.keyboard.press("Control+z");
    await expect(value).toHaveText("50");
  });

  test("EDT-18 body nodes collapse and expand, one or all at once", async ({ mockPage: page }) => {
    await openEditor(page);
    const city = page.getByText("city:", { exact: true });
    await expect(city).toBeVisible();
    await page.getByRole("button", { name: "Collapse address", exact: true }).click();
    await expect(city).toHaveCount(0);
    await page.getByRole("button", { name: "Expand address", exact: true }).click();
    await expect(city).toBeVisible();

    await page.getByRole("button", { name: "Collapse all body nodes" }).click();
    await expect(city).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Expand tags", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Expand all body nodes" }).click();
    await expect(city).toBeVisible();
  });

  test("EDT-19 a list of more than 100 items shows a page at a time", async ({
    mockPage: page,
  }) => {
    const ids = Array.from({ length: 150 }, (_, i) => i + 1);
    await openEditor(
      page,
      `curl -X POST https://api.example.com/bulk -H "Content-Type: application/json" -d '${JSON.stringify({ ids })}'`
    );
    await expect(page.getByText("[99]:", { exact: true })).toBeVisible();
    await expect(page.getByText("[149]:", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: /^Show 50 more/ }).click();
    await expect(page.getByText("[149]:", { exact: true })).toBeVisible();
  });

  test("EDT-20 a very large body opens as raw JSON, is edited there, and the code waits to be asked", async ({
    mockPage: page,
  }) => {
    const rows = Array.from({ length: 21_000 }, (_, i) => i);
    await openEditor(
      page,
      `curl -X POST https://api.example.com/bulk -H "Content-Type: application/json" -d '${JSON.stringify({ rows })}'`
    );
    await expect(page.getByText(/^Large body \(/)).toBeVisible();
    const live = liveCode(page);
    await expect(live.getByText(/the code updates when you ask/)).toBeVisible();
    await live.getByRole("button", { name: "Update code" }).click();
    await expect(live.getByRole("tab", { name: "Test Code" })).toBeVisible();

    await page.getByRole("button", { name: "Edit raw JSON" }).click();
    const raw = page.getByRole("textbox", { name: "Raw request body JSON" });
    await raw.fill("{ oops");
    await page.getByRole("button", { name: "Apply JSON" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Not valid JSON" })).toBeVisible();
    await raw.fill('{"rows":[1,2],"note":"small now"}');
    await page.getByRole("button", { name: "Apply JSON" }).click();
    // Small enough for the tree again.
    await expect(page.getByText('"small now"').first()).toBeVisible();
    await expect(page.getByText(/^Large body \(/)).toHaveCount(0);
  });

  test("EDT-21 a whole object of the body is edited as JSON", async ({ mockPage: page }) => {
    await openEditor(page);
    await page.getByRole("button", { name: "Edit address", exact: true }).click();
    const box = page.getByLabel("Value of address", { exact: true });
    await expect(box).toHaveValue(/"city": "Chennai"/, { timeout: 5_000 });
    await box.fill('{"city":"Mysuru"}');
    await page.getByRole("button", { name: "Save address", exact: true }).click();
    await expect(page.getByText('"Mysuru"').first()).toBeVisible();
  });
});

test.describe("Reviewing a request", () => {
  test("EDT-23 one change is reverted from Review Changes, the others stay", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    await editValue(page, "page", "9");
    await editValue(page, "limit", "99");
    await toolbar(page, "Changes").click();
    const dialog = page.getByRole("dialog", { name: "Review Changes" });
    // The full URL is listed too, since it changes with its parameters.
    await expect(dialog.getByText("3 modified")).toBeVisible();
    await dialog.getByRole("button", { name: "Revert query_params.page" }).click();
    await expect(dialog.getByText("2 modified")).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).first().click();
    const { curl } = await previewCurl(page);
    await expect(curl).toContainText("page=1&limit=99");
  });

  test("EDT-24 Review Changes compares the raw JSON before and after", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    await editValue(page, "page", "9");
    await toolbar(page, "Changes").click();
    const dialog = page.getByRole("dialog", { name: "Review Changes" });
    await dialog.getByRole("tab", { name: "Raw JSON" }).click();
    await expect(dialog.getByLabel("original request JSON", { exact: true })).toContainText(
      /"page": "1"/
    );
    await expect(dialog.getByLabel("current request JSON", { exact: true })).toContainText(
      /"page": "9"/
    );
  });

  test("EDT-47 more than 200 changes are listed a page at a time", async ({ mockPage: page }) => {
    const rows = Array.from({ length: 21_000 }, (_, i) => i);
    await openEditor(
      page,
      `curl -X POST https://api.example.com/bulk -H "Content-Type: application/json" -d '${JSON.stringify({ rows })}'`
    );
    await page.getByRole("button", { name: "Edit raw JSON" }).click();
    const edited = rows.map((n) => (n < 250 ? -1 - n : n));
    await page
      .getByRole("textbox", { name: "Raw request body JSON" })
      .fill(JSON.stringify({ rows: edited }));
    await page.getByRole("button", { name: "Apply JSON" }).click();
    await toolbar(page, "Changes").click();
    const dialog = page.getByRole("dialog", { name: "Review Changes" });
    await expect(dialog.getByText("250 modified")).toBeVisible();
    await expect(dialog.getByRole("row")).toHaveCount(201); // the header and one page
    await dialog.getByRole("button", { name: "Show 50 more" }).click();
    await expect(dialog.getByRole("row")).toHaveCount(251);
  });

  test("EDT-25 Preview shows the URL, headers, cookies and body, secrets hidden until revealed", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    await toolbar(page, "Preview").click();
    const dialog = page.getByRole("dialog", { name: "Request Preview" });
    await expect(dialog.getByText("https://api.example.com/users", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Authorization:")).toBeVisible();
    await expect(dialog).not.toContainText(FAKE_TOKEN);
    await dialog.getByRole("button", { name: "Reveal value of Authorization" }).click();
    await expect(dialog).toContainText(FAKE_TOKEN);
    await dialog.getByRole("button", { name: "Request Body", exact: true }).click();
    await expect(dialog.getByLabel("request body text")).toContainText("John Doe");
    await dialog.getByRole("button", { name: "Close" }).first().click();
    await expect(dialog).toBeHidden();
  });

  test("EDT-26 the edited request is copied as cURL, with or without its secrets", async ({
    mockPage: page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openEditor(page);
    await editValue(page, "Endpoint", "/members");
    const { dialog } = await previewCurl(page);
    await dialog.getByRole("checkbox", { name: "Redact secrets when copying" }).check();
    await dialog.getByRole("button", { name: "Copy cURL" }).click();
    await expect(dialog.getByText("Copied!")).toBeVisible();
    const redacted = await clipboardText(page);
    expect(redacted).toContain("https://api.example.com/members");
    expect(redacted).not.toContain(FAKE_TOKEN);

    await dialog.getByRole("checkbox", { name: "Redact secrets when copying" }).uncheck();
    await dialog.getByRole("button", { name: /^(Copy cURL|Copied!)$/ }).click();
    await expect.poll(() => clipboardText(page)).toContain(FAKE_TOKEN);
  });

  test("EDT-27 the copied cURL, pasted back, opens the same request", async ({
    mockPage: page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openEditor(page);
    const { dialog } = await previewCurl(page);
    await dialog.getByRole("button", { name: "Copy cURL" }).click();
    await expect(dialog.getByText("Copied!")).toBeVisible();
    const copied = await clipboardText(page);

    await openEditor(page, copied);
    await expect(page.getByRole("button", { name: /^Request Details/ })).toContainText("POST");
    await expect(page.getByText('"John Doe"').first()).toBeVisible();
    await expect(page.getByText('"Chennai"').first()).toBeVisible();
    await expect(page.getByText("Authorization", { exact: true }).first()).toBeVisible();
  });

  test("EDT-31 the copied cURL of an upload keeps its file", async ({ mockPage: page }) => {
    await openEditor(
      page,
      'curl -X POST https://api.example.com/upload -F "file=@document.pdf" -F "category=documents"'
    );
    const { curl } = await previewCurl(page);
    await expect(curl).toContainText("category=documents");
    await expect(curl).toContainText("file=@document.pdf", { timeout: 3_000 });
  });

  test("EDT-32 the copied cURL keeps the proxy, user agent, referer and time limits", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      'curl -x http://proxy.example.com:8080 -A "MyAgent/1.0" -e "https://ref.example.com" --max-time 30 https://api.example.com/slow'
    );
    const { curl } = await previewCurl(page);
    await expect(curl).toContainText("https://api.example.com/slow");
    for (const kept of ["proxy.example.com:8080", "MyAgent/1.0", "https://ref.example.com", "30"])
      await expect(curl, kept).toContainText(kept, { timeout: 3_000 });
  });

  test("EDT-28 Export saves the edited request as JSON with secrets replaced", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    await editValue(page, "Endpoint", "/members");
    await toolbar(page, "Export").click();
    const dialog = page.getByRole("dialog", { name: "Export JSON" });
    const file = await downloadFrom(page, dialog.getByRole("button", { name: "Download JSON" }));
    expect(file.suggestedFilename()).toMatch(/^parsed-curl-.*\.redacted\.json$/);
    const text = await textOf(file);
    expect(text).not.toContain(FAKE_TOKEN);
    expect(text).toContain("[REDACTED]");
    expect(JSON.parse(text)).toMatchObject({ method: "POST", endpoint: "/members" });
  });

  test("EDT-29 Export keeps the real secrets only when asked, and says so", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    await toolbar(page, "Export").click();
    const dialog = page.getByRole("dialog", { name: "Export JSON" });
    await dialog.getByRole("checkbox", { name: "Redact secrets in the downloaded file" }).uncheck();
    await expect(dialog.getByText(/The file will contain the real secret values/)).toBeVisible();
    const file = await downloadFrom(page, dialog.getByRole("button", { name: "Download JSON" }));
    expect(file.suggestedFilename()).not.toContain("redacted");
    expect(await textOf(file)).toContain(FAKE_TOKEN);
  });

  test("EDT-30 copying the exported JSON takes what is on screen: masked until revealed", async ({
    mockPage: page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openEditor(page);
    await toolbar(page, "Export").click();
    const dialog = page.getByRole("dialog", { name: "Export JSON" });
    await dialog.getByRole("button", { name: "Copy request json" }).click();
    await expect.poll(() => clipboardText(page)).toContain('"method": "POST"');
    expect(await clipboardText(page)).not.toContain(FAKE_TOKEN);
    await dialog
      .getByRole("region", { name: "Secret values" })
      .getByRole("button", { name: /Reveal value of .*Authorization/ })
      .click();
    await dialog.getByRole("button", { name: "Copy request json" }).click();
    await expect.poll(() => clipboardText(page)).toContain(FAKE_TOKEN);
  });
});

test.describe("Coming back to a request", () => {
  test("EDT-36 after a reload the secret is typed in again and code is generated with the new value", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    await reload(page);
    const generate = page.getByRole("button", { name: "Generate Code", exact: true });
    await expect(generate).toBeEnabled();
    await expect(page.getByText("Read from API_TOKEN").first()).toBeVisible();
    await expect(liveCode(page)).toContainText("ApiSpec.credentials()");

    await editValue(page, "Authorization", "Bearer fake-token-second");
    await expect(page.getByText(/were left out when this was saved/)).toHaveCount(0);
    await expect(generate).toBeEnabled();
    const live = liveCode(page);
    await live.getByRole("checkbox", { name: "Read secrets from environment variables" }).uncheck();
    await live.getByRole("button", { name: "Reveal value of generated code" }).click();
    await expect(live.getByRole("tabpanel")).toContainText("Bearer fake-token-second");
  });

  test("EDT-52 after a reload the client key can be typed in again", async ({ mockPage: page }) => {
    await openEditor(page, "curl --cert client.pem --key client.key https://api.example.com/secure");
    await reload(page);
    const generate = page.getByRole("button", { name: "Generate Code", exact: true });
    await expect(generate).toBeDisabled();
    while (await page.getByText("Redacted: re-enter value").count()) {
      const left = await page.getByText("Redacted: re-enter value").count();
      await page
        .getByText("Redacted: re-enter value")
        .first()
        .locator("xpath=ancestor::div[contains(@class,'grid')][1]")
        .getByRole("button", { name: /^Edit / })
        .click();
      await page.keyboard.type("client.key");
      await page.keyboard.press("Enter");
      await expect(page.getByText("Redacted: re-enter value")).toHaveCount(left - 1);
    }
    await expect(generate).toBeEnabled();
  });

  test("EDT-38 a request left for more than 8 hours is gone, and the page says so", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    await expect
      .poll(() => page.evaluate(() => sessionStorage.getItem("curlcraft_editor_state")))
      .not.toBeNull();
    // Nine hours later (only the page's clock moves), the tab is opened on /editor again.
    await page.clock.setFixedTime(Date.now() + 9 * 60 * 60 * 1000);
    page.once("dialog", (d) => void d.accept());
    await page.goto("/editor");
    await expect(page.getByText("Your saved request has expired")).toBeVisible();
    await page.getByRole("button", { name: "Go to Playground" }).click();
    await expect(page).toHaveURL(/\/playground$/);
  });
});

test.describe("Live code", () => {
  test("EDT-40 the live code follows each edit", async ({ mockPage: page }) => {
    await openEditor(page);
    const code = liveCode(page).getByRole("tabpanel");
    await expect(code).toContainText('request.post("/users")');
    await editValue(page, "Endpoint", "/members");
    await expect(code).toContainText('request.post("/members")');
    await editValue(page, "Method", "PUT");
    await expect(code).toContainText('request.put("/members")');
  });

  test("EDT-41 the live code's language and whether it is shown are remembered", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    await liveCode(page).getByLabel("Language & framework").selectOption("playwright-ts");
    await expect(liveCode(page).getByRole("tabpanel")).toContainText("request.fetch");
    await reload(page);
    await expect(liveCode(page).getByLabel("Language & framework")).toHaveValue("playwright-ts");

    await page.getByRole("button", { name: "Hide live code" }).click();
    await reload(page);
    const toggle = page.getByRole("button", { name: "Live code", exact: true });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(liveCode(page)).toHaveCount(0);
    await toggle.click();
    await expect(liveCode(page)).toBeVisible();
  });

  test("EDT-42 the live code reads secrets from the environment, or holds them, as chosen", async ({
    mockPage: page,
  }) => {
    await openEditor(page);
    const live = liveCode(page);
    await expect(live.getByRole("tabpanel")).toContainText('env("API_TOKEN")');
    await expect(await openTab(live, ".env.example")).toContainText("API_TOKEN=");

    await live.getByRole("checkbox", { name: "Read secrets from environment variables" }).uncheck();
    await expect(live.getByRole("tab", { name: ".env.example" })).toHaveCount(0);
    await expect(live.getByRole("tabpanel")).toContainText("Bearer ••••••••");
    await expect(live).not.toContainText(FAKE_TOKEN);
  });

  test("EDT-43 More options opens the full Generate dialog", async ({ mockPage: page }) => {
    await openEditor(page, USERS_POST);
    await liveCode(page).getByRole("button", { name: "More options" }).click();
    await expect(page.getByRole("dialog").getByText("Code Generation Configuration")).toBeVisible();
  });

  test("EDT-44 Ctrl+G opens the Generate dialog", async ({ mockPage: page }) => {
    await openEditor(page);
    await page.keyboard.press("Control+g");
    await expect(page.getByRole("dialog").getByText("Code Generation Configuration")).toBeVisible();
  });
});

test.describe("On a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("EDT-45 the More actions menu adds a section and exports the request", async ({
    mockPage: page,
  }) => {
    await openEditor(page, USERS_GET);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: /Add Section/ }).click();
    const add = page.getByRole("dialog", { name: "Add Missing Section" });
    await add.getByRole("combobox").click();
    await page.getByRole("option", { name: "Form Data" }).click();
    await add.getByRole("button", { name: "Add Section" }).click();
    await expect(sectionButton(page, "Form Data")).toBeVisible();

    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Export JSON" }).click();
    const dialog = page.getByRole("dialog", { name: "Export JSON" });
    const file = await downloadFrom(page, dialog.getByRole("button", { name: "Download JSON" }));
    expect(JSON.parse(await textOf(file))).toMatchObject({ method: "GET", endpoint: "/users" });
  });
});
