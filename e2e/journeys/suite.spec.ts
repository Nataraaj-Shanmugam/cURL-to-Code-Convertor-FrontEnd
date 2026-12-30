import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../fixtures";
import { downloadFrom, filesInZip, openBatch, openEditor, reload, textOf } from "./helpers";

/**
 * Journeys of a suite (docs/testing/e2e-journeys.md): the workspace, where values come from, data cases, checks,
 * flows, environments, the API's spec, comparing versions, saved files and generated projects.
 */

const LOGIN = `curl -X POST "https://bank.example.com/v1/login" -H "Content-Type: application/json" -d '{"user":"asha","password":"fake-password-1"}'`;
const CREATE = `curl -X POST "https://bank.example.com/v1/accounts" -H "Content-Type: application/json" -H "Authorization: Bearer fake-suite-token-9" -d '{"country":"IN","currency":"INR","amount":10.50}'`;
const READ = `curl "https://bank.example.com/v1/accounts/88123" -H "Authorization: Bearer fake-suite-token-9"`;

const suiteBar = (page: Page) => page.getByRole("toolbar", { name: "Suite" });
const requests = (page: Page) => page.getByRole("list", { name: "Requests" });

/** Opens one of the suite's panels; on a narrow bar they are behind the Suite menu. */
async function openPanel(page: Page, name: string): Promise<Locator> {
  const direct = suiteBar(page).getByRole("button", { name: new RegExp(`^${name}`) });
  if (await direct.isVisible()) await direct.click();
  else {
    await suiteBar(page)
      .getByRole("button", { name: /^Suite/ })
      .click();
    await page.getByRole("menuitem", { name: new RegExp(`^${name}`) }).click();
  }
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openCases(page: Page) {
  await page.getByRole("tab", { name: /^Data cases/ }).click();
  await expect(page.getByRole("heading", { name: "Data cases" })).toBeVisible();
}
async function openChecks(page: Page) {
  await page.getByRole("tab", { name: /^Checks/ }).click();
  await expect(page.getByRole("heading", { name: "Response checks" })).toBeVisible();
}

/** Generates the suite as a project and returns its files. */
async function project(page: Page, target: string, set?: (dialog: Locator) => Promise<void>) {
  await page
    .getByRole("button", { name: /^Generate (All|Code)$/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /^Shared setup/ }).click();
  await dialog.getByLabel("Language & framework").selectOption(target);
  await set?.(dialog);
  await dialog.getByRole("button", { name: "Generate Code", exact: true }).click();
  await expect(dialog.getByText("Generated project")).toBeVisible();
  const download = await downloadFrom(page, dialog.getByRole("button", { name: /Download All/ }));
  return { dialog, files: await filesInZip(download) };
}
/** The code of a project, without the suite file that comes with it. */
const codeOf = (files: Map<string, string>) =>
  [...files]
    .filter(([name]) => !name.endsWith(".curlcraft.json"))
    .map(([, text]) => text)
    .join("\n");
const fileOf = (files: Map<string, string>, end: string) =>
  [...files].find(([name]) => name.endsWith(end))?.[1] ?? "";

test.describe("The workspace", () => {
  test("WSP-01 requests are renamed, copied, moved and set aside, and one undo takes back one step", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [CREATE, READ]);
    const rows = requests(page).getByRole("listitem");
    const act = async (name: string, item: string) => {
      const row = rows.filter({
        has: page.getByRole("button", { name: `Actions for ${name}`, exact: true }),
      });
      await row.hover();
      await page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
      await page.getByRole("menuitem", { name: item }).click();
    };
    await act("POST /v1/accounts", "Rename");
    const box = page.getByRole("textbox", { name: "New name for POST /v1/accounts" });
    await expect(box).toBeFocused();
    await box.fill("Create account");
    await box.press("Enter");
    await expect(rows.first()).toContainText("Create account");
    await act("Create account", "Duplicate");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText("Create account (2)");
    await act("Create account (2)", "Move down");
    await expect(rows.nth(2)).toContainText("Create account (2)");
    await act("Create account (2)", "Leave out of the code");
    await expect(rows.nth(2)).toContainText(/left out of the code/i);
    const undo = page.getByRole("button", { name: "Undo in the suite" });
    await undo.click();
    await expect(rows.nth(2)).not.toContainText(/left out of the code/i);
    await undo.click();
    await undo.click();
    await expect(rows).toHaveCount(2);
  });

  test("WSP-02 a tag and a status are set on several ticked requests at once", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [LOGIN, CREATE, READ]);
    const rows = requests(page).getByRole("listitem");
    await rows.nth(1).hover();
    await rows.nth(1).getByRole("checkbox").click();
    await rows.nth(2).getByRole("checkbox").click();
    const ticked = page.getByRole("region", { name: "Ticked requests" });
    await expect(ticked).toContainText("2 requests ticked");
    await ticked.getByRole("button", { name: "Tag" }).click();
    await ticked.getByRole("textbox", { name: "Tags" }).fill("smoke");
    await ticked.getByRole("button", { name: "Set" }).click();
    const { files } = await project(page, "python-pytest");
    const code = fileOf(files, ".py").length ? [...files.values()].join("\n") : "";
    expect(code.match(/@pytest\.mark\.smoke/g)).toHaveLength(2);
  });

  test("WSP-03 requests pasted later join the suite", async ({ mockPage: page }) => {
    await openEditor(page, CREATE);
    const dialog = await openPanel(page, "Add request");
    await dialog.getByRole("textbox", { name: "cURL commands to add" }).fill(`${LOGIN}\n${READ}`);
    await dialog.getByRole("button", { name: /^Add/ }).last().click();
    await expect(requests(page).getByRole("listitem")).toHaveCount(3);
  });

  test("WSP-04 one command with --next becomes two requests", async ({ mockPage: page }) => {
    await page.goto("/playground");
    await page
      .getByRole("textbox", { name: "cURL command" })
      .fill(`curl https://bank.example.com/a --next https://bank.example.com/b`);
    await page.getByRole("button", { name: /^Parse/ }).click();
    await expect(requests(page).getByRole("listitem")).toHaveCount(2);
  });

  test("WSP-08 everything removed by mistake comes back with one step", async ({
    mockPage: page,
  }) => {
    await openEditor(page, CREATE);
    const dialog = await openPanel(page, "Add request");
    await dialog.getByRole("textbox", { name: "cURL commands to add" }).fill(READ);
    await dialog.getByRole("button", { name: /^Add/ }).last().click();
    const rows = requests(page).getByRole("listitem");
    await expect(rows).toHaveCount(2);
    for (const row of await rows.all()) {
      await row.hover();
      await row.getByRole("checkbox").click();
    }
    await page
      .getByRole("region", { name: "Ticked requests" })
      .getByRole("button", { name: "Delete" })
      .click();
    await expect(page.getByRole("heading", { name: "No Requests" })).toBeVisible();
    await page.getByRole("button", { name: "Bring them back" }).click();
    await expect(rows).toHaveCount(2);
  });

  test("WSP-05 the example suite opens finished and generates a project", async ({
    mockPage: page,
  }) => {
    await page.goto("/playground");
    await page.getByRole("button", { name: "Example suite" }).click();
    await expect(page).toHaveURL(/\/batch-editor$/);
    await expect(requests(page).getByRole("listitem")).toHaveCount(4);
    await expect(page.getByRole("textbox", { name: "Suite name" })).toHaveValue(
      "Example orders API"
    );
    const { files } = await project(page, "playwright-ts");
    const all = codeOf(files);
    expect(all).toContain('test.describe("Order from start to end"');
    expect(all).toContain("signInToken");
    expect(all).not.toContain("[REDACTED]");
  });

  test("WSP-07 two hundred requests: only the rows in view are drawn, and a choice shows at once", async ({
    mockPage: page,
  }) => {
    test.setTimeout(60_000);
    const curls = Array.from(
      { length: 200 },
      (_, i) =>
        `curl -X POST "https://bank.example.com/items/${i}" -H "Content-Type: application/json" -d '{"id":${i}}'`
    );
    await page.goto("/playground");
    await page.getByRole("textbox", { name: "cURL command" }).fill(curls.join("\n\n"));
    await page.getByRole("button", { name: /^Parse/ }).click();
    const rows = requests(page).getByRole("listitem");
    await expect(rows.first()).toHaveAttribute("aria-setsize", "200");
    expect(await rows.count()).toBeLessThan(60);
    const started = Date.now();
    await rows.nth(5).getByRole("button").first().click();
    await expect(rows.nth(5).getByRole("button").first()).toHaveAttribute("aria-current", "true");
    await expect(page.locator("main")).toContainText("/items/5");
    // Generous for a busy build machine; the performance check measures it properly.
    expect(Date.now() - started).toBeLessThan(3000);
    // The panes beside the list are still loading, and the list gets its height with them: scroll until it is there.
    await expect(async () => {
      await requests(page).evaluate((list) => (list.scrollTop = list.scrollHeight));
      await expect(requests(page).getByText("/items/199")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    const { files } = await project(page, "python-pytest");
    expect(codeOf(files)).toContain("/items/199");
  });
});

test.describe("Where values come from", () => {
  test("SRC-01 a value used in two requests becomes one setting in both", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [
      'curl "https://bank.example.com/a?region=south-1"',
      'curl "https://bank.example.com/b?region=south-1"',
    ]);
    await page.getByRole("button", { name: "Source of region" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: /^Setting/ }).click();
    await dialog.getByRole("button", { name: "Use in 2 places" }).click();
    const { files } = await project(page, "python-pytest");
    // Both requests send it, so it stands once, in what every request has in common.
    expect(fileOf(files, "support/api.py")).toContain('setting("REGION", "south-1")');
    expect(fileOf(files, "test_api.py")).not.toContain("south-1");
  });

  test("SRC-02 an ID in the address becomes a variable; an email is new on each run", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      `curl -X POST "https://bank.example.com/users/88123/invites" -H "Content-Type: application/json" -d '{"email":"asha@example.com"}'`
    );
    await page.getByRole("button", { name: "Part 88123" }).click();
    await page.getByRole("button", { name: "Make a variable" }).click();
    await expect(page.getByRole("button", { name: /^Variable userId, now 88123/ })).toBeVisible();
    await page.getByRole("button", { name: "Source of email" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Suggested")).toBeVisible();
    await dialog.getByRole("radio", { name: /^New each run/ }).click();
    await dialog.getByRole("button", { name: "Use", exact: true }).click();
    const { files } = await project(page, "java-restassured");
    const code = codeOf(files);
    expect(code).toContain("Unique.email(");
    expect(code).toContain('.pathParam("userId"');
    expect(code).not.toContain("asha@example.com");
  });

  test("SRC-03 a signature is made by the user's own code, and a plain value can be a secret", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      `curl "https://bank.example.com/a?partner=P-77" -H "X-Signature: old-signature"`
    );
    await page.getByRole("button", { name: "Source of X-Signature" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: /^Your own code/ }).click();
    await dialog.getByRole("button", { name: "Use", exact: true }).click();
    await page.getByRole("button", { name: "Source of partner" }).click();
    await dialog.getByRole("radio", { name: /^Secret/ }).click();
    await dialog.getByLabel("Environment variable").fill("PARTNER_CODE");
    await dialog.getByRole("button", { name: "Use", exact: true }).click();
    await expect(page.locator("body")).not.toContainText("P-77");
    const { files } = await project(page, "playwright-ts");
    expect(fileOf(files, "custom.ts")).toContain("sign");
    const code = codeOf(files);
    expect(code).toContain('env("PARTNER_CODE")');
    expect(code).not.toContain("P-77");
    expect(code).not.toContain("old-signature");
  });

  test("ENV-01 a second environment has its own host, in the project's files too", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [CREATE, READ]);
    const dialog = await openPanel(page, "Environments");
    await dialog
      .getByRole("button", { name: /environment/i })
      .first()
      .click();
    const host = dialog.getByLabel(/^BASE_URL in /).last();
    await host.fill("https://qa.bank.example.com");
    await host.press("Tab");
    await expect(dialog).toContainText("API_TOKEN");
    await expect(dialog).not.toContainText("fake-suite-token-9");
    await page.keyboard.press("Escape");
    const { files } = await project(page, "python-pytest");
    const examples = [...files].filter(
      ([name]) => name.startsWith(".env") && name.endsWith(".example")
    );
    expect(examples.map(([, text]) => text).join("\n")).toContain("https://qa.bank.example.com");
  });
});

