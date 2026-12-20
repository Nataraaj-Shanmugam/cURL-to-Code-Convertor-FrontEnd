import { test, expect, SAMPLE_CURL, SAMPLE_CURL_GET } from "./fixtures";
import type { Page } from "@playwright/test";

/**
 * App shell: focus management, headings, labels, feedback. Everything is driven through the UI;
 * nothing is mocked, and fixtures.ts fails a test that sends anything to a back end.
 */

async function parseToEditor(page: Page) {
  await page.goto("/playground");
  await page.getByLabel("cURL command").fill(SAMPLE_CURL);
  await page.getByRole("button", { name: /Parse cURL/i }).click();
  await page.waitForURL(/\/editor/, { timeout: 10_000 });
  await expect(page.getByRole("button", { name: /Generate Code/i })).toBeVisible();
}

test.describe("Shell: labels, headings and focus", () => {
  test("Playground inputs have a visible label that names them", async ({ mockPage: page }) => {
    await page.goto("/playground");
    const textarea = page.getByRole("textbox", { name: "cURL command" });
    await expect(textarea).toBeVisible();
    await expect(page.locator("label[for]", { hasText: "cURL command" })).toBeVisible();

    await page.getByRole("button", { name: /Add another cURL/i }).click();
    await expect(page.getByRole("textbox", { name: "cURL command 1" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "cURL command 2" })).toBeVisible();
  });

  test("after parsing, focus is on the single <h1> of /editor", async ({ mockPage: page }) => {
    await parseToEditor(page);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Edit Parsed Request");
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  });

  test("the empty editor and the batch editor each have exactly one <h1>", async ({
    mockPage: page,
  }) => {
    await page.goto("/editor");
    await expect(page.locator("h1")).toHaveCount(1);

    await page.goto("/playground");
    await page.getByRole("textbox", { name: "cURL command" }).fill(SAMPLE_CURL);
    await page.getByRole("button", { name: /Add another cURL/i }).click();
    await page.getByRole("textbox", { name: "cURL command 2" }).fill(SAMPLE_CURL_GET);
    await page.getByRole("button", { name: /Parse All/i }).click();
    await page.waitForURL(/\/batch-editor/, { timeout: 10_000 });
    await expect(page.getByRole("button", { name: /Generate All/i })).toBeVisible();
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  });

  for (const [name, button] of [
    ["Export", /^Export$/],
    ["Preview", /^Preview$/],
    ["Reset confirmation", /^Reset$/],
    ["Code generation", /Generate Code/],
  ] as const) {
    test(`${name} dialog returns focus to the button that opened it`, async ({
      mockPage: page,
    }) => {
      await parseToEditor(page);
      const opener = page.getByRole("button", { name: button });
      await opener.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(opener).toBeFocused();
    });
  }
});

test.describe("Unknown routes", () => {
  test("an unknown path shows a 404 page that links back to the Playground", async ({
    mockPage: page,
  }) => {
    await page.goto("/this-page-does-not-exist");
    await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    await expect(page.locator("main")).not.toBeEmpty();
    await page.getByRole("link", { name: /Go to the Playground/i }).click();
    await expect(page).toHaveURL(/\/playground$/);
    await expect(page.getByRole("heading", { level: 1, name: "cURL Playground" })).toBeVisible();
  });
});

