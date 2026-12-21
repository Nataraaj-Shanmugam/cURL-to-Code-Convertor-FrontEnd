import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, within } from "@testing-library/react";
import HeroStack3D from "@/components/features/home/HeroStack3D";
import Showcase3D from "@/components/features/home/Showcase3D";
import {
  LIVE_CURLS,
  LIVE_RESULT,
  LIVE_RESULT_TABS,
  LIVE_ROWS,
  LIVE_ZIP,
  tokenize,
} from "@/components/features/home/liveToolScript";
import { parseCurl } from "@/lib/curl/parser";
import { parseBodyData } from "@/lib/hooks/useEditorState";
import { suggestMethodNames } from "@/lib/hooks/useBatchEditor";
import { DEFAULT_BATCH_SETTINGS, generateBatch } from "@/lib/codegen/batch";
import { downloadPlan, resultFiles, resultFromBatch } from "@/lib/utils/codeGeneration";
import { TARGETS } from "@/lib/codegen/targets/info";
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

  describe("built for whole API suites: the live tool window", () => {
    const setMotion = (reduce: boolean) => {
      window.matchMedia = ((q: string) => ({
        matches: reduce && q.includes("reduce"),
        media: q,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as typeof window.matchMedia;
    };
    const original = window.matchMedia;
    // The page in front: the last one on (the dialog's page sits over the Batch Editor).
    const shown = (c: HTMLElement) =>
      [...c.querySelectorAll<HTMLElement>("[data-page][data-on]")].pop()?.dataset.page;
    const lit = (c: HTMLElement) =>
      [...c.querySelectorAll(".live-point")].findIndex((p) => p.hasAttribute("data-on"));
    const live = (c: HTMLElement, name: string) =>
      c.querySelector<HTMLElement>(`[data-live="${name}"]`)!;

    it("keeps the three points readable beside a window hidden from assistive technology", () => {
      const { getByTestId, getAllByRole } = render(<Showcase3D />);
      expect(getByTestId("live-tool")).toHaveAttribute("aria-hidden", "true");
      const items = getAllByRole("listitem");
      expect(items.map((li) => within(li).getByRole("heading", { level: 3 }).textContent)).toEqual([
        "Many APIs at once",
        "Five languages",
        "One-click download",
      ]);
      expect(items[2]).toHaveTextContent("mvn test or gradle test");
    });

    it("with reduced motion, shows the finished result and nothing moves", () => {
      setMotion(true);
      vi.useFakeTimers();
      try {
        const { container } = render(<Showcase3D />);
        act(() => vi.advanceTimersByTime(20000));
        // The Generate dialog showing the generated class, with a full project file picked.
        expect(shown(container)).toBe("generate");
        expect(live(container, "dialog")).toHaveAttribute("data-on");
        expect(live(container, "pom").textContent).toBe("Full project file");
        // The dialog sits over the Batch Editor, dimmed.
        expect(container.querySelector('[data-page="batch"]')).toHaveAttribute("data-on");
        expect(live(container, "overlay")).toHaveAttribute("data-on");
        expect(lit(container)).toBe(2);
        expect(live(container, "pointer")).not.toBeVisible();
        const typed = [...container.querySelectorAll('[data-live="term"]')].map(
          (t) => t.firstElementChild!.textContent
        );
        expect(typed).toEqual([...LIVE_CURLS]);
        expect(container.querySelector(".live-caret:not([hidden])")).toBeNull();
      } finally {
        vi.useRealTimers();
        window.matchMedia = original;
      }
    });

    it("plays the tool: types the commands, parses, runs down the five languages and downloads the .zip", async () => {
      setMotion(false);
      vi.useFakeTimers();
      try {
        const { container } = render(<Showcase3D />);
        const seen = new Set<string>();
        const typedAll = () =>
          [...container.querySelectorAll('[data-live="term"]')].every(
            (t, i) => t.firstElementChild!.textContent === LIVE_CURLS[i]
          );
        for (let t = 0; t < 26000; t += 100) {
          await act(() => vi.advanceTimersByTimeAsync(100));
          const page = shown(container);
          const result = live(container, "dialog").hasAttribute("data-on");
          seen.add(`${page}${result ? "+result" : ""}:${lit(container)}`);
          seen.add(`path:${live(container, "path").textContent}`);
          if (page === "play" && !live(container, "term").firstElementChild!.textContent) {
            seen.add(`start:${live(container, "filled").textContent}`);
            if (
              !live(container, "parse-one").hidden &&
              live(container, "parse").hasAttribute("data-disabled")
            )
              seen.add("start:Parse cURL, disabled");
          }
          if (page === "play" && typedAll()) {
            seen.add("typed");
            seen.add(`filled:${live(container, "filled").textContent}`);
            if (!live(container, "parse-all").hidden)
              seen.add(`button:${live(container, "parse-count").textContent}`);
          }
          if (page === "batch")
            seen.add(`overlay:${live(container, "overlay").hasAttribute("data-on")}`);
          if (page === "generate" && !result) {
            const hovered = container.querySelector('[data-live="lang-option"][data-on]');
            if (live(container, "lang-menu").hasAttribute("data-on") && hovered)
              seen.add(`hover:${hovered.textContent}`);
            seen.add(`lang:${live(container, "lang").textContent}`);
            seen.add(`about:${live(container, "lang-description").textContent}`);
            seen.add(`pom:${live(container, "pom").textContent}`);
          }
          if (live(container, "download").hasAttribute("data-on"))
            seen.add(`dl:${live(container, "download-state").textContent}`);
        }
        expect([...seen]).toEqual(
          expect.arrayContaining([
            "play:0",
            "path:playground",
            "typed",
            "batch:0",
            "path:batch-editor",
            "generate:1",
            "pom:Dependencies only",
            "pom:Full project file",
            "generate+result:2",
            "dl:Done",
            "start:0 of 3 commands filled",
            "start:Parse cURL, disabled",
            "filled:3 commands",
            "button:Parse All (3)",
            "overlay:false",
            // The menu runs down the app's own label for every target; REST Assured is picked.
            ...TARGETS.map((t) => `hover:${t.label}`),
            `lang:${TARGETS[0]!.label}`,
            `about:${TARGETS[0]!.description}`,
          ])
        );
        // As in a native select, hovering doesn't change the value: only the picked one ever shows.
        expect([...seen].filter((x) => x.startsWith("lang:"))).toEqual([
          `lang:${TARGETS[0]!.label}`,
        ]);
        expect(live(container, "download")).toHaveTextContent(LIVE_ZIP);
      } finally {
        vi.useRealTimers();
        window.matchMedia = original;
      }
    });

    it("waits while it is off screen", async () => {
      class OffScreen {
        constructor(private cb: IntersectionObserverCallback) {}
        observe(el: Element) {
          this.cb(
            [{ isIntersecting: false, target: el } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          );
        }
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      }
      const originalIO = globalThis.IntersectionObserver;
      const swap = (v: typeof IntersectionObserver) => {
        globalThis.IntersectionObserver = v;
        window.IntersectionObserver = v;
      };
      swap(OffScreen as unknown as typeof IntersectionObserver);
      setMotion(false);
      vi.useFakeTimers();
      try {
        const { container, unmount } = render(<Showcase3D />);
        await act(() => vi.advanceTimersByTimeAsync(10000));
        expect(shown(container)).toBe("play");
        expect(container.querySelector('[data-live="term"]')!.firstElementChild!.textContent).toBe(
          ""
        );
        unmount();
        await act(() => vi.advanceTimersByTimeAsync(5000));
      } finally {
        vi.useRealTimers();
        swap(originalIO);
        window.matchMedia = original;
      }
    });

    it("shows the generator's real output for these commands", () => {
      // As the Playground and the Batch Editor do: parse, normalise the bodies, suggest the method names.
      const items = LIVE_CURLS.map((curl, i) => ({
        id: String(i),
        originalCurl: curl,
        parsed: parseBodyData(parseCurl(curl)),
        name: "",
      }));
      const names = suggestMethodNames(items);
      const r = generateBatch({
        className: "BatchApiTest",
        settings: { ...DEFAULT_BATCH_SETTINGS, pom: "full" },
        items: items.map((it) => ({
          id: it.id,
          name: it.id,
          parsed: it.parsed,
          methodName: names[it.id]!,
          statusCode: "200",
        })),
      });
      const result = resultFromBatch(r, "BatchApiTest", "testng");
      expect(result.testCode).toContain(LIVE_RESULT);
      expect(LIVE_ROWS.map((row) => row.path)).toEqual(items.map((it) => it.parsed.endpoint));
      expect(resultFiles(result).map((f) => f.name)).toEqual([
        "BatchApiTest.java",
        "pom.xml",
        "build.gradle",
        "testng.xml",
        ".env.example",
      ]);
      expect(LIVE_RESULT_TABS.slice(1)).toEqual([
        "pom.xml",
        "build.gradle",
        "testng.xml",
        ".env.example",
      ]);
      expect(downloadPlan(result).zip).toBe(LIVE_ZIP);
    });

    it("colours strings, comments, keywords and numbers in the code", () => {
      expect(tokenize('// note\n@Test public void a() { get("/x", 200); }')).toEqual([
        { text: "// note", kind: "c" },
        { text: "\n" },
        { text: "@Test", kind: "k" },
        { text: " " },
        { text: "public", kind: "k" },
        { text: " " },
        { text: "void", kind: "k" },
        { text: " a() { get(" },
        { text: '"/x"', kind: "s" },
        { text: ", " },
        { text: "200", kind: "n" },
        { text: "); }" },
      ]);
    });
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
