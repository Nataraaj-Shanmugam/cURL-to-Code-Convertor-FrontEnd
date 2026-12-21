import { describe, it, expect } from "vitest";
import { screen, within } from "@testing-library/react";
import Docs from "@/pages/Docs";
import { TARGETS } from "@/lib/codegen/targets/info";
import { GITHUB_URL } from "@/constants/links";
import { renderWithProviders } from "../test-utils";

const renderDocs = () =>
  renderWithProviders(<Docs />, { routerProps: { initialEntries: ["/docs"] } });

describe("Docs page (/docs)", () => {
  it("has one h1 and a contents list whose links all reach a section", () => {
    renderDocs();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Documentation" })).toBeInTheDocument();

    const contents = within(screen.getByRole("navigation", { name: /On this page/i }));
    const links = contents.getAllByRole("link");
    expect(links.length).toBeGreaterThanOrEqual(8);
    for (const link of links) {
      const id = link.getAttribute("href")!.slice(1);
      const section = document.getElementById(id);
      expect(section, id).not.toBeNull();
      expect(within(section!).getByRole("heading", { level: 2 })).toHaveTextContent(
        link.textContent!
      );
    }
  });

  it("marks one contents link as the section being read", () => {
    renderDocs();
    const contents = within(screen.getByRole("navigation", { name: /On this page/i }));
    const current = contents
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "location");
    expect(current).toHaveLength(1);
  });

  it("lists every target with how to run it", () => {
    renderDocs();
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(TARGETS.length);
    TARGETS.forEach((target, i) => {
      expect(rows[i]).toHaveTextContent(target.label);
      expect(rows[i]).toHaveTextContent(target.description);
      expect(rows[i].lastElementChild?.textContent).toMatch(/mvn test|playwright test|pytest/);
    });
  });

  it("links to the Playground and Feedback inside the app, and to GitHub in a new tab", () => {
    renderDocs();
    expect(screen.getByRole("link", { name: "Playground" })).toHaveAttribute("href", "/playground");
    expect(screen.getByRole("link", { name: "Feedback" })).toHaveAttribute("href", "/feedback");
    const github = screen.getAllByRole("link").find((a) => a.getAttribute("href") === GITHUB_URL);
    expect(github).toHaveAttribute("target", "_blank");
    expect(github).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });
});
