import { test as base, expect, type Page } from "@playwright/test";

/**
 * Shared fixtures. The app has no back end: cURL is parsed and code is generated on the page, so
 * these tests run the real parser and generator. `mockPage` keeps the old name and now guards the
 * opposite way: any request to an /api/ path is aborted and fails the test, because nothing the
 * user pastes may leave the browser.
 */

/** Blocks every /api/ request on the page and returns the list of the ones that were tried. */
export async function blockApi(page: Page): Promise<string[]> {
  const tried: string[] = [];
  await page.route(/\/api\//, (route) => {
    tried.push(`${route.request().method()} ${route.request().url()}`);
    return route.abort();
  });
  return tried;
}

// ── Shared test fixture ─────────────────────────────────────────────────────

export const test = base.extend<{ mockPage: Page }>({
  mockPage: async ({ page }, use) => {
    const tried = await blockApi(page);
    await use(page);
    expect(tried, "requests to a back end").toEqual([]);
  },
});

export { expect };

// ── Common cURL samples ─────────────────────────────────────────────────────

export const SAMPLE_CURL =
  'curl -X POST "https://api.example.com/users" -H "Content-Type: application/json" -H "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.token" -d \'{"name": "John Doe", "email": "john@example.com"}\'';

/** A POST with query parameters, a cookie and a nested JSON body: every part the editor shows. */
export const RICH_CURL =
  'curl -X POST "https://api.example.com/users?page=1&limit=10" -H "Content-Type: application/json" -H "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.token" -b "session_id=abc123" -d \'{"name": "John Doe", "email": "john@example.com", "address": {"city": "New York", "zip": "10001"}}\'';

export const SAMPLE_CURL_GET =
  'curl -X GET "https://api.example.com/users" -H "Accept: application/json"';
