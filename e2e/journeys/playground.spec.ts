import { test, expect } from "../fixtures";
import {
  FAKE_TOKEN,
  downloadFrom,
  filesInZip,
  openEditor,
  sectionButton,
} from "./helpers";

/** What a user can paste (PLY-xx and CMD-xx in docs/testing/e2e-journeys.md). */

test.describe("Playground journeys", () => {
  test("PLY-11 several commands pasted into one box become one request each, a broken one apart", async ({
    mockPage: page,
  }) => {
    await page.goto("/playground");
    await page.getByRole("textbox", { name: "cURL command" }).fill(
      [
        "curl 'https://api.example.com/users' \\",
        "  -H 'accept: application/json' ;",
        "curl 'https://api.example.com/broken",
        "curl -X DELETE 'https://api.example.com/users/7'",
      ].join("\n")
    );
    await expect(page.getByTestId("line-count")).toHaveText("3 commands");
    await page.getByRole("button", { name: "Parse All (3)" }).click();
    await expect(page).toHaveURL(/\/batch-editor$/);
    const requests = page.getByRole("list", { name: "Requests" }).getByRole("listitem");
    await expect(requests).toHaveCount(2);
    await expect(requests.nth(1)).toContainText("/users/7");
    await expect(page.getByTestId("parse-failure")).toContainText(
      "Command 2: A single quote (') after curl is opened but never closed."
    );
  });

  test("PLY-12 going back from the editor finds the command still in its box", async ({
    mockPage: page,
  }) => {
    const command = "curl https://api.example.com/users -H 'x: 1'";
    await openEditor(page, command);
    await page.getByRole("button", { name: /← Back/ }).click();
    await expect(page).toHaveURL(/\/playground$/);
    await expect(page.getByRole("textbox", { name: "cURL command" })).toHaveValue(command);
    await page.getByRole("button", { name: "Parse cURL" }).click();
    await expect(page).toHaveURL(/\/editor$/);
  });

  test("PLY-13 a command that is not curl, or lacks a quote, is turned away with what to do", async ({
    mockPage: page,
  }) => {
    await page.goto("/playground");
    const box = page.getByRole("textbox", { name: "cURL command" });
    await box.fill("wget https://api.example.com/users");
    await page.getByRole("button", { name: "Parse cURL" }).click();
    await expect(page.getByRole("alert")).toContainText('This starts with "wget", not curl.');
    await box.fill('curl https://api.example.com/users \\\n  -H "Accept: application/json');
    await page.getByRole("button", { name: "Parse cURL" }).click();
    await expect(page.getByRole("alert")).toContainText(
      'A double quote (") on line 2 after -H is opened but never closed.'
    );
  });

  test("PLY-10 with every box holding typed text, Examples reopens the list and a pick adds a new command", async ({
    mockPage: page,
  }) => {
    await page.goto("/playground");
    const typed = 'curl "https://api.example.com/mine"';
    await page.getByRole("textbox", { name: "cURL command" }).fill(typed);
    await expect(page.getByText("Start from an example")).toHaveCount(0);

    const examples = page.getByRole("button", { name: "Examples", exact: true });
    await examples.click();
    await expect(examples).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: /Remove an item$/ }).click();

    await expect(page.getByRole("textbox")).toHaveCount(2);
    await expect(page.getByRole("textbox", { name: "cURL command 1" })).toHaveValue(typed);
    await expect(page.getByRole("textbox", { name: "cURL command 2" })).toHaveValue(
      /curl -X DELETE/
    );
  });
});

