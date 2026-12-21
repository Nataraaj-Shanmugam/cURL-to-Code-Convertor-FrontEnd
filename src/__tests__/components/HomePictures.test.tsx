import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, within } from "@testing-library/react";
import HeroStack3D from "@/components/features/home/HeroStack3D";
import Showcase3D from "@/components/features/home/Showcase3D";
import { TARGET_SNIPPETS } from "@/components/features/home/targetSnippets";
import { HOW_IT_WORKS_STEPS } from "@/components/features/home/HowItWorks";
import HowItWorksRing, { RING_MS } from "@/components/features/home/HowItWorksRing";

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

  it("suites stage: three stations in order, each caption readable and each picture hidden", () => {
    const { getByTestId } = render(<Showcase3D />);
    const stage = getByTestId("suites-stage");
    const list = within(stage).getByRole("list");
    // Only the three stations are list items to assistive technology; the dots between them are hidden.
    const stations = within(list).getAllByRole("listitem");
    expect(stations.map((s) => within(s).getByRole("heading", { level: 3 }).textContent)).toEqual([
      "Many APIs at once",
      "Five languages",
      "One-click download",
    ]);
    const flows = list.querySelectorAll(':scope > li[aria-hidden="true"]');
    expect(flows).toHaveLength(2);
    // Each picture's moving parts sit inside the hidden picture.
    const parts = [".animate-layer-breathe", ".animate-drum-turn", ".animate-file-drop"];
    stations.forEach((station, i) => {
      const picture = station.querySelector('[aria-hidden="true"]')!;
      const part = station.querySelector(parts[i]!) as HTMLElement;
      expect(picture).toContainElement(part);
    });
    expect(stations[2]).toHaveTextContent("mvn test or gradle test");
  });

  it("five languages: a drum with one language on each face, REST Assured at the front at rest", () => {
    const { getByText } = render(<Showcase3D />);
    const station = getByText("Five languages").closest("li")!;
    const drum = station.querySelector(".animate-drum-turn")!;
    const faces = [...drum.children] as HTMLElement[];
    expect(faces.map((f) => f.textContent)).toEqual([
      "REST Assured",
      "Java HttpClient",
      "Playwright TS",
      "Playwright Java",
      "pytest",
    ]);
    // Five faces 72 degrees apart; the drum rests at 0, so the first face is in front without animation.
    expect(faces.map((f) => f.style.transform.match(/rotateX\((-?\d+)deg\)/)?.[1])).toEqual([
      "0",
      "-72",
      "-144",
      "-216",
      "-288",
    ]);
    expect((drum as HTMLElement).style.transform).toBe("rotateX(0deg)");
  });

  it("one-click download: the project's files drop one by one into an api-tests.zip box", () => {
    const { getByText } = render(<Showcase3D />);
    const station = getByText("One-click download").closest("li")!;
    expect(station).toHaveTextContent("api-tests.zip");
    const files = [...station.querySelectorAll<HTMLElement>(".animate-file-drop")];
    expect(files.map((f) => f.textContent)).toEqual([
      "ApiTest.java",
      "pom.xml",
      "build.gradle",
      ".env.example",
    ]);
    expect(files.map((f) => f.style.getPropertyValue("--i"))).toEqual(["0", "1", "2", "3"]);
  });

  it("many APIs: request cards in layers over the sources they come from", () => {
    const { getByText } = render(<Showcase3D />);
    const station = getByText("Many APIs at once").closest("li")!;
    const cards = station.querySelectorAll(".animate-layer-breathe");
    expect(cards).toHaveLength(4);
    for (const source of ["cURL", "Postman", "OpenAPI"]) expect(station).toHaveTextContent(source);
  });

  describe("how it works ring", () => {
    const renderRing = () =>
      render(
        <>
          <h2 id="hiw">How It Works</h2>
          <HowItWorksRing labelledBy="hiw" />
        </>
      );
    const front = (container: HTMLElement) =>
      container.querySelector('li[aria-current="step"] h3')?.textContent;

    it("carries one request through four readable steps, each with a picture of that step", () => {
      const { getByRole, getAllByRole } = renderRing();
      const list = getByRole("list", { name: "How It Works" });
      const items = within(list).getAllByRole("listitem");
      expect(items).toHaveLength(4);
      expect(getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(
        HOW_IT_WORKS_STEPS.map((s) => s.text)
      );
      items.forEach((li, i) => {
        expect(li.textContent).toContain(HOW_IT_WORKS_STEPS[i]!.detail);
        const pictures = within(li).getAllByRole("img");
        expect(pictures).toHaveLength(1);
        expect(pictures[0]!.getAttribute("aria-label")).toMatch(/^Example: /);
      });
      // The same request runs through every picture: posted to /users, with John in the body, ending in 201.
      const [paste, review, configure, exportStep] = items.map((li) => li.textContent ?? "");
      expect(paste).toContain("https://shop.test/users");
      expect(paste).toContain('{"name":"John"}');
      expect(review).toContain("POST");
      expect(review).toContain("John");
      expect(configure).toContain("CreateUserTest");
      expect(exportStep).toContain('.post("/users")');
      expect(exportStep).toContain(".statusCode(201)");
    });

    it("stands the cards on a turning 3D ring, the current step at the front, each card facing the reader", () => {
      const { container, getByRole } = renderRing();
      const list = getByRole("list", { name: "How It Works" });
      expect(list.className).toContain("preserve-3d");
      const items = [...list.querySelectorAll("li")] as HTMLElement[];
      // Quarter turns apart; each card turns back by its own angle so it keeps facing the reader.
      expect(items.map((li) => li.style.transform)).toEqual(
        [0, 90, 180, 270].map(
          (a) => `rotateY(${a}deg) translateZ(var(--r)) rotateY(${-a}deg) rotateX(12deg)`
        )
      );
      expect(front(container)).toBe("Paste your cURL command");
      // Every card stays fully opaque, so its text keeps its contrast.
      items.forEach((li) => expect(li.style.opacity).toBe(""));
    });

    it("turns by hand: arrows, dots (the short way round) and the Left/Right keys", () => {
      const { container, getByRole } = renderRing();
      fireEvent.click(getByRole("button", { name: "Next step" }));
      expect(front(container)).toBe("Review & Edit");
      fireEvent.click(getByRole("button", { name: "Previous step" }));
      fireEvent.click(getByRole("button", { name: "Previous step" }));
      expect(front(container)).toBe("Export Code");
      // From step 4 to step 1 is one step forward, not three back.
      fireEvent.click(getByRole("button", { name: /^Show step 1:/ }));
      const first = container.querySelector("li") as HTMLElement;
      expect(first.style.transform).toMatch(/^rotateY\(0deg\)/);
      expect(getByRole("button", { name: /^Show step 1:/ })).toHaveAttribute(
        "aria-current",
        "step"
      );
      const dots = getByRole("button", { name: /^Show step 1:/ }).parentElement!;
      fireEvent.keyDown(dots, { key: "ArrowRight" });
      expect(front(container)).toBe("Review & Edit");
      fireEvent.keyDown(dots, { key: "ArrowLeft" });
      expect(front(container)).toBe("Paste your cURL command");
    });

    it("turns by itself while on screen, and stops for Pause, a resting mouse or keyboard focus, not a tap", () => {
      vi.useFakeTimers();
      try {
        const { container, getByRole } = renderRing();
        const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms));
        tick(RING_MS + 100);
        expect(front(container)).toBe("Review & Edit");
        // Pause and play.
        fireEvent.click(getByRole("button", { name: "Stop turning the steps" }));
        tick(RING_MS * 3);
        expect(front(container)).toBe("Review & Edit");
        fireEvent.click(getByRole("button", { name: "Turn the steps automatically" }));
        tick(RING_MS + 100);
        expect(front(container)).toBe("Configure Generation");

        // A mouse resting on the front card pauses it; a touch doesn't, nor a mouse on a card behind.
        const frontCard = () => container.querySelector('li[aria-current="step"]') as HTMLElement;
        const backCard = () =>
          [...container.querySelectorAll("li")].find((li) => !li.hasAttribute("aria-current"))!;
        fireEvent.pointerEnter(frontCard(), { pointerType: "touch" });
        tick(RING_MS + 100);
        expect(front(container)).toBe("Export Code");
        fireEvent.pointerEnter(backCard(), { pointerType: "mouse" });
        tick(RING_MS + 100);
        expect(front(container)).toBe("Paste your cURL command");
        const card = frontCard();
        fireEvent.pointerEnter(card, { pointerType: "mouse" });
        tick(RING_MS * 3);
        expect(front(container)).toBe("Paste your cURL command");
        fireEvent.pointerLeave(card, { pointerType: "mouse" });
        tick(RING_MS + 100);
        expect(front(container)).toBe("Review & Edit");

        // Whether the browser shows focus as keyboard focus (:focus-visible) is up to the test from here on.
        const matches = Element.prototype.matches;
        let focusVisible = true;
        Element.prototype.matches = function (this: Element, sel: string) {
          return sel === ":focus-visible" ? focusVisible : matches.call(this, sel);
        };
        try {
          // Keyboard focus inside pauses it, also while moving between its own buttons.
          const next = getByRole("button", { name: "Next step" });
          const prevBtn = getByRole("button", { name: "Previous step" });
          fireEvent.focus(next);
          fireEvent.blur(next, { relatedTarget: prevBtn });
          tick(RING_MS * 3);
          expect(front(container)).toBe("Review & Edit");
          fireEvent.blur(prevBtn, { relatedTarget: document.body });
          tick(RING_MS + 100);
          expect(front(container)).toBe("Configure Generation");

          // Focus from a mouse click or a tap (not :focus-visible) doesn't pause it.
          focusVisible = false;
          fireEvent.focus(next);
          tick(RING_MS + 100);
          expect(front(container)).toBe("Export Code");
          // Keyboard focus pauses it, and pressing Play clears that pause.
          focusVisible = true;
          fireEvent.focus(next);
          tick(RING_MS * 3);
          expect(front(container)).toBe("Export Code");
          fireEvent.click(getByRole("button", { name: "Stop turning the steps" }));
          fireEvent.click(getByRole("button", { name: "Turn the steps automatically" }));
          tick(RING_MS + 100);
          expect(front(container)).toBe("Paste your cURL command");
        } finally {
          Element.prototype.matches = matches;
        }
      } finally {
        vi.useRealTimers();
      }
    });

    it("turns only while at least 35% of the ring is on screen, and holds still while stepped with the keys", () => {
      let report: (ratio: number) => void = () => {};
      class RatioObserver {
        constructor(private cb: IntersectionObserverCallback) {}
        observe(el: Element) {
          report = (ratio) =>
            this.cb(
              [
                {
                  isIntersecting: ratio > 0,
                  intersectionRatio: ratio,
                  target: el,
                } as IntersectionObserverEntry,
              ],
              this as unknown as IntersectionObserver
            );
          report(0.2);
        }
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      }
      // setup.ts defines it writable (not configurable) on both window and globalThis, so swap both.
      const original = globalThis.IntersectionObserver;
      const swap = (v: typeof IntersectionObserver) => {
        globalThis.IntersectionObserver = v;
        window.IntersectionObserver = v;
      };
      swap(RatioObserver as unknown as typeof IntersectionObserver);
      vi.useFakeTimers();
      try {
        const { container, getByRole } = renderRing();
        const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms));
        tick(RING_MS * 3);
        expect(front(container)).toBe("Paste your cURL command");
        act(() => report(0.5));
        tick(RING_MS + 100);
        expect(front(container)).toBe("Review & Edit");
        // Arrow keys: reading with the keyboard holds it still.
        fireEvent.keyDown(getByRole("button", { name: "Next step" }), { key: "ArrowRight" });
        expect(front(container)).toBe("Configure Generation");
        tick(RING_MS * 3);
        expect(front(container)).toBe("Configure Generation");
        // With Alt (browser Back) the keys are left alone.
        fireEvent.keyDown(getByRole("button", { name: "Next step" }), {
          key: "ArrowLeft",
          altKey: true,
        });
        expect(front(container)).toBe("Configure Generation");
      } finally {
        vi.useRealTimers();
        swap(original);
      }
    });

    it("doesn't turn by itself, and offers no Pause, when the reader asks for less motion", () => {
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
        const { container, queryByRole } = renderRing();
        act(() => vi.advanceTimersByTime(10000));
        expect(front(container)).toBe("Paste your cURL command");
        expect(queryByRole("button", { name: /turning the steps|Turn the steps/ })).toBeNull();
      } finally {
        vi.useRealTimers();
        window.matchMedia = original;
      }
    });
  });
});
