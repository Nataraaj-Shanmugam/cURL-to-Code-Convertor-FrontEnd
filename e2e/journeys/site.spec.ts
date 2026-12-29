import { test, expect } from "../fixtures";
import {
  FAKE_TOKEN,
  clipboardText,
  downloadFrom,
  generate,
  openEditor,
  openGenerate,
} from "./helpers";
import type { Page } from "@playwright/test";

/** Getting around, docs, feedback and privacy (NAV-, DOC-, FBK-, PRV- in docs/testing/e2e-journeys.md). */

const html = (page: Page) => page.locator("html");

test.describe("Getting around", () => {
  test("NAV-05 the page follows the system theme until the user switches, and remembers the switch", async ({
    mockPage: page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await expect(html(page)).toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: "light" });
    await expect(html(page)).not.toHaveClass(/\bdark\b/);

    await page.getByRole("button", { name: "Toggle theme" }).click();
    await expect(html(page)).toHaveClass(/\bdark\b/);
    await page.reload();
    await expect(html(page)).toHaveClass(/\bdark\b/);
    await page.goto("/playground");
    await expect(html(page)).toHaveClass(/\bdark\b/);
  });

  test("NAV-06 the skip link moves past the menu to the page itself", async ({
    mockPage: page,
  }) => {
    await page.goto("/docs");
    await expect(page.getByRole("heading", { level: 1, name: "Documentation" })).toBeVisible();
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await skip.focus();
    await expect(skip).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#main-content$/);
    // The next Tab lands inside the page, not on the menu.
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("#main-content"))).toBe(
      true
    );
  });

  test("NAV-07 a page that fails to load says so, and Reload brings it back", async ({
    mockPage: page,
  }) => {
    await page.goto("/");
    // As after a new release: the file this page needs is gone.
    await page.route(/pages\/Docs/, (route) => route.abort());
    await page.getByRole("banner").getByRole("link", { name: "Docs" }).click();
    await expect(
      page.getByRole("heading", { name: "This page could not be loaded" })
    ).toBeVisible();
    await page.unroute(/pages\/Docs/);
    await page.getByRole("button", { name: "Reload page" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Documentation" })).toBeVisible();
  });

  test("NAV-10 a copy the browser refuses is reported, not shown as done", async ({
    mockPage: page,
  }) => {
    await page.addInitScript(() => {
      Clipboard.prototype.writeText = () => Promise.reject(new Error("denied"));
    });
    await page.goto("/playground");
    await page.getByRole("button", { name: /Simple request$/ }).click();
    await page.getByRole("button", { name: "Copy cURL command" }).click();
    await expect(page.getByText("Could not copy to clipboard")).toBeVisible();
    await expect(page.getByText("cURL command copied to clipboard")).toHaveCount(0);
  });

  test("HOM-05 the How It Works ring turns by itself until it is stopped", async ({
    mockPage: page,
  }) => {
    await page.goto("/");
    const list = page.getByRole("list", { name: "How It Works" });
    await list.scrollIntoViewIfNeeded();
    const front = list.locator('li[aria-current="step"] h3');
    const first = (await front.textContent())!;
    await expect(front).not.toHaveText(first, { timeout: 8_000 });

    await page.getByRole("button", { name: "Stop turning the steps" }).click();
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(800); // a turn already under way ends
    const stopped = (await front.textContent())!;
    await page.waitForTimeout(4_000);
    await expect(front).toHaveText(stopped);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("NAV-04 the phone menu opens, goes to a page and closes", async ({ mockPage: page }) => {
      await page.goto("/");
      const banner = page.getByRole("banner");
      await expect(banner.getByRole("link", { name: "Playground" })).toHaveCount(0);
      await page.getByRole("button", { name: "Toggle menu" }).click();
      await banner.getByRole("link", { name: "Playground" }).click();
      await expect(page).toHaveURL(/\/playground$/);
      await expect(banner.getByRole("link", { name: "Playground" })).toHaveCount(0);
    });
  });
});

