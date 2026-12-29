import { test, expect } from "./fixtures";
import type { Page, Locator } from "@playwright/test";

/**
 * Batch editor, driven through the real UI: every test starts on the Playground, fills in cURL
 * commands and presses Parse All. Nothing is injected into route state, and nothing is mocked:
 * the commands are parsed and the code is generated on the page (in a web worker for Generate All).
 */

const CURL_USERS = 'curl -X GET "https://api.example.com/users" -H "Accept: application/json"';
const CURL_ORDERS =
  'curl -X POST "https://api.example.com/orders" -H "Content-Type: application/json"';
const CURL_ITEMS = 'curl -X DELETE "https://api.example.com/items/7"';
const CURL_SELF_SIGNED = 'curl -k -X GET "https://self-signed.example.com/status"';
const CURL_BAD = "curl invalid-garbage";
const NO_URL = "No URL found in cURL command";

/** Fill one textarea per command (adding boxes as needed) and press the parse button. */
async function enterCurls(page: Page, curls: string[]) {
  await page.goto("/playground");
  for (let i = 1; i < curls.length; i++) {
    await page.getByText("Add another cURL").click();
  }
  const boxes = page.locator("textarea");
  await expect(boxes).toHaveCount(curls.length);
  for (let i = 0; i < curls.length; i++) {
    if (curls[i]) await boxes.nth(i).fill(curls[i]!);
  }
}

async function parseAll(page: Page, curls: string[]) {
  await enterCurls(page, curls);
  const filled = curls.filter(Boolean).length;
  await page.getByRole("button", { name: new RegExp(`Parse All \\(${filled}\\)`) }).click();
}

const sidebar = (page: Page) => page.getByRole("list", { name: "Requests" });
const sidebarRow = (page: Page, name: string) =>
  sidebar(page).getByRole("button", { name, exact: true });

/** The row's menu only appears on hover, like a user would find it. */
async function removeRequest(page: Page, name: string) {
  await sidebarRow(page, name).hover();
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
}

/** Generate All with "Everything in one file": the batch dialog. */
async function openGenerateAll(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: /Generate All/i }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /^Everything in one file/ }).click();
  await expect(dialog.getByRole("button", { name: "Generate All" })).toBeVisible();
  return dialog;
}

/** Edit the endpoint of the request currently shown in the editor. */
async function editEndpoint(page: Page, value: string, { commit = true } = {}) {
  await page.getByRole("button", { name: "Edit Endpoint" }).click();
  await page.getByLabel("Value of Endpoint").fill(value);
  if (commit) await page.getByRole("button", { name: "Save Endpoint" }).click();
}

// The Original cURL header is collapsed by default (D-12): expand it before looking for the text.
const shownCurl = async (page: Page, text: string): Promise<Locator> => {
  const toggle = page.getByRole("button", { name: /Original cURL Command/ }).first();
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  return page.getByText(text, { exact: false }).first();
};

