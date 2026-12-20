import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import HeroStack3D from "@/components/features/home/HeroStack3D";
import Showcase3D from "@/components/features/home/Showcase3D";
import { TARGET_SNIPPETS } from "@/components/features/home/targetSnippets";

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
});
