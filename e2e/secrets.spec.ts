import { test, expect } from "./fixtures";

const TOKEN = "sk_live_PLAYWRIGHT_BEARER_9f8e7d6c5b4a";
const COOKIE = "playwright-cookie-value-123";
const STORAGE_KEY = "curlcraft_editor_state";

const CURL = `curl -X POST "https://api.example.com/users" -H "Authorization: Bearer ${TOKEN}" -H "Content-Type: application/json" -b "session_id=${COOKIE}" -d '{"name": "John"}'`;

/** Everything either storage holds, as one string. */
async function dumpStorage(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const dump = (s: Storage) =>
      Object.keys(s)
        .map((k) => `${k}=${s.getItem(k)}`)
        .join("\n");
    return { local: dump(localStorage), session: dump(sessionStorage) };
  });
}

test.describe("Secrets are not persisted", () => {
  test.beforeEach(async ({ mockPage: page }) => {
    await page.goto("/playground");
    await page.locator("textarea").fill(CURL);
    await page.getByRole("button", { name: /Parse cURL/i }).click();
    await expect(page).toHaveURL(/\/editor/, { timeout: 10_000 });
  });

  test("no token or cookie value appears in localStorage or sessionStorage after parsing", async ({
    mockPage: page,
  }) => {
    // Wait until the editor has saved its state, so the assertion below is not vacuous.
    await expect
      .poll(() => page.evaluate((k) => sessionStorage.getItem(k), STORAGE_KEY))
      .not.toBeNull();

    const { local, session } = await dumpStorage(page);
    for (const secret of [TOKEN, COOKIE]) {
      expect(local).not.toContain(secret);
      expect(session).not.toContain(secret);
    }
    expect(local).not.toContain(STORAGE_KEY);
    expect(session).toContain("[REDACTED]");
    // The router's copy of the navigation payload (kept by the browser across reloads) is redacted too.
    const historyState = await page.evaluate(() => JSON.stringify(window.history.state));
    expect(historyState).not.toContain(TOKEN);
    // Non-secret parts are still saved so a reload can restore the request.
    expect(session).toContain("api.example.com");
  });

  test("the editor masks the token on screen until it is revealed", async ({ mockPage: page }) => {
    await expect(page.getByText(`Bearer ••••••••`).first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText(TOKEN);

    const reveal = page.getByRole("button", { name: "Reveal value of Authorization" });
    await reveal.click();
    await expect(reveal).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("body")).toContainText(TOKEN);
  });

  test("a reload restores the request without its secrets and names their variables", async ({
    mockPage: page,
  }) => {
    await expect
      .poll(() => page.evaluate((k) => sessionStorage.getItem(k), STORAGE_KEY))
      .not.toBeNull();
    // The reload warning is a native dialog; accept it.
    page.on("dialog", (dialog) => void dialog.accept());
    await page.goto("/editor"); // fresh navigation: no router state, so the saved copy is used

    await expect(page.getByText(/Secret values were left out when this was saved/)).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText(/^Read from [A-Z_]+$/).first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText(TOKEN);
  });

  test('"Clear saved request" empties the saved copy', async ({ mockPage: page }) => {
    await page.getByRole("button", { name: "Clear saved request" }).click();
    await expect(page.getByText(/Saved copy cleared/)).toBeVisible();
    expect(await page.evaluate((k) => sessionStorage.getItem(k), STORAGE_KEY)).toBeNull();
  });

  test('"Clear saved request" also stops a reload or Forward from restoring the request', async ({
    mockPage: page,
  }) => {
    await page.getByRole("button", { name: "Clear saved request" }).click();
    await expect(page.getByText(/Reloading this page will not restore this request/)).toBeVisible();
    page.on("dialog", (dialog) => void dialog.accept());
    await page.reload();
    await expect(page.getByText("No cURL command parsed yet")).toBeVisible({ timeout: 10_000 });
    expect(await page.evaluate(() => JSON.stringify(window.history.state))).not.toContain(
      "api.example.com/users"
    );
  });

  test("browser Back/Forward restores the live values; Generate Code uses them, not a placeholder", async ({
    mockPage: page,
  }) => {
    await expect
      .poll(() => page.evaluate(() => JSON.stringify(window.history.state)))
      .toContain("[REDACTED]");
    await page.goBack();
    await expect(page).toHaveURL(/\/playground/);
    await page.goForward();
    await expect(page).toHaveURL(/\/editor/);
    await expect(page.getByText(/left out when this was saved/)).toHaveCount(0);

    await page.getByRole("button", { name: "Generate Code" }).click();
    await page.locator("#option-full").check();
    const dialog = page.getByRole("dialog");
    // Write the token into the code, to show the live value was used.
    await dialog
      .getByRole("checkbox", { name: "Read secrets from environment variables" })
      .uncheck();
    await dialog.getByRole("button", { name: "Generate Code" }).click();
    // The code is generated from the live values: revealed, it holds the token, not a placeholder.
    await dialog.getByRole("button", { name: "Reveal value of generated code" }).click();
    const code = dialog.getByRole("tabpanel");
    await expect(code).toContainText(TOKEN);
    await expect(code).not.toContainText("[REDACTED]");
  });

  test("after a reload code is generated from the names of the secrets, never from a placeholder", async ({
    mockPage: page,
  }) => {
    await expect
      .poll(() => page.evaluate((k) => sessionStorage.getItem(k), STORAGE_KEY))
      .not.toBeNull();
    page.on("dialog", (dialog) => void dialog.accept());
    await page.reload();
    const generate = page.getByRole("button", { name: "Generate Code" });
    await expect(generate).toBeEnabled({ timeout: 10_000 });
    await generate.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Generate Code" }).click();
    const code = dialog.getByRole("tabpanel");
    await expect(code).toContainText("ApiSpec.credentials()");
    await expect(code).not.toContainText("[REDACTED]");
  });

  test("an old localStorage entry is deleted on load", async ({ mockPage: page }) => {
    await page.evaluate(
      ([k, token]) =>
        localStorage.setItem(
          k!,
          JSON.stringify({
            parsed: {
              method: "GET",
              base_url: "https://x.test",
              endpoint: "/",
              headers: { Authorization: `Bearer ${token}` },
            },
          })
        ),
      [STORAGE_KEY, TOKEN]
    );
    page.on("dialog", (dialog) => void dialog.accept());
    await page.goto("/playground");
    const { local, session } = await dumpStorage(page);
    expect(local).not.toContain(TOKEN);
    expect(local).not.toContain(STORAGE_KEY);
    expect(session).not.toContain(TOKEN);
  });
});

