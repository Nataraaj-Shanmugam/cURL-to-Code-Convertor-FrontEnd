import { describe, it, expect } from "vitest";
import { render, within } from "@testing-library/react";
import HeroStack3D from "@/components/features/home/HeroStack3D";
import Showcase3D from "@/components/features/home/Showcase3D";
import { TARGET_SNIPPETS } from "@/components/features/home/targetSnippets";
import HowItWorks, { HOW_IT_WORKS_STEPS } from "@/components/features/home/HowItWorks";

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
  it("how it works: one request carried through four steps, each with a picture of that step", () => {
    const { getByRole, getAllByRole } = render(
      <>
        <h2 id="hiw">How It Works</h2>
        <HowItWorks labelledBy="hiw" />
      </>
    );
    const list = getByRole("list", { name: "How It Works" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(
      HOW_IT_WORKS_STEPS.map((s) => s.text)
    );
    // Each step has a numbered badge, its line, and one named picture of what that step looks like.
    items.forEach((li, i) => {
      expect(within(li).getByTestId("step-number").textContent).toBe(String(i + 1));
      expect(li.textContent).toContain(HOW_IT_WORKS_STEPS[i]!.detail);
      const pictures = within(li).getAllByRole("img");
      expect(pictures).toHaveLength(1);
      expect(pictures[0]!.getAttribute("aria-label")).toMatch(/^Example: /);
    });
    // The same request runs through every picture: posted to /users, with John in the body, ending in 201.
    const [paste, review, configure, exportStep] = items.map((li) => li.textContent ?? "");
    expect(paste).toContain("https://api.shop.dev/users");
    expect(paste).toContain('{"name":"John"}');
    expect(review).toContain("POST");
    expect(review).toContain("/users");
    expect(review).toContain("John");
    expect(configure).toContain("CreateUserTest");
    expect(exportStep).toContain("CreateUserTest.java");
    expect(exportStep).toContain('.post("/users")');
    expect(exportStep).toContain(".statusCode(201)");
    // Calm: no looping animation, only the reveal; arrows between steps (not after the last) are decorative.
    expect(list.className).toContain("reveal-stagger");
    expect(list.querySelector('[class*="animate-"]')).toBeNull();
    expect(list.querySelectorAll("li > svg[aria-hidden='true']")).toHaveLength(3);
  });
});
