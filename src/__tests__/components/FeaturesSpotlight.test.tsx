import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, within } from "@testing-library/react";
import FeaturesSpotlight, { SPOTLIGHT_MS } from "@/components/features/home/FeaturesSpotlight";
import { FEATURE_ITEMS } from "@/components/features/home/featureItems";

const renderSpotlight = () =>
  render(
    <>
      <h2 id="pf">Powerful Features</h2>
      <FeaturesSpotlight labelledBy="pf" />
    </>
  );

// Every line stays in the panel to hold its height; only the current one is shown and read out.
const shownLine = (panel: HTMLElement) => {
  const shown = [...panel.querySelectorAll("p")].filter(
    (p) => p.getAttribute("aria-hidden") !== "true" && !p.classList.contains("invisible")
  );
  expect(shown).toHaveLength(1);
  return shown[0]!.textContent;
};

const selected = (container: HTMLElement) =>
  container.querySelector('[role="tab"][aria-selected="true"]')?.textContent;

describe("Powerful Features spotlight", () => {
  it("lists every feature as a tab and shows the picked one's line in the panel, with its picture hidden", () => {
    const { getByRole, container } = renderSpotlight();
    const list = getByRole("tablist", { name: "Powerful Features" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(FEATURE_ITEMS.map((f) => f.title));
    // Only the picked tab is in the Tab order.
    expect(tabs.map((t) => t.tabIndex)).toEqual(FEATURE_ITEMS.map((_, i) => (i === 0 ? 0 : -1)));
    const panel = getByRole("tabpanel");
    expect(panel).toHaveAttribute("aria-labelledby", tabs[0]!.id);
    expect(tabs[0]).toHaveAttribute("aria-controls", panel.id);
    expect(shownLine(panel)).toBe(FEATURE_ITEMS[0]!.line);
    // All seven lines share one grid cell, so the panel's height doesn't change from feature to feature.
    const lines = [...panel.querySelectorAll("p")];
    expect(lines.map((p) => p.textContent)).toEqual(FEATURE_ITEMS.map((f) => f.line));
    lines.forEach((p) => expect(p.className).toContain("[grid-area:1/1]"));
    // The panel can take focus, as its first content isn't focusable.
    expect(panel).toHaveAttribute("tabindex", "0");
    expect(list).not.toHaveAttribute("aria-orientation");
    // The tilted window is decorative and stands in 3D.
    const window3d = panel.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(window3d.textContent).toContain("curl -X POST https://shop.test/users");
    expect(window3d.innerHTML).toContain("preserve-3d");
    expect(selected(container)).toBe("Smart parsing");
  });

  it("every feature has a picture of it at work", () => {
    const { getByRole } = renderSpotlight();
    const tabs = within(getByRole("tablist")).getAllByRole("tab");
    const expected = [
      "/users",
      "System.getenv",
      "order-42",
      "Chennai",
      ".statusCode(201)",
      "@Data @Builder",
      "requirements.txt",
    ];
    tabs.forEach((tab, i) => {
      fireEvent.click(tab);
      const panel = getByRole("tabpanel");
      expect(shownLine(panel)).toBe(FEATURE_ITEMS[i]!.line);
      expect(panel.querySelector('[aria-hidden="true"]')!.textContent).toContain(expected[i]);
    });
  });

  it("moves with the arrow keys, Home and End, keeping focus on the picked tab; modifier keys are left alone", () => {
    const { getByRole, container } = renderSpotlight();
    const list = getByRole("tablist");
    const tabs = within(list).getAllByRole("tab");
    tabs[0]!.focus();
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(selected(container)).toBe("Secrets kept out");
    expect(document.activeElement).toBe(tabs[1]);
    fireEvent.keyDown(list, { key: "ArrowLeft" });
    fireEvent.keyDown(list, { key: "ArrowUp" });
    // Wraps from the first to the last.
    expect(selected(container)).toBe("Build files included");
    fireEvent.keyDown(list, { key: "Home" });
    expect(selected(container)).toBe("Smart parsing");
    fireEvent.keyDown(list, { key: "End" });
    expect(document.activeElement).toBe(tabs[6]);
    fireEvent.keyDown(list, { key: "ArrowRight", altKey: true });
    fireEvent.keyDown(list, { key: "Enter" });
    expect(selected(container)).toBe("Build files included");
  });

  it("moves on by itself, and holds for Pause, a pick, a resting mouse or keyboard focus, not a tap", () => {
    vi.useFakeTimers();
    const matches = Element.prototype.matches;
    let focusVisible = true;
    Element.prototype.matches = function (this: Element, sel: string) {
      return sel === ":focus-visible" ? focusVisible : matches.call(this, sel);
    };
    try {
      const { container, getByRole } = renderSpotlight();
      const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms));
      tick(SPOTLIGHT_MS + 50);
      expect(selected(container)).toBe("Secrets kept out");

      // Pause and play.
      fireEvent.click(getByRole("button", { name: "Stop moving through the features" }));
      tick(SPOTLIGHT_MS * 3);
      expect(selected(container)).toBe("Secrets kept out");
      fireEvent.click(getByRole("button", { name: "Move through the features automatically" }));
      tick(SPOTLIGHT_MS + 50);
      expect(selected(container)).toBe("Visual editor");

      // A resting mouse on the list or the window holds it; a touch doesn't.
      const list = getByRole("tablist");
      const stage = getByRole("tabpanel").firstElementChild as HTMLElement;
      fireEvent.pointerEnter(list, { pointerType: "touch" });
      tick(SPOTLIGHT_MS + 50);
      expect(selected(container)).toBe("JSON body editor");
      fireEvent.pointerEnter(stage, { pointerType: "mouse" });
      tick(SPOTLIGHT_MS * 3);
      expect(selected(container)).toBe("JSON body editor");
      fireEvent.pointerLeave(stage, { pointerType: "mouse" });
      fireEvent.pointerMove(list, { pointerType: "mouse" });
      tick(SPOTLIGHT_MS * 3);
      expect(selected(container)).toBe("JSON body editor");
      fireEvent.pointerLeave(list, { pointerType: "mouse" });
      tick(SPOTLIGHT_MS + 50);
      expect(selected(container)).toBe("Ready-to-run tests");

      // Keyboard focus holds it; focus from a click or tap doesn't.
      const tab = container.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement;
      focusVisible = false;
      fireEvent.focus(tab);
      tick(SPOTLIGHT_MS + 50);
      expect(selected(container)).toBe("Class or method, with POJOs");
      focusVisible = true;
      fireEvent.focus(tab);
      tick(SPOTLIGHT_MS * 3);
      expect(selected(container)).toBe("Class or method, with POJOs");
      fireEvent.blur(tab, { relatedTarget: document.body });
      tick(SPOTLIGHT_MS + 50);
      expect(selected(container)).toBe("Build files included");

      // Picking a feature holds it there until Play.
      fireEvent.click(within(list).getByRole("tab", { name: "Visual editor" }));
      tick(SPOTLIGHT_MS * 3);
      expect(selected(container)).toBe("Visual editor");
      fireEvent.click(getByRole("button", { name: "Move through the features automatically" }));
      tick(SPOTLIGHT_MS + 50);
      expect(selected(container)).toBe("JSON body editor");
    } finally {
      Element.prototype.matches = matches;
      vi.useRealTimers();
    }
  });

  it("doesn't move by itself, and offers no Pause, when the reader asks for less motion", () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q.includes("reduce"),
      media: q,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    vi.useFakeTimers();
    try {
      const { container, queryByRole } = renderSpotlight();
      act(() => vi.advanceTimersByTime(SPOTLIGHT_MS * 4));
      expect(selected(container)).toBe("Smart parsing");
      expect(queryByRole("button", { name: /through the features/ })).toBeNull();
    } finally {
      vi.useRealTimers();
      window.matchMedia = original;
    }
  });
});
