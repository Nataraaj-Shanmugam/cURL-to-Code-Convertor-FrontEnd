import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import HeroStack3D from "@/components/features/home/HeroStack3D";
import Showcase3D from "@/components/features/home/Showcase3D";
import { TARGET_SNIPPETS } from "@/components/features/home/targetSnippets";
import HowItWorks3D from "@/components/features/home/HowItWorks3D";
import { Copy, Eye, Settings, Download } from "lucide-react";

describe("Home pictures", () => {
  it("hero: lights the three steps in turn and runs the test panel through all five targets", () => {
    const { container } = render(<HeroStack3D />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");

    const steps = container.querySelectorAll(".animate-cycle-3");
    // Three panel glows and three step labels, each set its slot.
    expect(steps).toHaveLength(6);
    const targets = container.querySelectorAll(".animate-cycle-5");
    // Five lit tabs and five code snippets.
    expect(targets).toHaveLength(TARGET_SNIPPETS.length * 2);
    const slots = [...targets].map((el) => (el as HTMLElement).style.getPropertyValue("--i"));
    expect(new Set(slots)).toEqual(new Set(["0", "1", "2", "3", "4"]));
    for (const { code } of TARGET_SNIPPETS) {
      expect(container.textContent).toContain(code.split("\n")[0]);
    }
    // With reduced motion only the first step and first target stay lit.
    expect(container.querySelectorAll(".cycle-first")).toHaveLength(4);
  });

  it("five languages: every name is shown at once, and the lit card moves down the stack", () => {
    const { getByText } = render(<Showcase3D />);
    const tile = getByText("Five languages").closest("li")!;
    const stack = tile.querySelector("ol")!;
    const cards = stack.querySelectorAll(":scope > li");
    expect([...cards].map((c) => c.firstChild?.textContent)).toEqual([
      "REST Assured",
      "Java HttpClient",
      "Playwright TS",
      "Playwright Java",
      "pytest",
    ]);
    expect(stack.querySelectorAll(".animate-cycle-5")).toHaveLength(5);
    expect(stack.querySelectorAll(".cycle-first")).toHaveLength(1);
  });

  it("one-click download: a Download All button over a .zip whose files check in one by one", () => {
    const { getByText } = render(<Showcase3D />);
    const tile = getByText("One-click download").closest("li")!;
    expect(tile).toHaveTextContent("Download All");
    expect(tile).toHaveTextContent("api-tests.zip");
    const rows = tile.querySelectorAll(".animate-zip-file");
    expect([...rows].map((r) => r.textContent)).toEqual([
      "ApiTest.java",
      "pom.xml",
      "testng.xml",
      ".env.example",
    ]);
    expect(tile.querySelector(".animate-zip-fill")).not.toBeNull();
    // The picture is decorative.
    expect(tile.querySelector('[aria-hidden="true"]')).toContainElement(rows[0] as HTMLElement);
  });

  it("how it works: four readable step tiles on a staircase, with a glow that walks up them", () => {
    const steps = [
      { icon: Copy, text: "Paste", detail: "From anywhere" },
      { icon: Eye, text: "Review", detail: "Edit visually" },
      { icon: Settings, text: "Configure", detail: "Pick options" },
      { icon: Download, text: "Export", detail: "Copy or download" },
    ];
    const { container, getByRole, getAllByRole } = render(<HowItWorks3D steps={steps} labelledBy="hiw" />);
    const list = getByRole("list");
    const items = getAllByRole("listitem");
    expect(items).toHaveLength(4);
    // The step text is real text, not hidden: headings in order with their detail lines and step numbers.
    expect(getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Paste",
      "Review",
      "Configure",
      "Export",
    ]);
    expect(items.map((li) => li.textContent)).toEqual([
      "Step 1PasteFrom anywhere",
      "Step 2ReviewEdit visually",
      "Step 3ConfigurePick options",
      "Step 4ExportCopy or download",
    ]);
    // Each tile is one stair higher: its slot drives both the rise and the glow's turn.
    expect(items.map((li) => li.style.getPropertyValue("--i"))).toEqual(["0", "1", "2", "3"]);
    const glows = container.querySelectorAll(".animate-cycle-4");
    expect(glows).toHaveLength(4);
    glows.forEach((g) => expect(g).toHaveAttribute("aria-hidden", "true"));
    // Reduced motion keeps only the first tile lit.
    expect(container.querySelectorAll(".cycle-first")).toHaveLength(1);
    expect(items[0]!.querySelector(".cycle-first")).not.toBeNull();
    // An arrow between tiles, none after the last.
    expect(list.querySelectorAll("li > svg[aria-hidden='true']")).toHaveLength(3);
  });
});