test.describe("Feedback (QR-6)", () => {
  const DETAILS = "The Export dialog should offer a one-click download.";

  /** The title and body of the GitHub issue the "Open GitHub issue" link would open. */
  async function issueFromLink(page: Page) {
    const link = page.getByRole("link", { name: /Open GitHub issue/ });
    await expect(link).toBeVisible();
    const url = new URL((await link.getAttribute("href"))!);
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://github.com/Nataraaj-Shanmugam/cURL-to-Code-Convertor-FrontEnd/issues/new"
    );
    await expect(link).toHaveAttribute("target", "_blank");
    return { title: url.searchParams.get("title") ?? "", body: url.searchParams.get("body") ?? "" };
  }

  test("the nav links to /feedback, which previews the GitHub issue before anything is sent", async ({
    mockPage: page,
  }) => {
    await page.goto("/");
    await page.getByRole("banner").getByRole("link", { name: "Feedback" }).click();
    await expect(page).toHaveURL(/\/feedback$/);
    await expect(page.getByRole("heading", { level: 1, name: "Feedback" })).toBeVisible();

    await page.getByRole("radio", { name: "Feature request" }).click();
    await page.getByLabel(/Details/).fill(DETAILS);
    await page.getByRole("button", { name: /Review feedback/i }).click();
    await expect(page.getByRole("heading", { name: "Check what will be sent" })).toBeFocused();
    await expect(page.getByRole("region", { name: "Feedback preview" })).toContainText(DETAILS);

    const issue = await issueFromLink(page);
    expect(issue.body).toContain(DETAILS);
    expect(issue.title.length).toBeGreaterThan(0);

    // Back to edit keeps what was written.
    await page.getByRole("button", { name: "Back to edit" }).click();
    await expect(page.getByLabel(/Details/)).toHaveValue(DETAILS);
  });

  test("Report this cURL on a parse error opens a bug report that can attach the redacted command", async ({
    mockPage: page,
  }) => {
    await page.goto("/playground");
    await page
      .getByLabel("cURL command")
      .fill('invalid-curl-garbage -H "Authorization: Bearer abcdef123456"');
    await page.getByRole("button", { name: /Parse cURL/i }).click();
    await page.getByRole("link", { name: "Report this cURL" }).click();

    await expect(page).toHaveURL(/\/feedback$/);
    await expect(page.getByRole("radio", { name: "Functionality bug" })).toBeChecked();
    await page.getByRole("checkbox", { name: /Include my cURL command/i }).click();
    await page.getByLabel(/Details/).fill("Parsing fails with the message shown.");
    await page.getByRole("button", { name: /Review feedback/i }).click();

    const preview = page.getByRole("region", { name: "Feedback preview" });
    await expect(preview).toContainText("invalid-curl-garbage");
    await expect(preview).not.toContainText("abcdef123456");
    const issue = await issueFromLink(page);
    expect(issue.body).toContain("invalid-curl-garbage");
    expect(issue.body).not.toContain("abcdef123456");
  });
});