test.describe("Data cases and checks", () => {
  test("CAS-01 values that work and values that don't become rows, and rows of the test", async ({
    mockPage: page,
  }) => {
    await openEditor(page, CREATE);
    await openCases(page);
    await page.getByRole("checkbox", { name: "Vary country" }).click();
    const values = page.getByRole("region", { name: "Values of country" });
    await values.getByRole("textbox", { name: "Value that should work for country" }).fill("US");
    await page.keyboard.press("Enter");
    await values
      .getByRole("textbox", { name: "Value that should be rejected for country" })
      .fill("XX");
    await page.keyboard.press("Enter");
    await page.getByRole("checkbox", { name: "amount is required" }).click();
    await page.getByRole("checkbox", { name: "No credentials" }).click();
    await expect(page.getByText(/^2 rows should work, 4 should be rejected\./)).toBeVisible();
    const { files } = await project(page, "java-restassured");
    const code = codeOf(files);
    expect(code).toContain("@DataProvider");
    expect(code).toContain('Case.named("country=US")');
    expect(code).toMatch(/not sent/);
    expect(code).toMatch(/no credentials/i);
    // Every digit of the amount is as it was pasted.
    expect(code).toContain("10.50");
  });

  test("CAS-02 the grid is edited with the keyboard, and a block from a spreadsheet makes rows", async ({
    mockPage: page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openEditor(page, CREATE);
    await openCases(page);
    await page.getByRole("checkbox", { name: "Vary country" }).click();
    await page.getByRole("checkbox", { name: "Vary currency" }).click();
    for (const [name, value] of [
      ["country", "US"],
      ["currency", "USD"],
    ]) {
      await page.getByRole("textbox", { name: `Value that should work for ${name}` }).fill(value!);
      await page.keyboard.press("Enter");
    }
    const grid = page.getByRole("grid", { name: "Rows that should work" });
    await grid.getByRole("gridcell", { name: "IN", exact: true }).first().click();
    await page.keyboard.press("Enter");
    await grid.getByRole("textbox", { name: "country" }).fill("SG");
    await page.keyboard.press("Enter");
    // The focus goes with the edited row.
    await expect(grid.getByRole("gridcell", { name: "SG", exact: true })).toBeFocused();
    const before = await grid.getByRole("row").count();
    await page.evaluate(() => navigator.clipboard.writeText("GB\tGBP\nAU\tAUD\nNZ\tNZD\nMY\tMYR"));
    await page.keyboard.press("ControlOrMeta+v");
    await expect(grid.getByRole("gridcell", { name: "MYR", exact: true })).toBeVisible();
    expect(await grid.getByRole("row").count()).toBeGreaterThan(before);
  });

  test("CAS-03 a rule keeps values together, and one row breaks it on purpose", async ({
    mockPage: page,
  }) => {
    await openEditor(page, CREATE);
    await openCases(page);
    for (const [name, value] of [
      ["country", "US"],
      ["currency", "USD"],
    ]) {
      await page.getByRole("checkbox", { name: `Vary ${name}` }).click();
      await page.getByRole("textbox", { name: `Value that should work for ${name}` }).fill(value!);
      await page.keyboard.press("Enter");
    }
    await page.getByRole("radio", { name: /^All/ }).click();
    const grid = page.getByRole("grid", { name: "Rows that should work" });
    await expect(grid.getByRole("row")).toHaveCount(5);
    await page.getByRole("button", { name: "Add a rule" }).click();
    await page.getByLabel("When: value").selectOption({ label: "US" });
    await page.getByLabel("Then: value").selectOption({ label: "USD" });
    await page.getByRole("button", { name: "Add rule", exact: true }).click();
    await expect(grid.getByRole("row")).toHaveCount(4);
    await page.getByRole("checkbox", { name: /Also send a row that breaks it/ }).click();
    await expect(
      page.getByRole("list", { name: "Rows that should be rejected" }).getByRole("listitem")
    ).toHaveCount(1);
  });

  test("CAS-04 rows are read from a CSV file", async ({ mockPage: page }) => {
    await openEditor(page, CREATE);
    await openCases(page);
    await page.getByRole("button", { name: "From a file" }).click();
    await page.getByLabel("Choose a data file").setInputFiles({
      name: "rows.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "name,country,amount,status\nIndian account,IN,20.10,201\nno country,,1,400\n"
      ),
    });
    await page.getByRole("button", { name: "Use these rows" }).click();
    await expect(page.getByText(/^2 rows should work, 1 should be rejected\./)).toBeVisible();
    await expect(
      page.getByRole("grid").getByRole("rowheader", { name: "Indian account" })
    ).toBeVisible();
  });

  test("CAS-05 a row by hand, access rows with another user, and a deleted row brought back", async ({
    mockPage: page,
  }) => {
    await openEditor(page, CREATE);
    await openCases(page);
    await page.getByRole("button", { name: "Row by hand" }).click();
    await page.getByLabel("Kind of row").selectOption("bad");
    await page.getByLabel("Field to change").selectOption({ label: "amount" });
    await page.getByRole("textbox", { name: "Value of amount in the new row" }).fill("-5");
    await page.getByRole("button", { name: "Set", exact: true }).click();
    await page.getByRole("button", { name: "Add row" }).click();
    await page.getByRole("checkbox", { name: "Another user" }).click();
    await page.getByLabel("Variable with the other user's token").fill("SECOND_TOKEN");
    await page.getByLabel("Variable with the other user's token").press("Tab");
    await page.getByRole("checkbox", { name: "Wrong credentials" }).click();
    const rejected = page.getByRole("list", { name: "Rows that should be rejected" });
    await expect(rejected.getByRole("listitem")).toHaveCount(3);
    await rejected.getByRole("button", { name: /^Actions for the row wrong/ }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await expect(rejected.getByRole("listitem")).toHaveCount(2);
    await page.getByRole("button", { name: "Bring back 1 deleted row" }).click();
    await expect(rejected.getByRole("listitem")).toHaveCount(3);
    const { files } = await project(page, "python-pytest");
    expect(codeOf(files)).toContain("SECOND_TOKEN");
  });

  test("CHK-01 a pasted answer gives checks; the answer itself is not kept", async ({
    mockPage: page,
  }) => {
    await openEditor(page, CREATE);
    await openChecks(page);
    await page
      .getByRole("textbox", { name: "Response" })
      .fill('{"id": 1001, "country": "IN", "token": "fake-answer-token", "items": [{"id": 1}]}');
    await page.getByRole("button", { name: "Read it" }).click();
    await expect(page.getByRole("checkbox", { name: /country equals/ })).toBeChecked();
    await expect(page.locator("body")).not.toContainText("fake-answer-token");
    const { files } = await project(page, "playwright-ts");
    const code = codeOf(files);
    expect(code).toContain('"/id"');
    expect(code).not.toContain("fake-answer-token");
    await page.keyboard.press("Escape");
    await expect
      .poll(() => page.evaluate(() => JSON.stringify({ ...sessionStorage })))
      .toContain("country");
    expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain("1001");
  });

  test("CHK-02 a check is written by hand, and a wrong one is explained", async ({
    mockPage: page,
  }) => {
    await openEditor(page, CREATE);
    await openChecks(page);
    await page.getByRole("button", { name: "Add a check" }).click();
    const add = page.getByRole("button", { name: "Add", exact: true });
    await page.getByLabel("What to check").selectOption("above");
    await page.getByLabel("Field of the answer").fill("data.balance");
    await page.getByLabel("Value", { exact: true }).fill("lots");
    await add.click();
    await expect(page.getByRole("alert")).toHaveText("Enter a number.");
    await page.getByLabel("Value", { exact: true }).fill("100");
    await add.click();
    await expect(page.getByRole("tab", { name: /^Checks/ })).toContainText("1");
  });
});

test.describe("Flows, spec and versions", () => {
  test("FLW-01 a flow signs in once and passes the token and an ID on", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [LOGIN, CREATE, READ]);
    const dialog = await openPanel(page, "Flows");
    for (const box of await dialog.getByRole("checkbox").all()) await box.click();
    await dialog.getByRole("button", { name: "Make the flow" }).click();
    await expect(dialog.getByText(/requests share a token/)).toBeVisible();
    await dialog.getByRole("button", { name: "Link", exact: true }).first().click();
    await dialog.getByRole("button", { name: "Paste the response of step 2" }).click();
    await dialog.getByRole("textbox", { name: "Response of this step" }).fill('{"id": 88123}');
    await dialog.getByRole("button", { name: "Look for values" }).click();
    await dialog.getByRole("button", { name: "Link", exact: true }).first().click();
    await expect(dialog.getByRole("article")).toHaveCount(2);
    await page.keyboard.press("Escape");
    const { files } = await project(page, "python-pytest");
    const code = codeOf(files);
    expect(code).toContain('@pytest.fixture(scope="module")');
    expect(code).toMatch(/account_id/);
    expect(code).not.toContain("fake-suite-token-9");
  });

  test("FLW-02 a step waits for a value, and a link is added by hand", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [CREATE, READ]);
    const dialog = await openPanel(page, "Flows");
    for (const box of await dialog.getByRole("checkbox").all()) await box.click();
    await dialog.getByRole("button", { name: "Make the flow" }).click();
    await dialog.getByLabel("Kind of step 2").selectOption("wait");
    await dialog.getByLabel("Value to wait for").fill("ACTIVE");
    await dialog.getByLabel("Seconds in all").fill("30");
    await dialog.getByLabel("Seconds in all").press("Tab");
    await dialog.getByRole("button", { name: "Add a link" }).click();
    const card = dialog.getByRole("article").last();
    await card.getByLabel("Where in the answer").selectOption("header");
    await card.getByLabel("Name of the header").fill("X-Account-Token");
    await card.getByLabel("Name of the header").press("Tab");
    await card.getByLabel(/^Step that gets/).selectOption({ index: 1 });
    await card.getByLabel(/^Value of the step/).selectOption({ label: "Authorization (header)" });
    await card.getByRole("button", { name: "Use it there" }).click();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await page.keyboard.press("Escape");
    const { files } = await project(page, "playwright-ts");
    const code = codeOf(files);
    expect(code).toContain("upToSeconds: 30");
    expect(code).toContain('"ACTIVE"');
    expect(code).toContain('header("X-Account-Token")');
  });

  test("SPC-01 an OpenAPI file attaches limits, shows what is covered and fills the cases in", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [CREATE, READ]);
    const dialog = await openPanel(page, "API spec");
    await dialog.getByRole("textbox", { name: "OpenAPI or Swagger file" }).fill(`openapi: 3.0.0
info: { title: Bank, version: "1" }
servers: [{ url: https://bank.example.com/v1 }]
paths:
  /accounts:
    post:
      requestBody:
        content:
          application/json:
            schema:
              type: object
              required: [country]
              properties:
                country: { type: string, enum: [IN, US, GB] }
                amount: { type: number, minimum: 1 }
      responses: { "201": { description: ok }, "400": { description: bad }, "401": { description: no } }
`);
    await dialog.getByRole("button", { name: "Attach", exact: true }).click();
    await expect(dialog.getByText(/The rules of 1 request are attached/)).toBeVisible();
    await expect(dialog.getByText(/1 of 3 documented answers have a case/)).toBeVisible();
    await dialog.getByRole("button", { name: "Suggest cases for all" }).click();
    await expect(dialog.getByText(/3 of 3 documented answers have a case/)).toBeVisible();
    await page.keyboard.press("Escape");
    await openCases(page);
    await expect(page.getByText("required by the spec")).toBeVisible();
    await expect(page.getByText("one of 3")).toBeVisible();
  });

  test("CMP-01 a new version moves cases with a renamed field and sets a removed request aside", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [CREATE, READ]);
    await openCases(page);
    await page.getByRole("checkbox", { name: "Vary country" }).click();
    await page.getByRole("textbox", { name: "Value that should work for country" }).fill("US");
    await page.keyboard.press("Enter");
    const dialog = await openPanel(page, "Compare");
    await dialog
      .getByRole("textbox", { name: "New version" })
      .fill(CREATE.replace("/v1/", "/v2/").replace('"country"', '"countryCode"'));
    await dialog.getByRole("button", { name: "Compare", exact: true }).click();
    await expect(dialog.getByText(/country was renamed to countryCode/)).toBeVisible();
    await dialog.getByRole("button", { name: /^Take over 2 changes/ }).click();
    await expect(page.getByRole("checkbox", { name: "Vary countryCode" })).toBeChecked();
    await expect(requests(page).getByRole("listitem").nth(1)).toContainText(
      /left out of the code/i
    );
  });
});

