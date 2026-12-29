import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ParsedCurlEditor from "@/components/features/curl/ParsedCurlEditor";
import { parseCurl } from "@/lib/curl/parser";
import { render } from "../test-utils";

const PW = ["pw", "123"].join("-");
const parsed = parseCurl(
  `curl -k -L --max-redirs 3 -x http://user:${PW}@proxy.local:3128 --noproxy localhost --connect-timeout 5 -b 'theme=dark' https://api.example.com/x`
);
const pageText = () => document.body.textContent ?? "";

describe("editor labels in plain words", () => {
  const user = userEvent.setup();

  it("names request fields and settings in plain words, one row per setting", () => {
    render(<ParsedCurlEditor initialData={parsed} />);
    expect(screen.getByText("Base URL")).toBeInTheDocument();
    expect(screen.queryByText("base_url")).not.toBeInTheDocument();
    expect(screen.getByText("Follow redirects")).toBeInTheDocument();
    expect(screen.queryByText("follow_redirects")).not.toBeInTheDocument();
    expect(screen.getByText("Maximum redirects")).toBeInTheDocument();
    expect(screen.getByText("No proxy for")).toBeInTheDocument();
    expect(screen.getByText("Connect timeout (s)")).toBeInTheDocument();
    // The nested group is opened, not shown as JSON.
    expect(pageText()).not.toContain('"basic"');
    // Base URL is still required: nothing to tick or delete.
    expect(screen.getAllByText("Required").length).toBeGreaterThan(0);
    expect(screen.queryByRole("checkbox", { name: "Select Base URL for deletion" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete Base URL" })).toBeNull();
  });

  it("shows curl's location switch once, as Follow redirects", () => {
    render(<ParsedCurlEditor initialData={parsed} />);
    expect(screen.getAllByText("Follow redirects")).toHaveLength(1);
  });

  it("shows SSL switches as plain chips that can be removed", async () => {
    render(<ParsedCurlEditor initialData={parsed} />);
    expect(screen.getByText("Skip certificate check")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete flag Skip certificate check" }));
    expect(screen.queryByText("Skip certificate check")).not.toBeInTheDocument();
  });

  it("keeps the user's own names as typed", () => {
    render(<ParsedCurlEditor initialData={parsed} />);
    expect(screen.getByText("theme")).toBeInTheDocument();
    // theme=dark is a setting, not a secret.
    expect(screen.getByText("dark")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reveal value of theme" })).not.toBeInTheDocument();
  });

  it("shows the proxy as host and port with the password hidden, and says why", async () => {
    render(<ParsedCurlEditor initialData={parsed} />);
    expect(pageText()).not.toContain(PW);
    expect(screen.getByText("proxy.local")).toBeInTheDocument();
    expect(screen.getByText("3128")).toBeInTheDocument();
    expect(screen.getByText("Hidden: the address holds a password or key")).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Reveal value of Proxy" });
    expect(toggle).toHaveAttribute(
      "title",
      expect.stringContaining("hidden because the address holds a password or key")
    );
    await user.click(toggle);
    expect(pageText()).toContain(`user:${PW}`);
  });

  it("edits the proxy through host and port fields", async () => {
    render(<ParsedCurlEditor initialData={parsed} />);
    await user.click(screen.getByRole("button", { name: "Edit Proxy" }));
    const host = screen.getByLabelText("Host");
    await user.clear(host);
    await user.type(host, "other.local");
    const port = screen.getByLabelText("Port");
    await user.clear(port);
    await user.type(port, "80a80");
    expect(screen.getByLabelText(/Sign-in/)).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Save Proxy" }));
    const row = screen.getByText("other.local").closest("dl")!;
    expect(within(row).getByText("8080")).toBeInTheDocument();
    expect(pageText()).not.toContain(PW);
  });

  it("shows curl's default port when the address has none", () => {
    render(
      <ParsedCurlEditor
        initialData={{ ...parsed, proxy_config: { basic: { proxy: "socks5://proxy.local" } } }}
      />
    );
    expect(screen.getByText("1080 (curl's default)")).toBeInTheDocument();
    expect(screen.getByText("socks5")).toBeInTheDocument();
  });
});