test.describe("Playground examples and Copy (QR-7)", () => {
  test("the XML, nested JSON, form-data and query-param examples fill the input; Copy confirms with a toast", async ({
    mockPage: page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/playground");
    const input = page.getByRole("textbox", { name: "cURL command" });

    await page.getByRole("button", { name: /PUT with XML Body/ }).click();
    await expect(input).toHaveValue(/application\/xml.*<user><name>Jane Doe<\/name>/);
    await page.getByRole("button", { name: "Reset" }).click();
    await page.getByRole("button", { name: /Nested JSON Body/ }).click();
    await expect(input).toHaveValue(/"city": \{"city": "Chennai"/);
    await page.getByRole("button", { name: "Reset" }).click();
    await page.getByRole("button", { name: /Form Data Upload/ }).click();
    await expect(input).toHaveValue(/-F "file=@document\.pdf"/);
    await page.getByRole("button", { name: "Reset" }).click();
    await page.getByRole("button", { name: /Query Parameters/ }).click();
    await expect(input).toHaveValue(/search\?q=test&page=1&limit=10/);

    await expect(page.getByTestId("line-count")).toHaveText("1 line");
    await page.getByRole("button", { name: "Copy cURL command" }).click();
    await expect(page.getByText("cURL command copied to clipboard")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("search?q=test");
  });
});

test.describe("Motion (T32)", () => {
  test("with prefers-reduced-motion nothing animates and below-the-fold sections are visible straight away", async ({
    mockPage: page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const lastSection = page
      .getByRole("heading", { name: /Ready to Transform/i })
      .locator("xpath=ancestor::div[@data-reveal][1]");
    await expect(lastSection).toHaveCSS("opacity", "1");
    await expect(lastSection).toHaveAttribute("data-reveal", "done");
    const durations = await page.evaluate(() => [
      getComputedStyle(document.querySelector(".animate-page-enter")!).animationDuration,
      getComputedStyle(document.querySelector(".animate-hero-left")!).animationDuration,
    ]);
    for (const d of durations) expect(parseFloat(d)).toBeLessThan(0.001);
  });

  test("without it, below-the-fold sections fade in when scrolled to", async ({
    mockPage: page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    const lastSection = page
      .getByRole("heading", { name: /Ready to Transform/i })
      .locator("xpath=ancestor::div[@data-reveal][1]");
    await expect(lastSection).toHaveAttribute("data-reveal", "pending");
    await lastSection.scrollIntoViewIfNeeded();
    await expect(lastSection).toHaveAttribute("data-reveal", "done");
    await expect(lastSection).toHaveCSS("opacity", "1");
  });
});

test.describe("Scroll on navigation (T40)", () => {
  test("navigating to a page starts it at the top, not at the old scroll offset", async ({
    mockPage: page,
  }) => {
    // A tall page that is scrolled down, navigating to another page tall enough to keep a scroll offset.
    await page.goto("/playground");
    for (let i = 0; i < 8; i++)
      await page.getByRole("button", { name: /Add another cURL/i }).click();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(1000);

    await page.getByRole("banner").getByRole("link", { name: "Feedback" }).click();
    await expect(page).toHaveURL(/\/feedback$/);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(900); // the offset would survive
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });
});

test.describe("Footer and Developer menu", () => {
  test("the footer is only the copyright line; the nav's Developer menu has GitHub and the portfolio on every page", async ({
    mockPage: page,
  }) => {
    for (const path of ["/", "/playground", "/docs", "/feedback", "/no-such-page"]) {
      await page.goto(path);
      const footer = page.getByRole("contentinfo");
      await expect(footer).toHaveText(/^© \d{4} Curl Craft Assured$/);
      await expect(footer.getByRole("link")).toHaveCount(0);

      const banner = page.getByRole("banner");
      await banner.getByRole("button", { name: "Developer" }).click();
      await expect(banner.getByRole("link", { name: /GitHub/ })).toHaveAttribute(
        "href",
        /github\.com\/Nataraaj-Shanmugam/
      );
      await expect(banner.getByRole("link", { name: /Portfolio/ })).toHaveAttribute(
        "href",
        "https://nataraaj-shanmugam.github.io/"
      );
      await page.keyboard.press("Escape");
      await expect(banner.getByRole("link", { name: /Portfolio/ })).toHaveCount(0);
    }
  });
});

test.describe("Titles, toolbar and small details (T68)", () => {
  test("each route sets its own document title, /batch-editor and unknown paths included", async ({
    mockPage: page,
  }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/^Curl Craft Assured/);
    await page.getByRole("banner").getByRole("link", { name: "Playground" }).click();
    await expect(page).toHaveTitle(/^Playground/);
    await page.getByRole("banner").getByRole("link", { name: "Docs" }).click();
    await expect(page).toHaveTitle(/^Documentation/);
    await page.getByRole("banner").getByRole("link", { name: "Feedback" }).click();
    await expect(page).toHaveTitle(/^Feedback/);

    await page.goto("/playground");
    await page.getByRole("textbox", { name: "cURL command" }).fill(SAMPLE_CURL);
    await page.getByRole("button", { name: /Add another cURL/i }).click();
    await page.getByRole("textbox", { name: "cURL command 2" }).fill(SAMPLE_CURL_GET);
    await page.getByRole("button", { name: /Parse All/i }).click();
    await page.waitForURL(/\/batch-editor/);
    await expect(page).toHaveTitle(/^Batch Editor/);

    await page.goto("/editor");
    await expect(page).toHaveTitle(/^Editor/);
    await page.goto("/nope");
    await expect(page).toHaveTitle(/^Page not found/);
  });

  test("ticking a selection checkbox does not move the Generate Code button", async ({
    mockPage: page,
  }) => {
    await parseToEditor(page);
    const generate = page.getByRole("button", { name: /Generate Code/i });
    // Measure both positions from the top of the page, so only a layout change can move the button.
    await page.evaluate(() => window.scrollTo(0, 0));
    const before = await generate.boundingBox();
    await page.locator('button[role="checkbox"]:not([disabled])').first().click();
    // Clear/Delete appear only once something is selected (D-12), so the toolbar may grow sideways.
    await expect(page.getByRole("button", { name: "Delete (1)" })).toBeEnabled();
    await page.evaluate(() => window.scrollTo(0, 0)); // the click scrolled the checkbox into view
    const after = await generate.boundingBox();
    // A toolbar row appearing would move it by its height (about 40 px); allow for sub-pixel rounding.
    expect(Math.abs(after!.y - before!.y)).toBeLessThan(2);
  });

  test("Home opens the docs page; the original cURL can be copied; sections show counts", async ({
    mockPage: page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await page.getByRole("link", { name: /Documentation/ }).click();
    await expect(page).toHaveURL(/\/docs$/);
    await expect(page.getByRole("heading", { level: 1, name: "Documentation" })).toBeVisible();
    await expect(page.getByRole("table")).toContainText("Python · pytest + requests");

    await parseToEditor(page);
    await expect(
      page.getByRole("button", { name: /^Request Details/ }).getByText("POST")
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Request Body/ }).getByLabel(/entries/)
    ).toBeVisible();
    await page.getByRole("button", { name: /^Copy (redacted )?original cURL command/ }).click();
    await expect(page.getByText(/copied to clipboard/)).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("https://api.example.com/users");
    expect(copied).not.toContain("eyJhbGciOiJIUzI1NiJ9.token");
  });
});
