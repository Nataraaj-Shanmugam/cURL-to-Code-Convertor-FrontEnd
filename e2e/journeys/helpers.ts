import { readFileSync } from "node:fs";
import type { Download, Locator, Page } from "@playwright/test";
import { expect } from "../fixtures";

/**
 * Shared steps for the journey specs. Every test starts from the page a user starts from and uses
 * only what is on screen; the list of journeys is docs/testing/e2e-journeys.md. All hosts, tokens
 * and passwords here are made up.
 */

export const FAKE_TOKEN = "fake-token-e2e-4242";

/** A JSON POST with a (made-up) bearer token: the request most journeys work on. */
export const USERS_POST = `curl -X POST "https://api.example.com/users" -H "Content-Type: application/json" -H "Authorization: Bearer ${FAKE_TOKEN}" -d '{"name": "John Doe", "age": 30, "address": {"city": "Chennai", "zip": "600001"}, "tags": ["a", "b"]}'`;

export const USERS_GET =
  'curl -X GET "https://api.example.com/users?page=1&limit=10" -H "Accept: application/json" -b "theme=dark"';

/** Playground → Parse → editor. */
export async function openEditor(page: Page, curl: string = USERS_POST) {
  await page.goto("/playground");
  await page.getByRole("textbox", { name: "cURL command" }).fill(curl);
  await page.getByRole("button", { name: "Parse cURL" }).click();
  await expect(page).toHaveURL(/\/editor$/);
  await expect(page.getByRole("heading", { level: 1, name: "Edit Parsed Request" })).toBeVisible();
}

/** Playground with one box per command → Parse All → batch editor. */
export async function openBatch(page: Page, curls: string[]) {
  await page.goto("/playground");
  for (let i = 1; i < curls.length; i++) {
    await page.getByRole("button", { name: "Add another cURL" }).click();
  }
  for (const [i, curl] of curls.entries()) {
    await page.getByRole("textbox", { name: `cURL command ${i + 1}` }).fill(curl);
  }
  await page.getByRole("button", { name: `Parse All (${curls.length})` }).click();
  await expect(page).toHaveURL(/\/batch-editor$/);
  await expect(page.getByRole("list", { name: "Requests" }).getByRole("listitem")).toHaveCount(
    curls.length
  );
}

/** Edits one value in place, like a user: the pencil, the box, the save button. */
export async function editValue(scope: Page | Locator, label: string, value: string) {
  await scope.getByRole("button", { name: `Edit ${label}`, exact: true }).click();
  // By label, not by role: a hidden secret is edited in a password box, which has no textbox role.
  await scope.getByLabel(`Value of ${label}`, { exact: true }).fill(value);
  await scope.getByRole("button", { name: `Save ${label}`, exact: true }).click();
  await expect(scope.getByRole("button", { name: `Edit ${label}`, exact: true })).toBeVisible();
}

/** The accordion section with this title in the editor. */
export const sectionButton = (page: Page, title: string) =>
  page.getByRole("button", { name: title, exact: true });

/** Opens the Generate Code dialog from the editor's toolbar. */
export async function openGenerate(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Generate Code", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Code Generation Configuration")).toBeVisible();
  return dialog;
}

/** Presses Generate Code in the dialog and waits for the result. */
export async function generate(dialog: Locator) {
  await dialog.getByRole("button", { name: "Generate Code", exact: true }).click();
  await expect(dialog.getByText("Generated Code", { exact: true })).toBeVisible();
}

/** Opens a file's tab in a result and returns the pane that shows it. */
export async function openTab(result: Locator, name: string): Promise<Locator> {
  const tab = result.getByRole("tab", { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  return result.getByRole("tabpanel");
}

/** Clicks something that downloads one file and returns the download. */
export async function downloadFrom(page: Page, button: Locator): Promise<Download> {
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  return download;
}

export async function textOf(download: Download): Promise<string> {
  return readFileSync((await download.path())!, "utf8");
}

/**
 * The files of a .zip the app wrote. Its entries are stored, not compressed, so they are read
 * straight from the local headers.
 */
export async function filesInZip(download: Download): Promise<Map<string, string>> {
  const bytes = readFileSync((await download.path())!);
  const files = new Map<string, string>();
  let at = 0;
  while (at + 30 <= bytes.length && bytes.readUInt32LE(at) === 0x04034b50) {
    expect(bytes.readUInt16LE(at + 8), "stored entry").toBe(0);
    const size = bytes.readUInt32LE(at + 18);
    const nameLength = bytes.readUInt16LE(at + 26);
    const start = at + 30 + nameLength + bytes.readUInt16LE(at + 28);
    files.set(
      bytes.toString("utf8", at + 30, at + 30 + nameLength),
      bytes.toString("utf8", start, start + size)
    );
    at = start + size;
  }
  return files;
}

export const clipboardText = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

/** Reloads, accepting the browser's own "leave site?" prompt if there is one. */
export async function reload(page: Page) {
  page.once("dialog", (d) => void d.accept());
  await page.reload();
}
