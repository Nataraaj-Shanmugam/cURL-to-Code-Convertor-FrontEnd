import { test, expect } from "./fixtures";

test.describe("Home Page", () => {
  test("renders hero section with title and CTA", async ({ mockPage: page }) => {
    await page.goto("/");

    // Hero title
    await expect(page.getByRole("heading", { name: /Curl Craft/i })).toBeVisible();
    await expect(page.getByText(/Turn cURL commands into ready-to-run API tests/i)).toBeVisible();

    // Get Started CTA
    const getStartedBtn = page.getByRole("button", { name: /Get Started/i });
    await expect(getStartedBtn).toBeVisible();
  });

  test("renders all feature cards", async ({ mockPage: page }) => {
    await page.goto("/");

    const featureTitles = [
      "Smart parsing",
      "Visual editor",
      "Ready-to-run tests",
      "JSON body editor",
      "Secrets kept out",
      "Build files included",
    ];

    for (const title of featureTitles) {
      await expect(page.getByText(title, { exact: true })).toBeVisible();
    }
  });

  test("renders How It Works section", async ({ mockPage: page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { name: /How It Works/i })).toBeVisible();
    await expect(page.getByText("Paste your cURL command")).toBeVisible();
    await expect(page.getByText("Review & Edit")).toBeVisible();
    await expect(page.getByText("Configure Generation")).toBeVisible();
    await expect(page.getByText("Export Code")).toBeVisible();
  });

  for (const width of [320, 640, 768, 1280]) {
    test(`How It Works pictures fit their windows at ${width}px`, async ({ mockPage: page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const list = page.getByRole("list", { name: "How It Works" });
      await list.scrollIntoViewIfNeeded();
      await page.evaluate(() => document.fonts.ready);
      // The step pictures themselves (role="img" on each window), not icons inside them.
      const pictures = list.locator('[role="img"]');
      await expect(pictures).toHaveCount(4);
      // Nothing in a picture runs past its window, sideways or at the bottom.
      const overflow = await pictures.evaluateAll((els) =>
        els
          .filter((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)
          .map((el) => el.getAttribute("aria-label"))
      );
      expect(overflow).toEqual([]);
    });
  }

  for (const width of [320, 360, 390]) {
    test(`How It Works ring controls keep their full size at ${width}px`, async ({ mockPage: page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const list = page.getByRole("list", { name: "How It Works" });
      await list.scrollIntoViewIfNeeded();
      // Pause first, so the cards hold still while they are measured.
      await page.getByRole("button", { name: "Stop turning the steps" }).click();
      // Let any turn already under way finish (0.7s).
      await page.waitForTimeout(800);
      // Inside the panel's padded content box, not just the viewport.
      const panel = page.getByTestId("how-it-works-panel");
      const content = await panel.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return { left: r.left + parseFloat(cs.paddingLeft), right: r.right - parseFloat(cs.paddingRight) };
      });
      for (const name of ["Previous step", "Next step", "Turn the steps automatically"]) {
        const box = (await page.getByRole("button", { name }).boundingBox())!;
        expect(Math.round(box.width), name).toBe(40);
        expect(Math.round(box.height), name).toBe(40);
        expect(box.x, name).toBeGreaterThanOrEqual(content.left - 0.5);
        expect(box.x + box.width, name).toBeLessThanOrEqual(content.right + 0.5);
      }
      // The front card fits inside the ring's stage, which clips the side cards.
      const stage = list.locator("xpath=..");
      const stageBox = (await stage.boundingBox())!;
      const card = (await list.locator('li[aria-current="step"] > div').boundingBox())!;
      expect(card.x).toBeGreaterThanOrEqual(stageBox.x - 0.5);
      expect(card.x + card.width).toBeLessThanOrEqual(stageBox.x + stageBox.width + 0.5);
    });
  }

  test("How It Works ring turns by hand, and not by itself with reduced motion", async ({
    mockPage: page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const list = page.getByRole("list", { name: "How It Works" });
    await list.scrollIntoViewIfNeeded();
    const front = list.locator('li[aria-current="step"] h3');
    await expect(front).toHaveText("Paste your cURL command");
    await expect(page.getByRole("button", { name: /turning the steps|Turn the steps/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Next step" }).click();
    await expect(front).toHaveText("Review & Edit");
    await page.getByRole("button", { name: /^Show step 4:/ }).click();
    await expect(front).toHaveText("Export Code");
    await page.keyboard.press("ArrowRight");
    await expect(front).toHaveText("Paste your cURL command");
    // Mouse away and focus out, so neither would hold it still: nothing turns by itself anyway.
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(4500);
    await expect(front).toHaveText("Paste your cURL command");
  });

  test("How It Works ring keeps turning after a click on its controls", async ({ mockPage: page }) => {
    await page.goto("/");
    const list = page.getByRole("list", { name: "How It Works" });
    await list.scrollIntoViewIfNeeded();
    const front = list.locator('li[aria-current="step"] h3');
    await page.getByRole("button", { name: "Next step" }).click();
    const after = await front.textContent();
    // The click focused the button; the mouse moves away and the ring turns on by itself.
    await page.mouse.move(0, 0);
    await expect(front).not.toHaveText(after ?? "", { timeout: 8000 });
  });

  test("renders capabilities checklist", async ({ mockPage: page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { name: /What You Can Do/i })).toBeVisible();
    await expect(page.getByText(/All HTTP methods/i)).toBeVisible();
    await expect(page.getByText("Automatic POJO creation with Lombok")).toBeVisible();
  });

  test('"Get Started" navigates to /playground', async ({ mockPage: page }) => {
    await page.goto("/");

    await page.getByRole("button", { name: /Get Started/i }).click();
    await expect(page).toHaveURL(/\/playground/);
  });

  test('"Open Playground" CTA navigates to /playground', async ({ mockPage: page }) => {
    await page.goto("/");

    await page.getByRole("button", { name: /Open Playground/i }).click();
    await expect(page).toHaveURL(/\/playground/);
  });

  test("sets document title", async ({ mockPage: page }) => {
    await page.goto("/");

    await expect(page).toHaveTitle(/Curl Craft Assured/i);
  });

  test("makes no request to a back end on load", async ({ mockPage: page }) => {
    // The mockPage fixture fails the test if anything is sent to an /api/ path.
    await page.goto("/");
    await page.waitForLoadState("networkidle");
  });
});