test.describe("Commands the editor understands", () => {
  test("CMD-01 a bash command over several lines, as copied from Chrome", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      [
        "curl 'https://api.example.com/orders/42?expand=items&lang=en' \\",
        "  -X 'PATCH' \\",
        "  -H 'accept: application/json' \\",
        "  -H 'content-type: application/json' \\",
        "  -b 'sid=fake-session-1' \\",
        `  --data-raw $'{"note":"it\\'s fine","qty":2}' \\`,
        "  --compressed",
      ].join("\n")
    );
    await expect(page.getByRole("button", { name: /^Request Details/ })).toContainText("PATCH");
    await expect(page.getByText("/orders/42", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("expand", { exact: true }).first()).toBeVisible();
    await expect(page.getByText('"it\'s fine"').first()).toBeVisible();
    await expect(sectionButton(page, "Cookies")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("fake-session-1");
  });

  test("CMD-02 a Windows cmd command, as copied from Chrome", async ({ mockPage: page }) => {
    await openEditor(
      page,
      [
        'curl ^"https://api.example.com/users^" ^',
        '  -H ^"accept: */*^" ^',
        '  -H ^"content-type: application/json^" ^',
        '  --data-raw ^"^{^\\^"name^\\^":^\\^"John^\\^"^}^"',
      ].join("\n")
    );
    await expect(page.getByRole("button", { name: /^Request Details/ })).toContainText("POST");
    await expect(page.getByText("https://api.example.com", { exact: true }).first()).toBeVisible();
    await expect(page.getByText('"John"').first()).toBeVisible();
  });

  test("CMD-03 a PowerShell command, as copied from Chrome", async ({ mockPage: page }) => {
    await openEditor(
      page,
      [
        'Invoke-WebRequest -UseBasicParsing -Uri "https://api.example.com/users" `',
        '-Method "PUT" `',
        "-Headers @{",
        '  "accept"="*/*"',
        '  "x-trace"="abc"',
        "} `",
        '-ContentType "application/json" `',
        '-Body "{`"name`":`"John`"}"',
      ].join("\n")
    );
    await expect(page.getByRole("button", { name: /^Request Details/ })).toContainText("PUT");
    await expect(page.getByText("x-trace", { exact: true }).first()).toBeVisible();
    await expect(page.getByText('"John"').first()).toBeVisible();
  });

  test("CMD-04 a user name and password (-u) become Authentication, hidden until revealed", async ({
    mockPage: page,
  }) => {
    await openEditor(page, 'curl -u "demo:fake-pass-77" https://api.example.com/me');
    await expect(sectionButton(page, "Auth Configuration")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("fake-pass-77");
    await page.getByRole("button", { name: "Reveal value of Password" }).click();
    await expect(page.locator("body")).toContainText("fake-pass-77");
    await page.getByRole("button", { name: "Reveal value of User" }).click();
    await expect(page.getByText("demo", { exact: true }).first()).toBeVisible();
  });

  test("CMD-05 network options (-k, -L, -x, -A, -e, timeouts) show under plain names", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      'curl -k -L -x http://puser:fake-proxy-pass@proxy.example.com:8080 -A "MyAgent/1.0" -e "https://ref.example.com" --connect-timeout 5 --max-time 30 https://api.example.com/slow'
    );
    for (const label of [
      "Skip certificate check",
      "Follow redirects",
      "User agent",
      "Referer",
      "Connect timeout (s)",
      "Maximum time (s)",
    ])
      await expect(page.getByText(label, { exact: true }).first(), label).toBeVisible();
    await expect(page.getByText("proxy.example.com", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("8080", { exact: true }).first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText("fake-proxy-pass");
  });

  test("CMD-06 form fields and a file (-F) show in the editor and reach the code", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      'curl -X POST https://api.example.com/upload -F "file=@document.pdf" -F "category=documents"'
    );
    await expect(sectionButton(page, "Form Data")).toBeVisible();
    await expect(page.getByText("category", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("document.pdf", { exact: true }).first()).toBeVisible();
    const code = page.getByRole("region", { name: "Live code" }).getByRole("tabpanel");
    await expect(code).toContainText('request.multiPart("category", "documents");');
    await expect(code).toContainText('request.multiPart("file", new File("document.pdf"));');
  });

  test("CMD-07 -G turns -d values into query parameters of a GET", async ({ mockPage: page }) => {
    await openEditor(page, 'curl -G https://api.example.com/search -d "q=shoes" -d "page=2"');
    await expect(page.getByRole("button", { name: /^Request Details/ })).toContainText("GET");
    await expect(sectionButton(page, "Query Parameters")).toBeVisible();
    await expect(page.getByText("shoes", { exact: true }).first()).toBeVisible();
    await expect(sectionButton(page, "Request Body")).toHaveCount(0);
  });

  test("CMD-08 path parameters (:id and {id}) become variables to fill in", async ({
    mockPage: page,
  }) => {
    await openEditor(page, "curl https://api.example.com/users/:userId/orders/{orderId}");
    await expect(page.getByRole("button", { name: /^Path Parameters/ })).toBeVisible();
    const live = page.getByRole("region", { name: "Live code" });
    await live.getByLabel("Language & framework").selectOption("python-pytest");
    await expect(live.getByRole("tabpanel")).toContainText('user_id = "userIdValue"');
    await expect(live.getByRole("tabpanel")).toContainText('order_id = "orderIdValue"');
  });

  test("CMD-09 an XML body and a plain text body are shown as text and sent as they are", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      "curl -X POST https://api.example.com/x -H \"Content-Type: application/xml\" -d '<user><name>Jane</name></user>'"
    );
    await expect(sectionButton(page, "Request Body")).toBeVisible();
    await expect(page.getByText("<user><name>Jane</name></user>").first()).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Live code" }).getByRole("tabpanel")
    ).toContainText("<user><name>Jane</name></user>");
  });

  test("CMD-10 options the app does not support are named in the editor", async ({
    mockPage: page,
  }) => {
    await openEditor(page, "curl --hsts cache.txt https://api.example.com/up");
    await expect(page.getByText(/Unsupported\/unknown flags ignored: --hsts/)).toBeVisible();
  });

  test("CMD-11 a number with more digits than JavaScript keeps reaches the code unchanged", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      `curl --json '{"id":12345678901234567890,"ok":true}' https://api.example.com/big`
    );
    const live = page.getByRole("region", { name: "Live code" });
    await live.getByLabel("Language & framework").selectOption("python-pytest");
    await expect(live.getByRole("tabpanel")).toContainText('"id": 12345678901234567890');
  });

  test("CMD-12 a HEAD request (-I) is kept as HEAD", async ({ mockPage: page }) => {
    await openEditor(
      page,
      `curl -I https://api.example.com/health -H "Authorization: Bearer ${FAKE_TOKEN}"`
    );
    await expect(page.getByRole("button", { name: /^Request Details/ })).toContainText("HEAD");
    await expect(
      page.getByRole("region", { name: "Live code" }).getByRole("tabpanel")
    ).toContainText('request.head("/health")');
  });

  test("CMD-13 a text form field written with --form-string is kept", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      'curl https://api.example.com/upload -F "category=documents" --form-string "handle=@demo"'
    );
    await expect(page.getByText("handle", { exact: true }).first()).toBeVisible({ timeout: 3_000 });
    await expect(
      page.getByRole("region", { name: "Live code" }).getByRole("tabpanel")
    ).toContainText('request.multiPart("handle", "@demo");');
  });

  test("CMD-14 a client certificate reaches the code, or the user is told it was left out", async ({
    mockPage: page,
  }) => {
    await openEditor(
      page,
      "curl --cert client.pem --key client.key https://api.example.com/secure"
    );
    await expect(page.getByLabel("Certificate", { exact: true })).toHaveValue("client.pem");
    await expect(page.getByLabel("Private key")).toHaveValue("client.key");
    await page.getByRole("button", { name: "Generate Code", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Generate Code", exact: true }).click();
    await expect(dialog.getByText("Generated project")).toBeVisible();
    const zip = await downloadFrom(
      page,
      dialog.getByRole("button", { name: /Download All/ })
    );
    const files = await filesInZip(zip);
    expect([...files.values()].join("\n")).toContain('setting("CLIENT_CERT", "client.p12")');
  });
});