/**
 * SEC-2: Chrome's two Windows copy formats. The raw paste is kept (redacted) in sessionStorage and
 * history.state and shown in the Original cURL card; the cookie/body values must be scrubbed there
 * too, not only in the parsed request.
 */
const WINDOWS_PASTES = {
  "Copy as PowerShell": {
    curl: [
      "$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession",
      '$session.UserAgent = "Mozilla/5.0"',
      '$session.Cookies.Add((New-Object System.Net.Cookie("sid", "MKSESSIONCOOKIE1", "/", "api.example.com")))',
      'Invoke-WebRequest -UseBasicParsing -Uri "https://api.example.com/users" `',
      '-Method "POST" `',
      "-WebSession $session `",
      "-Headers @{",
      '"authority"="api.example.com"',
      '  "accept"="*/*"',
      "} `",
      '-ContentType "application/json" `',
      '-Body "{`"name`":`"John`",`"password`":`"MKBODYPASSWORD2`"}"',
    ].join("\n"),
    markers: ["MKSESSIONCOOKIE1", "MKBODYPASSWORD2"],
    kept: '-Uri "https://api.example.com/users"',
  },
  "Copy as cURL (cmd)": {
    curl: [
      'curl ^"https://api.example.com/users^" ^',
      '  -H ^"accept: */*^" ^',
      '  -b ^"sid=MKCMDCOOKIE3; theme=dark^" ^',
      '  --data-raw ^"^{^\\^"name^\\^":^\\^"John^\\^",^\\^"password^\\^":^\\^"MKCMDPASSWORD4^\\^"^}^"',
    ].join("\n"),
    markers: ["MKCMDCOOKIE3", "MKCMDPASSWORD4"],
    kept: 'curl ^"https://api.example.com/users^"',
  },
} as const;

for (const [format, paste] of Object.entries(WINDOWS_PASTES)) {
  test(`Chrome "${format}" paste: no cookie or body secret in storage, history or the Original cURL card`, async ({
    mockPage: page,
  }) => {
    await page.goto("/playground");
    await page.locator("textarea").first().fill(paste.curl);
    await page.getByRole("button", { name: /Parse cURL/i }).click();
    await expect(page).toHaveURL(/\/editor/, { timeout: 10_000 });
    await expect
      .poll(() => page.evaluate((k) => sessionStorage.getItem(k), STORAGE_KEY))
      .not.toBeNull();

    const { local, session } = await dumpStorage(page);
    const history = await page.evaluate(() => JSON.stringify(window.history.state));
    const shown = await page.locator("body").innerText();
    for (const marker of paste.markers) {
      expect(local, marker).not.toContain(marker);
      expect(session, marker).not.toContain(marker);
      expect(history, marker).not.toContain(marker);
      expect(shown, marker).not.toContain(marker);
    }
    // The stored command is still the user's command (not mangled by over-redaction).
    const stored = await page.evaluate((k) => sessionStorage.getItem(k), STORAGE_KEY);
    expect((JSON.parse(stored ?? "{}") as { originalCurl?: string }).originalCurl).toContain(
      paste.kept
    );

    page.on("dialog", (dialog) => void dialog.accept());
    await page.reload();
    await expect(page.getByText("Original cURL Command")).toBeVisible({ timeout: 10_000 });
    const after = await page.evaluate(
      () => JSON.stringify(window.history.state) + Object.values(sessionStorage).join("\n")
    );
    for (const marker of paste.markers) expect(after, marker).not.toContain(marker);
  });
}
