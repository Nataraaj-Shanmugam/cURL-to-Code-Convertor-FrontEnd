import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";

/** Import journeys (IMP-xx in docs/testing/e2e-journeys.md): Postman, OpenAPI, Swagger. */

const COLLECTION = {
  info: {
    name: "Shop",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  auth: { type: "bearer", bearer: [{ key: "token", value: "{{token}}" }] },
  item: [
    {
      name: "Orders",
      item: [
        { name: "List orders", request: { method: "GET", url: "{{baseUrl}}/orders" } },
        {
          name: "Create order",
          request: {
            method: "POST",
            header: [{ key: "Content-Type", value: "application/json" }],
            url: "{{baseUrl}}/orders",
            body: { mode: "raw", raw: '{"sku":"A1","qty":2}' },
          },
        },
      ],
    },
    {
      name: "Health",
      request: { method: "GET", auth: { type: "noauth" }, url: "https://shop.example.com/health" },
    },
  ],
};

const ENVIRONMENT = {
  name: "QA",
  values: [
    { key: "baseUrl", value: "https://qa.shop.example.com", enabled: true },
    { key: "token", value: "fake-env-token", enabled: true },
  ],
};

const OPENAPI_YAML = `openapi: 3.0.3
info: { title: Pets, version: "1.0" }
servers: [{ url: https://pets.example.com/v1 }]
paths:
  /pets:
    get:
      summary: List pets
      parameters: [{ name: limit, in: query, schema: { type: integer, example: 5 } }]
      responses: { "200": { description: ok } }
    post:
      summary: Create a pet
      requestBody:
        content:
          application/json:
            schema: { type: object, properties: { name: { type: string, example: Rex } } }
      responses: { "201": { description: created } }
`;

const SWAGGER_NO_HOST = {
  swagger: "2.0",
  info: { title: "Status", version: "1" },
  basePath: "/api",
  paths: { "/ping": { get: { summary: "Ping", responses: { 200: { description: "ok" } } } } },
};

async function openImport(page: Page) {
  await page.goto("/playground");
  await page.getByRole("button", { name: "Import" }).click();
  const dialog = page.getByRole("dialog", { name: "Import requests" });
  await expect(dialog).toBeVisible();
  return dialog;
}

const SOURCE = /Paste your Postman Collection/;

test.describe("Import journeys", () => {
  test("IMP-02 one chosen request goes into the Playground box, ready to parse", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    await dialog.getByPlaceholder(SOURCE).fill(JSON.stringify(COLLECTION));
    await expect(dialog.getByText("Postman Collection", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Deselect All" }).click();
    await dialog.getByText("Health", { exact: true }).click();
    await dialog.getByRole("button", { name: "Import Selected (1)" }).click();

    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/playground$/);
    const box = page.getByRole("textbox", { name: "cURL command" });
    await expect(box).toHaveValue(/https:\/\/shop\.example\.com\/health/);
    await page.getByRole("button", { name: "Parse cURL" }).click();
    await expect(page).toHaveURL(/\/editor$/);
    await expect(page.getByText("/health", { exact: true }).first()).toBeVisible();
  });

  test("IMP-03 an OpenAPI 3 YAML spec opens its operations in the batch editor, with example values", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    await dialog.getByPlaceholder(SOURCE).fill(OPENAPI_YAML);
    await expect(dialog.getByText("OpenAPI Spec", { exact: true })).toBeVisible();
    await expect(dialog.getByText("2 requests found")).toBeVisible();
    await dialog.getByRole("button", { name: "Import Selected (2)" }).click();

    await expect(page).toHaveURL(/\/batch-editor$/);
    const list = page.getByRole("list", { name: "Requests" });
    await list.getByRole("button", { name: "POST Create a pet", exact: true }).click();
    const panel = page.getByTestId("batch-editor-panel");
    await expect(panel.getByText('"Rex"').filter({ visible: true })).toBeVisible();
  });

  test("IMP-04 a Swagger 2 file with no host is uploaded; the stand-in host is explained", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    await dialog.getByRole("tab", { name: "Upload File" }).click();
    await dialog.locator('input[type="file"][accept=".json,.yaml,.yml,.har"]').setInputFiles({
      name: "status.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(SWAGGER_NO_HOST)),
    });
    await expect(dialog.getByText("OpenAPI Spec", { exact: true })).toBeVisible();
    await expect(dialog.getByTestId("placeholder-host")).toContainText(
      "https://api.example.com stands in for it"
    );
    await dialog.getByRole("button", { name: "Import Selected (1)" }).click();
    await expect(page.getByRole("textbox", { name: "cURL command" })).toHaveValue(
      /https:\/\/api\.example\.com\/api\/ping/
    );
  });

  test("IMP-05 a Postman environment, pasted, fills in the variables the collection leaves open", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    await dialog.getByPlaceholder(SOURCE).fill(JSON.stringify(COLLECTION));
    await expect(dialog.getByTestId("unresolved-variables")).toContainText(
      "2 of 3 requests still contain unresolved variables"
    );
    await expect(dialog.getByTestId("unresolved-variables")).toContainText("baseUrl, token");

    await dialog.getByLabel(/Postman environment/).fill(JSON.stringify(ENVIRONMENT));
    await expect(dialog.getByTestId("unresolved-variables")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Import Selected (3)" }).click();

    await expect(page).toHaveURL(/\/batch-editor$/);
    const panel = page.getByTestId("batch-editor-panel");
    await expect(panel.getByText("https://qa.shop.example.com", { exact: true })).toBeVisible();
    // The collection's bearer auth became a header, and its value is hidden.
    await expect(panel.getByText("Authorization", { exact: true })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("fake-env-token");
  });

  test("IMP-06 a Postman environment file does the same", async ({ mockPage: page }) => {
    const dialog = await openImport(page);
    await dialog.getByPlaceholder(SOURCE).fill(JSON.stringify(COLLECTION));
    await expect(dialog.getByTestId("unresolved-variables")).toBeVisible();
    await dialog.locator('input[aria-label="Choose environment file"]').setInputFiles({
      name: "qa.postman_environment.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(ENVIRONMENT)),
    });
    await expect(dialog.getByTestId("unresolved-variables")).toHaveCount(0);
    await expect(dialog.getByText("https://qa.shop.example.com/orders").first()).toBeVisible();
  });

  test("IMP-07 a broken environment is refused with a reason, and the import still works", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    await dialog.getByPlaceholder(SOURCE).fill(JSON.stringify(COLLECTION));
    const env = dialog.getByLabel(/Postman environment/);
    await env.fill("{not json");
    await expect(dialog.getByRole("alert")).toContainText("Invalid environment JSON");
    await env.fill('{"name":"QA"}');
    await expect(dialog.getByRole("alert")).toContainText("Not a Postman environment");
    await expect(dialog.getByRole("button", { name: "Import Selected (3)" })).toBeEnabled();
  });

  test("IMP-08 the user picks which requests to import, by folder list, all or none", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    await dialog.getByPlaceholder(SOURCE).fill(JSON.stringify(COLLECTION));
    await expect(dialog.getByText("Orders", { exact: true })).toBeVisible();
    await expect(dialog.getByText("3 selected")).toBeVisible();

    await dialog.getByRole("button", { name: "Deselect All" }).click();
    await expect(dialog.getByText("No requests selected")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Import Selected (0)" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Select All" }).click();
    await expect(dialog.getByText("3 selected")).toBeVisible();
    await dialog.getByText("Create order", { exact: true }).click();
    await expect(dialog.getByText("2 selected")).toBeVisible();
    // The choice is kept when an environment fills in the variables.
    await dialog.getByLabel(/Postman environment/).fill(JSON.stringify(ENVIRONMENT));
    await dialog.getByRole("button", { name: "Import Selected (2)" }).click();

    await expect(page).toHaveURL(/\/batch-editor$/);
    const list = page.getByRole("list", { name: "Requests" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list.getByRole("button", { name: "GET List orders", exact: true })).toBeVisible();
    await expect(list.getByRole("button", { name: "GET Health", exact: true })).toBeVisible();
  });

  test("IMP-09 text that is not a collection or a spec is explained, then corrected", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    const source = dialog.getByPlaceholder(SOURCE);
    await source.fill('{"info": ');
    await expect(dialog.getByText(/^Invalid JSON:/)).toBeVisible();
    await source.fill('{"hello": "world"}');
    await expect(dialog.getByText(/Could not detect format/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Import Selected (0)" })).toBeDisabled();
    await source.fill(OPENAPI_YAML);
    await expect(dialog.getByText("2 requests found")).toBeVisible();
    await expect(dialog.getByText(/Could not detect format/)).toHaveCount(0);
  });

  test("IMP-10 a file over 5 MB is refused", async ({ mockPage: page }) => {
    const dialog = await openImport(page);
    await dialog.getByRole("tab", { name: "Upload File" }).click();
    await dialog.locator('input[type="file"][accept=".json,.yaml,.yml,.har"]').setInputFiles({
      name: "big.json",
      mimeType: "application/json",
      buffer: Buffer.alloc(5 * 1024 * 1024 + 1, " "),
    });
    await expect(dialog.getByText("File is too large (max 5 MB).")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Import Selected (0)" })).toBeDisabled();
  });

  test("IMP-11 cancelling leaves the Playground as it was and forgets the pasted text", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    await dialog.getByPlaceholder(SOURCE).fill(JSON.stringify(COLLECTION));
    await expect(dialog.getByText("3 requests found")).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("textbox", { name: "cURL command" })).toHaveValue("");

    await page.getByRole("button", { name: "Import" }).click();
    await expect(dialog.getByPlaceholder(SOURCE)).toHaveValue("");
    await expect(dialog.getByText("No requests selected")).toBeVisible();
  });

  test("IMP-12 a Postman form body and basic auth arrive as form fields and a sign-in", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    await dialog.getByPlaceholder(SOURCE).fill(
      JSON.stringify({
        info: COLLECTION.info,
        item: [
          {
            name: "Upload",
            request: {
              method: "POST",
              url: "https://shop.example.com/upload",
              auth: {
                type: "basic",
                basic: [
                  { key: "username", value: "demo" },
                  { key: "password", value: "fake-pass-55" },
                ],
              },
              body: {
                mode: "formdata",
                formdata: [
                  { key: "category", value: "invoices", type: "text" },
                  { key: "doc", src: "/tmp/invoice.pdf", type: "file" },
                ],
              },
            },
          },
        ],
      })
    );
    await dialog.getByRole("button", { name: "Import Selected (1)" }).click();
    await page.getByRole("button", { name: "Parse cURL" }).click();
    await expect(page).toHaveURL(/\/editor$/);
    const code = page.getByRole("region", { name: "Live code" }).getByRole("tabpanel");
    // The user name is hidden on screen like the rest of a sign-in.
    await expect(code).toContainText('basic("••••••••", apiPassword)');
    await expect(code).toContainText('request.multiPart("doc", new File("/tmp/invoice.pdf"));');
    await expect(code).toContainText('request.multiPart("category", "invoices");');
  });

  test("IMP-13 an OpenAPI spec's sign-in becomes a placeholder to fill in", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    await dialog.getByPlaceholder(SOURCE).fill(
      JSON.stringify({
        openapi: "3.0.3",
        info: { title: "Secured", version: "1" },
        servers: [{ url: "https://secure.example.com" }],
        components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
        security: [{ bearer: [] }],
        paths: { "/me": { get: { summary: "Me", responses: { 200: { description: "ok" } } } } },
      })
    );
    await dialog.getByRole("button", { name: "Import Selected (1)" }).click();
    await expect(page.getByRole("textbox", { name: "cURL command" })).toHaveValue(
      /Authorization: Bearer YOUR_BEARER_TOKEN/
    );
  });

  test("IMP-15 the checks in a collection's test scripts are converted, and what can't be is counted", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    const withChecks = {
      ...COLLECTION,
      item: [
        {
          name: "Health",
          request: {
            method: "GET",
            auth: { type: "noauth" },
            url: "https://shop.example.com/health",
          },
          event: [
            {
              listen: "test",
              script: {
                exec: [
                  "pm.test('up', () => { pm.response.to.have.status(202); });",
                  "pm.test('own', () => { checkIt(); });",
                ],
              },
            },
          ],
        },
      ],
    };
    await dialog.getByPlaceholder(SOURCE).fill(JSON.stringify(withChecks));
    await expect(dialog.getByTestId("postman-checks")).toContainText(
      "1 request, 2 checks: 1 converted, 1 kept as comments above the test"
    );
    await dialog.getByPlaceholder(SOURCE).fill(JSON.stringify(COLLECTION));
    await expect(dialog.getByTestId("postman-checks")).toHaveCount(0);
  });

  test("IMP-14 a host that is still a variable is asked for once, for all its requests", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    await dialog.getByPlaceholder(SOURCE).fill(JSON.stringify(COLLECTION));
    await dialog.getByText("Health", { exact: true }).click();
    await dialog.getByRole("button", { name: "Import Selected (2)" }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/batch-editor$/);
    await expect(page.getByRole("list", { name: "Requests" }).getByRole("listitem")).toHaveCount(2);

    const bar = page.getByRole("toolbar", { name: "Suite" });
    await bar.getByRole("button", { name: /^Environments/ }).click();
    const table = page.getByRole("dialog");
    await expect(table.getByText("Host of 2 requests")).toBeVisible();
    await expect(table.getByRole("checkbox", { name: /^BASE_URL has no default/ })).toBeChecked();
    const host = table.getByLabel("BASE_URL in default", { exact: true });
    await expect(host).toHaveAttribute("placeholder", "has to be set");
    await host.fill("https://qa.example.com");
    await host.press("Enter");
    await expect(host).toHaveValue("https://qa.example.com");
  });

  test("IMP-16 requests to one host are told apart by their whole address", async ({
    mockPage: page,
  }) => {
    const dialog = await openImport(page);
    const url = (path: string) => `https://shop.example.com/api/v2/customers/orders/${path}`;
    await dialog.getByPlaceholder(SOURCE).fill(
      JSON.stringify({
        info: {
          name: "Shop",
          schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
        item: ["returns", "invoices"].map((path) => ({
          name: "Read",
          request: { method: "GET", url: url(path) },
        })),
      })
    );
    for (const path of ["returns", "invoices"]) {
      const address = dialog.getByText(url(path), { exact: true });
      await expect(address).toBeVisible();
      expect(await address.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
  });
});