test.describe("Docs", () => {
  test("DOC-02 the contents list jumps to a section and marks it; the docs lead to the Playground", async ({
    mockPage: page,
  }) => {
    await page.goto("/docs");
    const contents = page.getByRole("navigation", { name: "On this page" });
    const link = contents.getByRole("link", { name: "Secrets", exact: true });
    await link.click();
    await expect(page).toHaveURL(/#secrets$/);
    await expect(page.getByRole("heading", { level: 2, name: "Secrets" })).toBeInViewport();
    await expect(link).toHaveAttribute("aria-current", "location");
    await page.locator("#quick-start").getByRole("link", { name: "Playground" }).click();
    await expect(page).toHaveURL(/\/playground$/);
  });
});

test.describe("Feedback", () => {
  const review = (page: Page) => page.getByRole("button", { name: "Review feedback" });

  test("FBK-03 the form says what is missing, one thing at a time", async ({ mockPage: page }) => {
    await page.goto("/feedback");
    await review(page).click();
    await expect(page.getByText("Please select a feedback category")).toBeVisible();
    await page.getByRole("radio", { name: "Documentation" }).click();
    await review(page).click();
    await expect(page.getByText("Please provide feedback details")).toBeVisible();
    await page.getByLabel(/Details/).fill("short");
    await review(page).click();
    await expect(
      page.getByText(/Please provide at least \d+ characters of feedback/)
    ).toBeVisible();
    await page.getByLabel(/Details/).fill("Long enough to be useful feedback.");
    await review(page).click();
    await expect(page.getByRole("heading", { name: "Check what will be sent" })).toBeVisible();
  });

  test("FBK-04 rating and category are in the text that is copied; a secret typed in the details is replaced", async ({
    mockPage: page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/feedback");
    await page.getByRole("radio", { name: /4 out of 5/ }).click();
    await page.getByRole("radio", { name: "Performance issue" }).click();
    await page
      .getByLabel(/Details/)
      .fill(`Slow with this header: Authorization: Bearer ${FAKE_TOKEN}`);
    await review(page).click();
    await page.getByRole("button", { name: "Copy text" }).click();
    await expect.poll(() => clipboardText(page)).toContain("**Rating:** 4 of 5 (Great)");
    const text = await clipboardText(page);
    expect(text).toContain("Performance issue");
    expect(text).toContain("Slow with this header");
    expect(text).not.toContain(FAKE_TOKEN);
  });

  test("FBK-05 opening the GitHub issue thanks the user, who can then write another", async ({
    mockPage: page,
    context,
  }) => {
    // Nothing goes to GitHub: its page is answered here.
    await context.route(/^https:\/\/github\.com\//, (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>stub</title>" })
    );
    await page.goto("/feedback");
    await page.getByRole("radio", { name: "Other" }).click();
    await page.getByLabel(/Details/).fill("Just saying hello from a test.");
    await review(page).click();
    const [issue] = await Promise.all([
      context.waitForEvent("page"),
      page.getByRole("link", { name: /Open GitHub issue/ }).click(),
    ]);
    expect(issue.url()).toContain("/issues/new?title=");
    await issue.close();
    await expect(page.getByText("Thank you! GitHub opened in a new tab.")).toBeVisible();
    await page.getByRole("button", { name: "Send more feedback" }).click();
    await expect(page.getByLabel(/Details/)).toHaveValue("");
  });

  test("FBK-06 feedback too long for a GitHub link is cut in the link, not in the preview, and says so", async ({
    mockPage: page,
  }) => {
    const curl = `nothing-to-parse ${"x".repeat(9_000)} THE-END`;
    await page.goto("/playground");
    await page.getByRole("textbox", { name: "cURL command" }).fill(curl);
    await page.getByRole("button", { name: "Parse cURL" }).click();
    await page.getByRole("link", { name: "Report this cURL" }).click();
    await page.getByRole("checkbox", { name: /Include my cURL command/ }).click();
    await page.getByLabel(/Details/).fill("A very long command that does not parse.");
    await review(page).click();
    await expect(page.getByText(/This is too long for a GitHub link/)).toBeVisible();
    await expect(page.getByRole("region", { name: "Feedback preview" })).toContainText("THE-END");
    const href = (await page
      .getByRole("link", { name: /Open GitHub issue/ })
      .getAttribute("href"))!;
    expect(href.length).toBeLessThanOrEqual(7_500);
    expect(href).not.toContain("THE-END");
  });
});

test.describe("Privacy", () => {
  test("PRV-07 from paste to download, nothing is sent to any other site", async ({
    mockPage: page,
    baseURL,
  }) => {
    const own = new URL(baseURL!).origin;
    const elsewhere: string[] = [];
    page.on("request", (r) => {
      const url = r.url();
      if (/^https?:/.test(url) && new URL(url).origin !== own) elsewhere.push(url);
    });
    await openEditor(page);
    const dialog = await openGenerate(page);
    await dialog.getByLabel("Language & framework").selectOption("java-httpclient");
    await generate(dialog);
    await downloadFrom(page, dialog.getByRole("button", { name: "Download All (.zip)" }));
    expect(elsewhere).toEqual([]);
  });
});
