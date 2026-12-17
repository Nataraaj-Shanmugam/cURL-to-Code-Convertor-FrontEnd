import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import BatchCodeGenerationDialog from "@/components/features/curl/BatchCodeGenerationDialog";
import type { BatchItem } from "@/types/batch";
import type { ParsedCurl } from "@/types/curl";

const makeItem = (id: string, endpoint: string, extra: Partial<ParsedCurl> = {}): BatchItem => ({
  id,
  originalCurl: `curl https://api.example.com${endpoint}`,
  parsed: { method: "GET", base_url: "https://api.example.com", endpoint, ...extra },
  config: {
    option: "full",
    className: "BatchApiTest",
    methodName: `testGet_${id}`,
    assertionRequired: true,
    statusCode: "200",
    loggingRequired: true,
    needPojo: false,
  },
  name: `GET ${endpoint}`,
});

/** Generates the batch in the browser and returns the combined class as shown. */
async function generate(items: BatchItem[]) {
  const user = userEvent.setup();
  renderWithProviders(<BatchCodeGenerationDialog open onOpenChange={vi.fn()} items={items} />);
  await user.click(screen.getByRole("button", { name: "Generate All" }));
  // The result is syntax-highlighted (one element per token), so read the whole code panel.
  const panel = await screen.findByRole("tabpanel");
  await waitFor(() => expect(panel).toHaveTextContent(/public class BatchApiTest/));
  return panel.textContent ?? "";
}

describe("BatchCodeGenerationDialog relaxed HTTPS", () => {
  it("adds relaxed validation only to the request whose cURL had -k/--insecure", async () => {
    const code = await generate([
      makeItem("1", "/secure"),
      makeItem("2", "/self-signed", { ssl_config: { basic: { insecure: true } } }),
      makeItem("3", "/also-secure"),
    ]);

    const methods = code.split("@Test").slice(1);
    expect(methods).toHaveLength(3);
    expect(methods[0]).not.toContain("relaxedHTTPSValidation");
    expect(methods[1]).toContain("given().relaxedHTTPSValidation()");
    expect(methods[2]).not.toContain("relaxedHTTPSValidation");
  });

  it("never relaxes TLS for the whole class and needs no shared setup", async () => {
    const code = await generate([makeItem("1", "/a"), makeItem("2", "/b")]);

    expect(code).not.toContain("useRelaxedHTTPSValidation");
    expect(code).not.toContain("relaxedHTTPSValidation");
    expect(code).not.toContain("@BeforeClass");
  });

  it("also honours -k that the editor recorded under flags", async () => {
    const code = await generate([makeItem("1", "/a", { flags: { insecure: true } })]);

    expect(code).toContain("given().relaxedHTTPSValidation()");
  });

  it("emits each method once, with unique suggested names", async () => {
    const code = await generate([makeItem("1", "/users"), makeItem("2", "/users")]);

    expect(code.match(/public void testGet_users\(\)/g)).toHaveLength(1);
    expect(code.match(/public void testGet_users_2\(\)/g)).toHaveLength(1);
  });
});

describe("BatchCodeGenerationDialog base URI", () => {
  it("points each request at its own host instead of localhost", async () => {
    const code = await generate([
      makeItem("1", "/a"),
      makeItem("2", "/b", { base_url: "https://other.example.org" }),
    ]);

    const methods = code.split("@Test").slice(1);
    expect(methods[0]).toContain('given().baseUri("https://api.example.com")');
    expect(methods[1]).toContain('given().baseUri("https://other.example.org")');
  });

  it("keeps the base URI alongside relaxed HTTPS", async () => {
    const code = await generate([
      makeItem("1", "/a", { ssl_config: { basic: { insecure: true } } }),
    ]);

    expect(code).toContain('given().relaxedHTTPSValidation().baseUri("https://api.example.com")');
  });
});