test.describe("Batch Editor Page", () => {
  test.setTimeout(45_000);

  // ── Empty state ───────────────────────────────────────────────────────────

  test("shows empty state when navigating directly", async ({ mockPage: page }) => {
    await page.goto("/batch-editor");

    await expect(page.getByRole("heading", { name: /No Requests/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Go to Playground/i })).toBeVisible();
  });

  test("empty state navigates back to playground", async ({ mockPage: page }) => {
    await page.goto("/batch-editor");

    await page.getByRole("button", { name: /Go to Playground/i }).click();
    await expect(page).toHaveURL(/\/playground/);
  });

  // ── Parse All → batch editor ──────────────────────────────────────────────

  test("Parse All opens the batch editor with every parsed request", async ({ mockPage: page }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS, CURL_ITEMS]);

    await expect(page).toHaveURL(/\/batch-editor/);
    await expect(page.getByRole("heading", { name: /No Requests/i })).toHaveCount(0);
    await expect(page.getByRole("toolbar", { name: "Suite" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Generate All/i })).toBeVisible();

    await expect(sidebarRow(page, "GET /users")).toBeVisible();
    await expect(sidebarRow(page, "POST /orders")).toBeVisible();
    await expect(sidebarRow(page, "DELETE /items/7")).toBeVisible();
    await expect(sidebar(page).getByRole("listitem")).toHaveCount(3);
    // The count under the suite's name.
    await expect(page.getByText("3 requests", { exact: true })).toBeVisible();
    // No errors when everything parsed.
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("a command that fails to parse is reported and the others are kept", async ({
    mockPage: page,
  }) => {
    await parseAll(page, [CURL_USERS, CURL_BAD, CURL_ORDERS]);

    await expect(page).toHaveURL(/\/batch-editor/);
    await expect(sidebar(page).getByRole("listitem")).toHaveCount(2);
    await expect(sidebarRow(page, "GET /users")).toBeVisible();
    await expect(sidebarRow(page, "POST /orders")).toBeVisible();

    const alert = page.getByRole("alert");
    await expect(alert).toContainText("1 command could not be parsed");
    await expect(alert).toContainText(`Command 2: ${NO_URL}`);
    await expect(alert).toContainText(CURL_BAD);

    await page.getByRole("button", { name: "Dismiss parse errors" }).click();
    await expect(alert).toHaveCount(0);
    await expect(sidebar(page).getByRole("listitem")).toHaveCount(2);
  });

  test("when no command parses, the playground stays and flags each one", async ({
    mockPage: page,
  }) => {
    await parseAll(page, [`${CURL_BAD} one`, `${CURL_BAD} two`]);

    await expect(page).toHaveURL(/\/playground/);
    await expect(
      page.getByText("None of the 2 cURL commands could be parsed.", { exact: true })
    ).toBeVisible();
    await expect(page.getByText(`cURL command 1: ${NO_URL}`)).toBeVisible();
    await expect(page.getByText(`cURL command 2: ${NO_URL}`)).toBeVisible();
  });

  test("one filled command plus a blank one opens the single editor", async ({
    mockPage: page,
  }) => {
    await enterCurls(page, [CURL_USERS, ""]);

    // Only one command is filled in: this is a plain parse, not a batch.
    await expect(page.getByRole("button", { name: /Parse All/i })).toHaveCount(0);
    await page.getByRole("button", { name: /Parse cURL/i }).click();

    await expect(page).toHaveURL(/\/editor/);
    await expect(page).not.toHaveURL(/batch-editor/);
  });

  test("blank commands between filled ones are ignored", async ({ mockPage: page }) => {
    await parseAll(page, [CURL_USERS, "", CURL_ORDERS]);

    await expect(page).toHaveURL(/\/batch-editor/);
    await expect(sidebar(page).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("importing several requests parses them into the batch editor", async ({
    mockPage: page,
  }) => {
    await page.goto("/playground");
    await page.getByRole("button", { name: /Import/i }).click();

    const collection = {
      info: { _postman_id: "e2e", name: "E2E" },
      item: [
        { name: "List users", request: { method: "GET", url: "https://api.example.com/users" } },
        {
          name: "Create order",
          request: { method: "POST", url: "https://api.example.com/orders" },
        },
      ],
    };
    await page.getByRole("dialog").getByRole("textbox").fill(JSON.stringify(collection));
    await page.getByRole("button", { name: /Import Selected \(2\)/ }).click();

    await expect(page).toHaveURL(/\/batch-editor/);
    await expect(sidebarRow(page, "GET List users")).toBeVisible();
    await expect(sidebarRow(page, "POST Create order")).toBeVisible();
  });

  // ── Working in the editor ─────────────────────────────────────────────────

  test("the first request is selected and clicking another loads it in the editor", async ({
    mockPage: page,
  }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS]);

    await expect(sidebarRow(page, "GET /users")).toHaveAttribute("aria-current", "true");
    await expect(
      await shownCurl(page, 'curl -X GET "https://api.example.com/users"')
    ).toBeVisible();

    await sidebarRow(page, "POST /orders").click();

    await expect(sidebarRow(page, "POST /orders")).toHaveAttribute("aria-current", "true");
    await expect(
      await shownCurl(page, 'curl -X POST "https://api.example.com/orders"')
    ).toBeVisible();
    await expect(page.getByText('curl -X GET "https://api.example.com/users"')).toBeHidden();
  });

  test("edits are kept when switching to another request and back", async ({ mockPage: page }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS]);

    await editEndpoint(page, "/users/v2");
    await expect(sidebarRow(page, "GET /users/v2")).toBeVisible();

    await sidebarRow(page, "POST /orders").click();
    await sidebarRow(page, "GET /users/v2").click();

    await expect(
      page.getByTestId("batch-editor-panel").getByText("/users/v2", { exact: true })
    ).toBeVisible();
    // The other request was not touched.
    await expect(sidebarRow(page, "POST /orders")).toBeVisible();
  });

  test("a half-typed edit survives switching away and back", async ({ mockPage: page }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS]);

    await editEndpoint(page, "/typing-in-progress", { commit: false });
    await sidebarRow(page, "POST /orders").click();
    await sidebarRow(page, "GET /users").click();

    await expect(page.getByLabel("Value of Endpoint")).toHaveValue("/typing-in-progress");
  });

  test("removing a request never makes a later edit overwrite a different one", async ({
    mockPage: page,
  }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS, CURL_ITEMS]);

    await sidebarRow(page, "POST /orders").click();
    await removeRequest(page, "GET /users");

    await expect(sidebar(page).getByRole("listitem")).toHaveCount(2);
    await expect(sidebarRow(page, "POST /orders")).toHaveAttribute("aria-current", "true");

    await editEndpoint(page, "/orders/saved");
    await expect(page.getByRole("button", { name: /^Save$/ })).toHaveCount(0);

    await expect(sidebarRow(page, "POST /orders/saved")).toBeVisible();
    await expect(sidebarRow(page, "DELETE /items/7")).toBeVisible();
    await expect(sidebar(page).getByRole("listitem")).toHaveCount(2);
  });

  test("removing the selected request selects its neighbour; with one left the plain editor shows, and undo brings the list back", async ({
    mockPage: page,
  }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS]);

    await removeRequest(page, "GET /users");
    await expect(sidebar(page)).toHaveCount(0);
    await expect(
      await shownCurl(page, 'curl -X POST "https://api.example.com/orders"')
    ).toBeVisible();

    await page.getByRole("button", { name: "Undo", exact: true }).first().click();
    await expect(sidebar(page).getByRole("listitem")).toHaveCount(2);
    await expect(sidebarRow(page, "GET /users")).toBeVisible();
  });

  test("Back to Playground navigates away", async ({ mockPage: page }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS]);

    await page.getByRole("button", { name: /Back to Playground/i }).click();
    await expect(page).toHaveURL(/\/playground/);
  });

  // ── Generate All ──────────────────────────────────────────────────────────

  test("Generate All gives duplicate requests unique method names", async ({ mockPage: page }) => {
    await parseAll(page, [CURL_USERS, CURL_USERS, CURL_ORDERS]);

    const dialog = await openGenerateAll(page);
    await expect(dialog.getByRole("textbox").nth(1)).toHaveValue("testGet_users");
    await expect(dialog.getByRole("textbox").nth(2)).toHaveValue("testGet_users_2");
    await dialog.getByRole("button", { name: "Generate All" }).click();

    const code = dialog.locator("pre");
    await expect(code).toContainText("public class BatchApiTest");
    await expect(code).toContainText("public void testGet_users()");
    await expect(code).toContainText("public void testGet_users_2()");
    await expect(code).toContainText("public void testPost_orders()");
  });

  test("Generate All relaxes HTTPS validation only for the request that used -k", async ({
    mockPage: page,
  }) => {
    await parseAll(page, [CURL_USERS, CURL_SELF_SIGNED]);

    const dialog = await openGenerateAll(page);
    await dialog.getByRole("button", { name: "Generate All" }).click();

    const code = dialog.locator("pre");
    await expect(code).toContainText("public void testGet_status()");
    const text = (await code.textContent()) ?? "";
    const [usersMethod, statusMethod] = [
      text.slice(
        text.indexOf("public void testGet_users()"),
        text.indexOf("public void testGet_status()")
      ),
      text.slice(text.indexOf("public void testGet_status()")),
    ];
    expect(usersMethod).not.toContain("relaxedHTTPSValidation");
    expect(statusMethod).toContain("given().relaxedHTTPSValidation()");
    expect(text).not.toContain("useRelaxedHTTPSValidation");
  });
  // ── Unsaved edits, undo, retry ────────────────────────────────────────────

  test("leaving with an edit asks first; Keep editing stays, Discard leaves", async ({
    mockPage: page,
  }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS]);
    await editEndpoint(page, "/users/v2");

    await page.getByRole("button", { name: /Back to Playground/i }).click();
    const dialog = page.getByRole("dialog", { name: "Discard unsaved edits?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Keep editing" }).click();
    await expect(page).toHaveURL(/\/batch-editor/);
    await expect(sidebarRow(page, "GET /users/v2")).toBeVisible();

    await page.getByRole("button", { name: /Back to Playground/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Discard and leave" }).click();
    await expect(page).toHaveURL(/\/playground/);
  });

  test("removing a request can be undone from the toast", async ({ mockPage: page }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS, CURL_ITEMS]);

    await removeRequest(page, "POST /orders");
    await expect(sidebar(page).getByRole("listitem")).toHaveCount(2);
    await page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" }).click();

    await expect(sidebar(page).getByRole("listitem")).toHaveCount(3);
    await expect(sidebar(page).getByRole("listitem").nth(1)).toContainText("POST");
    await expect(sidebarRow(page, "POST /orders")).toHaveAttribute("aria-current", "true");
  });

  test("a command that failed to parse can be fixed and retried in place", async ({
    mockPage: page,
  }) => {
    await parseAll(page, [CURL_USERS, CURL_BAD]);
    // One request is a suite of one: the plain editor, without a list.
    await expect(page.getByRole("button", { name: "Edit Endpoint" })).toBeVisible();
    await expect(sidebar(page)).toHaveCount(0);

    // the failed command is a masked snippet until the user chooses to edit it
    await expect(page.getByRole("textbox", { name: "cURL for command 2" })).toHaveCount(0);
    await page.getByRole("button", { name: "Edit and retry command 2" }).click();
    await page.getByRole("textbox", { name: "cURL for command 2" }).fill(CURL_ORDERS);
    await page.getByRole("button", { name: "Retry command 2" }).click();

    await expect(sidebarRow(page, "POST /orders")).toBeVisible();
    await expect(sidebar(page).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  // ── Small screens ─────────────────────────────────────────────────────────

  test.describe("at 390px", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("the request list collapses to a selector and the editor keeps the full width", async ({
      mockPage: page,
    }) => {
      await parseAll(page, [CURL_USERS, CURL_ORDERS, CURL_ITEMS]);

      await expect(sidebar(page)).toBeHidden();
      const select = page.getByRole("combobox", { name: "Request" });
      await expect(select).toBeVisible();

      // Nothing overflows sideways and the editor is not squeezed into a sliver.
      const { overflow, editorWidth } = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        editorWidth: (
          document.querySelector('[data-testid="batch-editor-panel"]') as HTMLElement
        ).getBoundingClientRect().width,
      }));
      expect(overflow).toBeLessThanOrEqual(0);
      expect(editorWidth).toBeGreaterThan(330);

      await select.selectOption({ label: "POST /orders" });
      await expect(
        await shownCurl(page, 'curl -X POST "https://api.example.com/orders"')
      ).toBeVisible();

      await page.getByRole("button", { name: "Remove selected request" }).click();
      await expect(select.locator("option")).toHaveCount(2);
    });
  });

  // ── Generate All validation, failures, status, redaction ─────────────────

  test("Generate All refuses invalid or duplicate names and a status outside 100-599", async ({
    mockPage: page,
  }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS]);
    const dialog = await openGenerateAll(page);
    const generate = dialog.getByRole("button", { name: "Generate All" });

    await dialog.getByLabel("Test Class Name").fill("My Test Class");
    await expect(generate).toBeDisabled();
    await dialog.getByLabel("Test Class Name").fill("MyTests");
    await dialog.getByRole("textbox", { name: "Method name for GET /users" }).fill("same name");
    await expect(generate).toBeDisabled();
    await dialog.getByRole("textbox", { name: "Method name for GET /users" }).fill("dup");
    await dialog.getByRole("textbox", { name: "Method name for POST /orders" }).fill("dup");
    await expect(dialog).toContainText("Already used by another request");
    await expect(generate).toBeDisabled();
    await dialog.getByRole("textbox", { name: "Method name for POST /orders" }).fill("create");
    await dialog.getByRole("spinbutton", { name: "Expected status for GET /users" }).fill("999");
    await expect(generate).toBeDisabled();
    await dialog.getByRole("spinbutton", { name: "Expected status for GET /users" }).fill("200");
    await expect(generate).toBeEnabled();
  });

  test("Generate All expects 201 for POST by default and 200 for GET", async ({
    mockPage: page,
  }) => {
    await parseAll(page, [CURL_USERS, CURL_ORDERS]);
    const dialog = await openGenerateAll(page);
    await expect(
      dialog.getByRole("spinbutton", { name: "Expected status for POST /orders" })
    ).toHaveValue("201");

    await dialog.getByRole("button", { name: "Generate All" }).click();

    const code = dialog.locator("pre");
    await expect(code).toContainText("public void testPost_orders()");
    const text = (await code.textContent()) ?? "";
    const users = text.slice(
      text.indexOf("public void testGet_users()"),
      text.indexOf("public void testPost_orders()")
    );
    const orders = text.slice(text.indexOf("public void testPost_orders()"));
    expect(users).toContain("Assert.assertEquals(statusCode, 200");
    expect(orders).toContain("Assert.assertEquals(statusCode, 201");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });

  test('the batch result masks secrets on screen and copies redacted unless "Copy with secrets" (D-3)', async ({
    mockPage: page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await parseAll(page, [
      `${CURL_USERS} -H "Authorization: Bearer abc123tokenvalue"`,
      CURL_ORDERS,
    ]);
    const dialog = await openGenerateAll(page);
    // Keep the token in the code, so there is a secret to mask.
    await dialog
      .getByRole("checkbox", { name: "Read secrets from environment variables" })
      .uncheck();
    await dialog.getByRole("button", { name: "Generate All" }).click();
    const code = dialog.getByRole("tabpanel");
    await expect(code).toContainText("Bearer ••••••••");
    await expect(code).not.toContainText("abc123tokenvalue");

    await dialog.getByRole("button", { name: "Copy redacted" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).not.toContain(
      "abc123tokenvalue"
    );

    await dialog.getByRole("button", { name: "Copy with secrets" }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toContain("abc123tokenvalue");

    await dialog.getByRole("button", { name: "Reveal value of generated code" }).click();
    await expect(code).toContainText("abc123tokenvalue");
  });

  // ── Secrets in history.state ─────────────────────────────────────────────

  test("history.state keeps only a redacted batch; after a reload the tests still read its secrets from variables", async ({
    mockPage: page,
  }) => {
    const TOKEN = "sk_live_BATCH_PLAYWRIGHT_77aa88bb";
    const KEY = "batch-api-key-SECRET-5566";
    await parseAll(page, [
      `${CURL_USERS} -H "Authorization: Bearer ${TOKEN}"`,
      `${CURL_ORDERS} -H "X-Api-Key: ${KEY}"`,
    ]);
    await expect(page).toHaveURL(/\/batch-editor/);
    await expect
      .poll(() => page.evaluate(() => JSON.stringify(window.history.state)))
      .toContain("[REDACTED]");
    const history = await page.evaluate(() => JSON.stringify(window.history.state));
    expect(history).not.toContain(TOKEN);
    expect(history).not.toContain(KEY);
    // This visit still has the live values.
    await expect(page.getByRole("button", { name: "Generate All" })).toBeEnabled();

    await page.reload();
    await expect(page.getByRole("toolbar", { name: "Suite" })).toBeVisible();
    await expect(page.getByText(/Secret values were left out when this was saved/)).toBeVisible();
    await expect(page.getByText("Read from API_TOKEN").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Generate All" })).toBeEnabled();
    await expect(page.locator("body")).not.toContainText(TOKEN);
  });
});