test.describe("Unclear versions", () => {
  test("CMP-02 when several new requests fit, the user says which one it is now", async ({
    mockPage: page,
  }) => {
    await openEditor(page, CREATE);
    const dialog = await openPanel(page, "Compare");
    await dialog
      .getByRole("textbox", { name: "New version" })
      .fill(
        `${CREATE.replace('"country":"IN"', '"land":1')}\n${CREATE.replace('"currency"', '"currencyCode"')}`
      );
    await dialog.getByRole("button", { name: "Compare", exact: true }).click();
    await dialog.getByRole("combobox").selectOption({ index: 2 });
    await dialog.getByRole("button", { name: "Use this one" }).click();
    await expect(dialog.getByText(/currency was renamed to currencyCode/)).toBeVisible();
    await dialog.getByRole("button", { name: /^Take over/ }).click();
    await expect(page.getByText("currencyCode").first()).toBeVisible();
  });
});

test.describe("Files", () => {
  test("SVF-01 a saved suite holds no secret and opens again as it was", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [LOGIN, CREATE]);
    await page.getByRole("textbox", { name: "Suite name" }).fill("Bank API");
    await page.getByRole("textbox", { name: "Suite name" }).press("Enter");
    const dialog = await openPanel(page, "Save file");
    const file = await downloadFrom(page, dialog.getByRole("button", { name: "Save file" }));
    expect(file.suggestedFilename()).toBe("bank-api.curlcraft.json");
    const text = await textOf(file);
    expect(text).not.toContain("fake-password-1");
    expect(text).not.toContain("fake-suite-token-9");

    await page.goto("/playground");
    await page.getByRole("button", { name: "Import" }).click();
    const open = page.getByRole("dialog");
    await open.getByRole("textbox", { name: "File content" }).fill(text);
    await open.getByRole("button", { name: "Open suite" }).click();
    await expect(requests(page).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("textbox", { name: "Suite name" })).toHaveValue("Bank API");
    const { files } = await project(page, "playwright-ts");
    expect(codeOf(files)).not.toContain("[REDACTED]");
  });

  test("SVF-02 a file dropped on the page opens in the import dialog", async ({
    mockPage: page,
  }) => {
    await openEditor(page, CREATE);
    const text = readFileSync("src/constants/example-suite.curlcraft.json", "utf8");
    const data = await page.evaluateHandle((content) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([content], "suite.json", { type: "application/json" }));
      return transfer;
    }, text);
    await suiteBar(page).dispatchEvent("dragover", { dataTransfer: data });
    await expect(page.getByText("Drop to read the file")).toBeVisible();
    await suiteBar(page).dispatchEvent("drop", { dataTransfer: data });
    await page.getByRole("dialog").getByRole("button", { name: "Open suite" }).click();
    await expect(requests(page).getByRole("listitem")).toHaveCount(4);
  });

  test("SVF-03 personal values are swapped before the file is written; a damaged file says where it breaks", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      `curl -X POST "https://bank.example.com/people" -H "Content-Type: application/json" -d '{"email":"asha.raman@gmail.com"}'`
    );
    const dialog = await openPanel(page, "Save file");
    await expect(dialog.getByText("asha.raman@gmail.com")).toBeVisible();
    const file = await downloadFrom(page, dialog.getByRole("button", { name: "Save file" }));
    const text = await textOf(file);
    expect(text).not.toContain("asha.raman");
    await page
      .getByRole("button", { name: "Open", exact: true })
      .or(page.getByRole("button", { name: /^Suite$/ }))
      .first()
      .click();
    const item = page.getByRole("menuitem", { name: "Open" });
    if (await item.isVisible()) await item.click();
    await page
      .getByRole("dialog")
      .getByRole("textbox", { name: "File content" })
      .fill(text.replace('"requests": [', '"requests": [,'));
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(/line \d+/);
  });

  const kept = (page: Page) =>
    page.evaluate(() =>
      Object.entries({ ...localStorage })
        .filter(([key]) => key.startsWith("curlcraft_suite_"))
        .map(([, value]) => String(value))
    );
  const chip = (page: Page, name: string) =>
    suiteBar(page).getByRole("button", { name, exact: true });

  test("KEP-01 a suite is kept after a yes, without its secrets, and is there on the next visit", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [LOGIN, CREATE]);
    expect(await kept(page)).toEqual([]);
    await chip(page, "Keep in this browser").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Name" }).fill("Bank API");
    await dialog.getByRole("button", { name: "Keep it" }).click();
    await expect(chip(page, "Kept in this browser")).toBeVisible();
    await page.getByRole("textbox", { name: "Suite name" }).fill("Bank API v2");
    await page.getByRole("textbox", { name: "Suite name" }).press("Enter");
    // Leaving at once loses nothing and asks nothing.
    await page.getByRole("link", { name: "Playground" }).first().click();
    const list = page.getByRole("region", { name: "Kept in this browser" });
    await expect(list.getByText("Bank API v2")).toBeVisible();
    const [text] = await kept(page);
    expect(text).toContain("PASSWORD");
    expect(text).not.toContain("fake-password-1");
    expect(text).not.toContain("fake-suite-token-9");

    await page.goto("about:blank");
    await page.goto("/playground");
    await list.getByRole("button", { name: "Open Bank API v2" }).click();
    await expect(requests(page).getByRole("listitem")).toHaveCount(2);
    await expect(chip(page, "Kept in this browser")).toBeVisible();
    const { files } = await project(page, "java-httpclient");
    expect(codeOf(files)).not.toContain("[REDACTED]");
    await page.keyboard.press("Escape");

    await chip(page, "Kept in this browser").click();
    await dialog.getByRole("button", { name: "Stop and delete the copy" }).click();
    await expect(chip(page, "Keep in this browser")).toBeVisible();
    expect(await kept(page)).toEqual([]);
  });

  test("KEP-02 the first case brings the question once, and a no is for good", async ({
    mockPage: page,
  }) => {
    const question = page.getByRole("region", { name: "Keep this suite" });
    const vary = async () => {
      await openCases(page);
      await page.getByRole("checkbox", { name: "Vary country" }).click();
    };
    await openEditor(page, CREATE);
    await expect(question).toBeHidden();
    await vary();
    await question.getByRole("button", { name: "No thanks" }).click();
    await expect(question).toBeHidden();
    await openEditor(page, CREATE);
    await vary();
    await expect(page.getByRole("region", { name: "Values of country" })).toBeVisible();
    await expect(question).toBeHidden();
    expect(await kept(page)).toEqual([]);
  });

  test("KEP-03 the same kept suite changed in two tabs: neither writes over the other", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [LOGIN, CREATE]);
    await chip(page, "Keep in this browser").click();
    await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill("Shared");
    await page.getByRole("dialog").getByRole("button", { name: "Keep it" }).click();
    await expect(chip(page, "Kept in this browser")).toBeVisible();

    const other = await page.context().newPage();
    await other.goto("/playground");
    await other.getByRole("button", { name: "Open Shared" }).click();
    const name = other.getByRole("textbox", { name: "Suite name" });
    await name.fill("Shared, other tab");
    await name.press("Enter");
    await expect.poll(async () => (await kept(other)).join()).toContain("Shared, other tab");

    await page.getByRole("textbox", { name: "Suite name" }).fill("Shared, this tab");
    await page.getByRole("textbox", { name: "Suite name" }).press("Enter");
    await expect.poll(async () => (await kept(page)).length).toBe(2);
    const both = (await kept(page)).join();
    expect(both).toContain("Shared, other tab");
    expect(both).toContain("Shared, this tab");
    await other.close();
  });

  test("HAR-01 a browser's recording gives its API calls once each, with checks from their answers", async ({
    mockPage: page,
  }) => {
    const call = (method: string, url: string, mimeType = "application/json") => ({
      request: { method, url, headers: [{ name: "Authorization", value: "Bearer fake-har-1" }] },
      response: { status: 200, headers: [], content: { mimeType, text: '{"id": 7}' } },
    });
    await page.goto("/playground");
    await page.getByRole("button", { name: "Import" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "File content" }).fill(
      JSON.stringify({
        log: {
          entries: [
            call("GET", "https://bank.example.com/users/1"),
            call("GET", "https://bank.example.com/users/2"),
            call("GET", "https://bank.example.com/accounts"),
            call("GET", "https://bank.example.com/app.js", "application/javascript"),
          ],
        },
      })
    );
    await dialog.getByRole("button", { name: "Import Selected (2)" }).click();
    await expect(requests(page).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("tab", { name: /^Checks/ })).toContainText(/\d/);
  });

  test("PMT-01 a Postman collection brings its checks and what its scripts pass on", async ({
    mockPage: page,
  }) => {
    const script = (exec: string[]) => [{ listen: "test", script: { exec } }];
    await page.goto("/playground");
    await page.getByRole("button", { name: "Import" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "File content" }).fill(
      JSON.stringify({
        info: {
          name: "Bank",
          schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
        item: [
          {
            name: "Sign in",
            request: { method: "POST", url: "https://bank.example.com/login" },
            event: script(['pm.environment.set("token", pm.response.json().token);']),
          },
          {
            name: "Read account",
            request: {
              method: "GET",
              url: "https://bank.example.com/accounts/1",
              header: [{ key: "Authorization", value: "Bearer {{token}}" }],
            },
            event: script([
              'pm.test("ok", () => { pm.expect(pm.response.json().status).to.eql("OPEN"); });',
            ]),
          },
        ],
      })
    );
    await dialog.getByRole("button", { name: "Import Selected (2)" }).click();
    await expect(
      requests(page)
        .getByRole("button", { name: /Read account/ })
        .first()
    ).toBeVisible();
    const flows = await openPanel(page, "Flows");
    await expect(flows.getByRole("article", { name: "Link token" })).toBeVisible();
  });
});

test.describe("Generated projects", () => {
  test("PRJ-01 HttpClient tests the JSON body too, with Jackson for the tests alone", async ({
    mockPage: page,
  }) => {
    await openEditor(page, CREATE);
    await openCases(page);
    await page.getByRole("checkbox", { name: "Vary country" }).click();
    await page.getByRole("textbox", { name: "Value that should work for country" }).fill("US");
    await page.keyboard.press("Enter");
    const { files } = await project(page, "java-httpclient", async (config) => {
      await expect(config.getByText(/Jackson, a JSON library, joins the tests/)).toBeVisible();
    });
    expect(codeOf(files)).toMatch(/\.set\("\/country", "US"\)/);
    expect(codeOf(files)).toContain("java.net.http.HttpClient");
    expect([...files].find(([name]) => name.endsWith("pom.xml"))![1]).toContain("jackson-databind");
  });

  test("PRJ-02 My framework: the tests extend the user's class and are saved with the suite", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [CREATE, READ]);
    await page.getByRole("button", { name: "Generate All", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: /^My framework/ }).click();
    await dialog.getByLabel("Language & framework").selectOption("java-restassured");
    await dialog.getByLabel("Base class").fill("com.bank.BaseApiTest");
    await dialog.getByLabel("Test names").fill("it_{name}");
    await dialog.getByRole("button", { name: "Generate Code", exact: true }).click();
    const files = await filesInZip(
      await downloadFrom(page, dialog.getByRole("button", { name: /Download All/ }))
    );
    const code = codeOf(files);
    expect(code).toContain("extends com.bank.BaseApiTest");
    expect(code).toContain("void it_");
    expect([...files.keys()].some((name) => name.endsWith("pom.xml"))).toBe(false);
  });

  test("PRJ-03 the project has a README, a workflow file and failing tests print their cURL", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [CREATE, READ]);
    const { files } = await project(page, "playwright-ts", (config) =>
      config.getByRole("checkbox", { name: "GitHub Actions file" }).check()
    );
    const names = [...files.keys()];
    expect(names).toContain("README.md");
    expect(names.some((name) => name.startsWith(".github/workflows/"))).toBe(true);
    expect(files.get("README.md")).toContain("API_TOKEN");
    expect(codeOf(files)).toContain("Repeat this request");
  });

  test("PRJ-04 the same suite is a project in each language, one file per request when asked", async ({
    mockPage: page,
  }) => {
    test.setTimeout(60_000);
    await openBatch(page, [CREATE, READ]);
    for (const [target, tests] of [
      ["java-restassured", /src\/test\/java\/.*Test\.java$/],
      ["java-httpclient", /src\/test\/java\/.*Test\.java$/],
      ["playwright-java", /src\/test\/java\/.*Test\.java$/],
      ["playwright-ts", /tests\/.*\.spec\.ts$/],
      ["python-pytest", /tests\/test_.*\.py$/],
    ] as const) {
      const { dialog, files } = await project(page, target, async (config) => {
        await config.getByLabel("Files", { exact: true }).selectOption("perRequest");
        await config.getByLabel("Tags of every test").fill("nightly");
        await config.getByLabel("Tags of every test").press("Tab");
      });
      const names = [...files.keys()];
      expect(
        names.filter((name) => tests.test(name)),
        target
      ).toHaveLength(2);
      expect([...files.values()].join("\n"), target).toContain("nightly");
      expect([...files.values()].join("\n"), target).not.toContain("fake-suite-token-9");
      // The next language starts from the same choices.
      await dialog.getByRole("button", { name: /Back to Config/ }).click();
      await dialog.getByRole("button", { name: "Close" }).first().click();
    }
  });

  test("RDY-01 the ready list leads to the place to fix", async ({ mockPage: page }) => {
    await openBatch(page, [CREATE, 'curl "https://bank.example.com/v1/accounts/:accountId"']);
    const dialog = await openPanel(page, "Ready list");
    const stops = dialog.getByRole("region", { name: "Will not run yet" });
    await stops.getByRole("button").first().click();
    await expect(dialog).toHaveCount(0);
    const part = page.getByRole("button", { name: /^Variable accountId, now without a value/ });
    await part.click();
    await page.getByLabel("Value", { exact: true }).fill("88123");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: /^Variable accountId, now 88123/ })
    ).toBeVisible();
  });

  test("OPT-01 browser headers go from the whole suite; a client certificate reaches the project", async ({
    mockPage: page,
  }) => {
    const chrome =
      "-H 'sec-ch-ua: x' -H 'User-Agent: Mozilla/5.0' -H 'Origin: https://bank.example.com' -H 'Accept: application/json'";
    await openBatch(page, [
      `curl https://bank.example.com/a ${chrome}`,
      `curl https://bank.example.com/b ${chrome}`,
    ]);
    await page.getByRole("button", { name: /^Remove \d browser headers/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /^Remove \d headers/ }).click();
    await page.getByRole("button", { name: "Add client certificate" }).click();
    await page.getByLabel("Certificate", { exact: true }).fill("certs/client.pem");
    await page.getByLabel("Private key").fill("certs/client.key");
    await page.getByLabel("Private key").press("Tab");
    const { files } = await project(page, "python-pytest");
    const code = codeOf(files);
    expect(code).not.toContain("sec-ch-ua");
    expect(code).toContain("Origin");
    expect(code).toContain("certs/client.pem");
  });

  test("WSP-06 a reload brings the whole suite back: cases, checks, names and settings", async ({
    mockPage: page,
  }) => {
    await openBatch(page, [CREATE, READ]);
    await page.getByRole("textbox", { name: "Suite name" }).fill("Kept");
    await page.getByRole("textbox", { name: "Suite name" }).press("Enter");
    await openCases(page);
    await page.getByRole("checkbox", { name: "Vary country" }).click();
    await page.getByRole("textbox", { name: "Value that should work for country" }).fill("US");
    await page.keyboard.press("Enter");
    // The copy for this tab is written a moment after the last change.
    await expect
      .poll(() =>
        page.evaluate(
          () => JSON.stringify(window.history.state) + JSON.stringify({ ...sessionStorage })
        )
      )
      .toContain("US");
    await reload(page);
    await expect(page.getByRole("textbox", { name: "Suite name" })).toHaveValue("Kept");
    await openCases(page);
    await expect(page.getByRole("checkbox", { name: "Vary country" })).toBeChecked();
    await expect(
      page.getByRole("button", { name: /^Remove US from what should work/ })
    ).toBeVisible();
  });
});
