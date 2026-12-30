import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  ArrowLeft,
  Code2,
  Copy,
  Download,
  DownloadCloud,
  Layers,
  Play,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Upload,
} from "lucide-react";
import { MethodBadge } from "@/components/ui/method-badge";
import { cn } from "@/lib/utils";
import { TARGETS } from "@/lib/codegen/targets/info";
import {
  LIVE_CURLS,
  LIVE_POM_OPTIONS,
  LIVE_RESULT,
  LIVE_RESULT_TABS,
  LIVE_ROWS,
  LIVE_ZIP,
  tokenize,
} from "./liveToolScript";

/** The window is drawn at this size and scaled to its column, so it looks the same at every width. */
const SCREEN_W = 640;
const SCREEN_H = 456;

const POINTS = [
  {
    title: "Many APIs at once",
    text: "Paste several cURL commands, or import a Postman collection or an OpenAPI file, and generate tests for all of them in one run.",
  },
  {
    title: "Five languages",
    text: "REST Assured, Java HttpClient, Playwright in TypeScript or Java, and pytest, each with the build file it needs to run.",
  },
  {
    title: "One-click download",
    text: "Download All saves every file at once. A whole project comes as one .zip, ready for mvn test or gradle test, npx playwright test, or pytest.",
  },
] as const;

const TOKEN_CLASS = {
  s: "text-emerald-300",
  c: "text-slate-500",
  k: "text-sky-300",
  n: "text-amber-300",
};

function Btn({
  children,
  ghost,
  live,
  className = "",
}: {
  children: ReactNode;
  ghost?: boolean;
  live?: string;
  className?: string;
}) {
  return (
    <span
      data-live={live}
      className={cn(
        "live-btn inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[11px] font-medium",
        ghost ? "border bg-background text-foreground" : "bg-primary text-primary-foreground",
        className
      )}
    >
      {children}
    </span>
  );
}

/** A native select as the app draws it: a bordered box with the chosen value. */
function Select({ live, children }: { live?: string; children: ReactNode }) {
  return (
    <div
      data-live={live}
      className="relative flex h-7 items-center justify-between rounded-md border bg-background px-2 text-[11px]"
    >
      {children}
      <span className="text-muted-foreground">▾</span>
    </div>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <div className="mb-1 text-[10px] text-muted-foreground">{children}</div>;
}

/** One screen of the tool inside the window; only the current one shows. */
function Page({ id, first, children }: { id: string; first?: boolean; children: ReactNode }) {
  return (
    <div
      data-page={id}
      data-on={first ? "" : undefined}
      className="live-page absolute inset-x-0 bottom-0 top-[76px] px-[18px] pb-3"
    >
      {children}
    </div>
  );
}

/**
 * Built for whole API suites: a browser window, tilted a little in 3D, that plays the real tool. A pointer types
 * three cURL commands into the Playground and presses Parse All; the Batch Editor lists them and the pointer
 * presses Generate All; in the dialog it runs down the five languages (each one's description shows under the
 * menu, as in the app), sets pom.xml to Full project file, and presses Generate All; the dialog shows the
 * generated class, and Download All brings the .zip into the browser's download bubble. The three points beside
 * the window light up for the part that is playing. The window is decorative and hidden from assistive
 * technology; the points carry the meaning. It plays only while on screen, and with reduced motion it shows the
 * finished result and does not move.
 */
export default function Showcase3D() {
  const fitRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const pointsRef = useRef<HTMLOListElement>(null);

  // Scale before the first paint, so the window never shows unscaled.
  useLayoutEffect(() => {
    const fit = fitRef.current!;
    const screen = screenRef.current!;
    const scale = () => {
      screen.style.transform = `scale(${fit.clientWidth / SCREEN_W})`;
    };
    scale();
    if (typeof ResizeObserver === "undefined") return;
    const resize = new ResizeObserver(scale);
    resize.observe(fit);
    return () => resize.disconnect();
  }, []);

  useEffect(() => {
    const fit = fitRef.current!;
    const screen = screenRef.current!;
    const points = [...pointsRef.current!.children] as HTMLElement[];
    const q = (name: string) => screen.querySelector<HTMLElement>(`[data-live="${name}"]`)!;
    const qa = (name: string) => [...screen.querySelectorAll<HTMLElement>(`[data-live="${name}"]`)];
    const pointer = q("pointer");
    const langMenu = q("lang-menu");
    const pomMenu = q("pom-menu");
    const langOptions = qa("lang-option");
    const pomOptions = qa("pom-option");
    const terms = qa("term");
    const download = q("download");
    const dialog = q("dialog");

    const on = (el: HTMLElement, value: boolean) => el.toggleAttribute("data-on", value);
    const mark = (i: number) => points.forEach((p, k) => on(p, k === i));
    // The dialog opens over the Batch Editor, so that page stays on under it.
    const page = (id: string) => {
      screen
        .querySelectorAll<HTMLElement>("[data-page]")
        .forEach((p) =>
          on(p, p.dataset.page === id || (id === "generate" && p.dataset.page === "batch"))
        );
      on(q("overlay"), id === "generate");
      on(q("nav-playground"), id === "play");
      q("path").textContent = id === "play" ? "playground" : "batch-editor";
    };
    const step = (s: "config" | "result") => on(dialog, s === "result");
    // Hovering an option only highlights it, as in a native select; a click sets the value.
    const hover = (i: number) => langOptions.forEach((o, k) => on(o, k === i));
    const language = (i: number) => {
      hover(i);
      q("lang").textContent = TARGETS[i]!.label;
      q("lang-description").textContent = TARGETS[i]!.description;
    };
    const pom = (i: number) => {
      pomOptions.forEach((o, k) => on(o, k === i));
      q("pom").textContent = LIVE_POM_OPTIONS[i]!;
    };
    const setTerm = (i: number, text: string, caret: boolean) => {
      terms[i]!.firstElementChild!.textContent = text;
      (terms[i]!.lastElementChild as HTMLElement).hidden = !caret;
      // The header and the Parse button count the filled boxes, as the Playground does.
      const filled = terms.filter((t) => t.firstElementChild!.textContent).length;
      q("filled").textContent =
        filled === terms.length
          ? `${filled} commands`
          : `${filled} of ${terms.length} commands filled`;
      q("parse-one").hidden = filled > 1;
      q("parse-all").hidden = filled < 2;
      q("parse-count").textContent = `Parse All (${filled})`;
      q("parse").toggleAttribute("data-disabled", filled === 0);
    };

    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      // The finished result, still.
      LIVE_CURLS.forEach((c, i) => setTerm(i, c, false));
      language(0);
      pom(1);
      page("generate");
      step("result");
      mark(2);
      pointer.hidden = true;
      return;
    }

    // The loop waits while the window is off screen and stops for good on unmount.
    let alive = true;
    let visible = typeof IntersectionObserver === "undefined";
    let wake: (() => void) | undefined;
    const io = visible
      ? undefined
      : new IntersectionObserver(
          ([e]) => {
            visible = !!e?.isIntersecting;
            if (visible) wake?.();
          },
          { threshold: 0.35 }
        );
    io?.observe(fit);

    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) =>
        setTimeout(() => {
          if (!alive) return reject(new Error("stopped"));
          if (visible) return resolve();
          wake = () => {
            wake = undefined;
            if (alive) resolve();
          };
        }, ms)
      );
    // Layout offsets, so neither the scale nor the 3D tilt moves the target.
    const spot = (el: HTMLElement) => {
      let x = el.offsetWidth * 0.6;
      let y = el.offsetHeight * 0.55;
      for (
        let n: HTMLElement | null = el;
        n && n !== screen;
        n = n.offsetParent as HTMLElement | null
      ) {
        x += n.offsetLeft;
        y += n.offsetTop;
        // offsetLeft/Top start inside the parent's border; add it back.
        const parent = n.offsetParent as HTMLElement | null;
        if (parent && parent !== screen) {
          x += parent.clientLeft;
          y += parent.clientTop;
        }
      }
      return [x, y] as const;
    };
    // The pointer takes 0.75s to arrive (.live-pointer), so a click waits at least that long.
    const move = async (el: HTMLElement, ms = 850) => {
      const [x, y] = spot(el);
      pointer.style.transform = `translate(${x}px, ${y}px)`;
      await wait(ms);
    };
    const click = async (el: HTMLElement) => {
      pointer.removeAttribute("data-click");
      void pointer.offsetWidth;
      pointer.setAttribute("data-click", "");
      el.setAttribute("data-press", "");
      await wait(160);
      el.removeAttribute("data-press");
      await wait(220);
    };

    const play = async () => {
      for (;;) {
        // 1. Paste three commands into the Playground and parse them all
        mark(0);
        page("play");
        step("config");
        on(download, false);
        on(langMenu, false);
        on(pomMenu, false);
        language(0);
        pom(0);
        terms.forEach((_, i) => setTerm(i, "", false));
        pointer.style.transform = "translate(520px, 400px)";
        await wait(500);
        for (let i = 0; i < LIVE_CURLS.length; i++) {
          await move(terms[i]!, 800);
          const text = LIVE_CURLS[i]!;
          for (let k = 1; k <= text.length; k += 3) {
            setTerm(i, text.slice(0, k), true);
            await wait(16);
          }
          setTerm(i, text, false);
          await wait(150);
        }
        await move(q("parse"));
        await click(q("parse"));
        // 2. The Batch Editor lists them; Generate All
        page("batch");
        await wait(1400);
        await move(q("generate-all"));
        await click(q("generate-all"));
        // 3. In the dialog: run down the five languages, then pick a full project
        mark(1);
        page("generate");
        await wait(700);
        await move(q("lang-select"));
        await click(q("lang-select"));
        on(langMenu, true);
        for (let i = 1; i < TARGETS.length; i++) {
          await move(langOptions[i]!, 700);
          hover(i);
          await wait(450);
        }
        await move(langOptions[0]!);
        language(0);
        await click(langOptions[0]!);
        on(langMenu, false);
        await wait(500);
        await move(q("pom-select"));
        await click(q("pom-select"));
        on(pomMenu, true);
        await move(pomOptions[1]!);
        pom(1);
        await click(pomOptions[1]!);
        on(pomMenu, false);
        await wait(400);
        await move(q("generate"));
        await click(q("generate"));
        // 4. The generated class; Download All saves one .zip
        mark(2);
        step("result");
        await wait(1500);
        await move(q("download-all"));
        await click(q("download-all"));
        q("download-state").textContent = "Downloading…";
        on(download, true);
        await wait(1100);
        q("download-state").textContent = "Done";
        await wait(2600);
      }
    };
    play().catch((e: unknown) => {
      if (!(e instanceof Error && e.message === "stopped")) throw e;
    });

    return () => {
      alive = false;
      io?.disconnect();
    };
  }, []);

  return (
    <div className="mx-auto grid max-w-6xl items-center gap-9 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div aria-hidden="true" data-testid="live-tool" className="[perspective:1400px]">
        <div className="live-frame overflow-hidden rounded-[14px] border bg-card shadow-2xl shadow-black/30">
          <div
            ref={fitRef}
            className="relative w-full overflow-hidden"
            style={{ aspectRatio: `${SCREEN_W} / ${SCREEN_H}` }}
          >
            <div
              ref={screenRef}
              className="absolute left-0 top-0 origin-top-left bg-background text-[12px] text-foreground"
              style={{ width: SCREEN_W, height: SCREEN_H }}
            >
              {/* Browser bar */}
              <div className="flex h-9 items-center gap-[7px] border-b bg-muted px-3">
                <i className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                <i className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                <i className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                <div className="ml-2.5 flex h-[22px] flex-1 items-center rounded-md border bg-card px-2.5 text-[11px] text-muted-foreground">
                  curlcraftassured.vercel.app/
                  <b data-live="path" className="font-medium text-foreground">
                    playground
                  </b>
                </div>
              </div>
              {/* The app's nav bar */}
              <div className="flex h-10 items-center justify-between border-b px-[18px]">
                <div className="flex items-center gap-2">
                  <span className="grid h-6 w-6 place-items-center rounded-md bg-primary">
                    <Code2 className="h-3.5 w-3.5 text-primary-foreground" strokeWidth={2.5} />
                  </span>
                  <span className="font-mono text-[13px] font-bold">
                    Curl Craft<span className="text-primary"> Assured</span>
                  </span>
                </div>
                <div className="flex gap-4 text-[11px] font-medium text-muted-foreground">
                  <span>Home</span>
                  <span data-live="nav-playground" data-on="" className="live-nav">
                    Playground
                  </span>
                  <span>Docs</span>
                  <span>Feedback</span>
                </div>
              </div>

              <Page id="play" first>
                <div className="mb-2.5 mt-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10">
                      <Terminal className="h-4 w-4 text-primary" />
                    </span>
                    <div>
                      <div className="font-mono text-[15px] font-bold leading-tight">
                        cURL Playground
                      </div>
                      <div className="text-[10.5px] text-muted-foreground">
                        Paste multiple cURL commands to parse and generate test code
                      </div>
                    </div>
                  </div>
                  <span className="flex items-center gap-1 text-[10.5px] font-medium text-muted-foreground">
                    <Layers className="h-3 w-3" />
                    <span data-live="filled">0 of 3 commands filled</span>
                  </span>
                </div>
                {LIVE_CURLS.map((_, i) => (
                  <div key={i} className="mb-2 overflow-hidden rounded-lg border shadow-sm">
                    <div className="flex items-center gap-1.5 border-b bg-muted/50 px-3 py-1">
                      <i className="h-1.5 w-1.5 rounded-full bg-red-400/70" />
                      <i className="h-1.5 w-1.5 rounded-full bg-yellow-400/70" />
                      <i className="h-1.5 w-1.5 rounded-full bg-green-400/70" />
                      <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
                        cURL command {i + 1}
                      </span>
                    </div>
                    <div
                      data-live="term"
                      className="min-h-[38px] whitespace-pre-wrap break-all bg-card px-3 py-1.5 font-mono text-[10.5px] leading-[1.5]"
                    >
                      <span />
                      <span hidden className="live-caret" />
                    </div>
                  </div>
                ))}
                <p className="mb-0 mt-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                  <ShieldCheck className="h-3 w-3 shrink-0" />
                  Your cURL never leaves your browser: it is parsed and turned into code on this
                  page.
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <Btn live="parse" className="h-8 px-3.5">
                    <span data-live="parse-one" className="live-parse">
                      <Play className="h-3.5 w-3.5" />
                      Parse cURL
                    </span>
                    <span data-live="parse-all" hidden className="live-parse">
                      <Layers className="h-3.5 w-3.5" />
                      <span data-live="parse-count">Parse All (3)</span>
                    </span>
                  </Btn>
                  <Btn ghost className="h-8">
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </Btn>
                  <Btn ghost className="h-8">
                    <Upload className="h-3.5 w-3.5" />
                    Import
                  </Btn>
                </div>
              </Page>

              <Page id="batch">
                <div className="-mx-[18px] flex h-full">
                  {/* The Batch Editor's sidebar */}
                  <div className="flex w-[232px] shrink-0 flex-col border-r bg-muted/20">
                    <div className="flex items-center justify-between border-b bg-background px-3 py-2.5">
                      <span className="flex items-center gap-1.5">
                        <Layers className="h-3.5 w-3.5 text-primary" />
                        <span className="text-[11.5px] font-semibold">Batch Editor</span>
                        <span className="rounded-full bg-secondary px-1.5 text-[10px]">3</span>
                      </span>
                      <Btn live="generate-all" className="h-6 px-2 text-[10.5px]">
                        Generate All
                      </Btn>
                    </div>
                    <div className="border-b px-2 py-1.5">
                      <span className="flex items-center gap-1.5 px-1 text-[10.5px]">
                        <ArrowLeft className="h-3 w-3" />
                        Back to Playground
                      </span>
                    </div>
                    <ul className="m-0 list-none p-1">
                      {LIVE_ROWS.map((r, i) => (
                        <li
                          key={r.path}
                          className={`my-0.5 flex items-center gap-2 rounded-md px-2 py-2 ${
                            i === 0 ? "border border-primary/30 bg-primary/10" : ""
                          }`}
                        >
                          <MethodBadge method={r.method} />
                          <span className="truncate text-[11px]">{r.path}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  {/* The selected request in the editor */}
                  <div className="flex-1 p-3">
                    <div className="rounded-lg border bg-card">
                      <div className="border-b px-3 py-2">
                        <div className="text-[12.5px] font-semibold text-primary">
                          Edit Parsed Request
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          Edit values, manage sections, and generate code
                        </div>
                      </div>
                      <div className="border-b px-3 py-2">
                        <div className="mb-1.5 text-[11px] font-semibold">Request Details</div>
                        <div className="grid grid-cols-[64px_1fr] items-center gap-x-2 gap-y-1.5 text-[10.5px]">
                          <span className="text-muted-foreground">method</span>
                          <span>
                            <MethodBadge method="GET" />
                          </span>
                          <span className="text-muted-foreground">url</span>
                          <span className="truncate font-mono">https://api.example.com/users</span>
                          <span className="text-muted-foreground">base_url</span>
                          <span className="truncate font-mono">https://api.example.com</span>
                          <span className="text-muted-foreground">endpoint</span>
                          <span className="font-mono">/users</span>
                        </div>
                      </div>
                      <div className="px-3 py-2">
                        <div className="mb-1.5 text-[11px] font-semibold">Headers</div>
                        <div className="grid grid-cols-[96px_1fr] gap-2 font-mono text-[10.5px]">
                          <span className="text-muted-foreground">Authorization</span>
                          <span>Bearer ••••••••</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </Page>

              {/* The dialog's overlay over the whole page, below the browser bar */}
              <div
                data-live="overlay"
                className="live-overlay absolute inset-x-0 bottom-0 top-9 bg-black/40"
              />

              {/* Generate All: the dialog over the Batch Editor, its settings first and then the result */}
              <Page id="generate">
                <div
                  data-live="dialog"
                  className="live-dialog absolute left-[40px] top-[12px] h-[352px] w-[560px] rounded-xl border bg-background px-4 py-3 shadow-2xl"
                >
                  <div className="live-config">
                    <div className="mb-2.5 text-[13.5px] font-semibold">
                      Generate Code for 3 Requests
                    </div>
                    <Label>Language &amp; framework</Label>
                    <Select live="lang-select">
                      <span data-live="lang">{TARGETS[0]!.label}</span>
                      <div
                        data-live="lang-menu"
                        className="live-menu absolute inset-x-0 top-[30px] z-10 rounded-md border bg-background p-1 shadow-xl"
                      >
                        {TARGETS.map((t) => (
                          <div
                            key={t.id}
                            data-live="lang-option"
                            className="live-option rounded px-2 py-[4px]"
                          >
                            {t.label}
                          </div>
                        ))}
                      </div>
                    </Select>
                    <p
                      data-live="lang-description"
                      className="mb-2.5 mt-1 min-h-[14px] text-[10px] text-muted-foreground"
                    >
                      {TARGETS[0]!.description}
                    </p>
                    <Label>Files</Label>
                    <Select>
                      <span>One file for all requests</span>
                    </Select>
                    <p className="mb-2.5 mt-1 text-[10px] text-muted-foreground">
                      Every request is a method in one file.
                    </p>
                    <div className="mb-3 grid grid-cols-3 gap-3">
                      <div>
                        <Label>Test framework</Label>
                        <Select>
                          <span>TestNG</span>
                        </Select>
                      </div>
                      <div>
                        <Label>pom.xml</Label>
                        <Select live="pom-select">
                          <span data-live="pom">{LIVE_POM_OPTIONS[0]}</span>
                          <div
                            data-live="pom-menu"
                            className="live-menu absolute inset-x-0 top-[30px] z-10 rounded-md border bg-background p-1 shadow-xl"
                          >
                            {LIVE_POM_OPTIONS.map((o) => (
                              <div
                                key={o}
                                data-live="pom-option"
                                className="live-option rounded px-2 py-[4px]"
                              >
                                {o}
                              </div>
                            ))}
                          </div>
                        </Select>
                      </div>
                      <div>
                        <Label>Java version</Label>
                        <Select>
                          <span>Java 11</span>
                        </Select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                      {[
                        "Check the status code",
                        "Log requests and responses",
                        "given / when / then style",
                        "Read secrets from environment variables",
                      ].map((o, i) => (
                        <div key={o} className="flex items-center gap-[7px] text-[11px]">
                          <span className={i !== 2 ? "live-check" : "live-check live-unchecked"}>
                            {i !== 2 ? "✓" : ""}
                          </span>
                          {o}
                        </div>
                      ))}
                    </div>
                    <div className="absolute bottom-3 right-4 flex gap-2">
                      <Btn ghost>Cancel</Btn>
                      <Btn live="generate">Generate All</Btn>
                    </div>
                  </div>

                  <div className="live-result">
                    <div className="mb-2 text-[13.5px] font-semibold">Generated Batch Code</div>
                    <div className="mb-2 flex gap-1 rounded-t-md border-b bg-muted/50 p-1">
                      {LIVE_RESULT_TABS.map((t, i) => (
                        <span
                          key={t}
                          className={`rounded px-2 py-0.5 text-[10.5px] font-medium ${
                            i === 0
                              ? "bg-primary text-primary-foreground shadow-sm"
                              : "text-muted-foreground"
                          }`}
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                    <div className="overflow-hidden rounded-md border">
                      <div className="flex items-center gap-1.5 border-b bg-muted/30 px-2 py-1.5">
                        <span className="mr-auto font-mono text-[10px] text-muted-foreground">
                          BatchApiTest.java
                        </span>
                        <Btn ghost className="h-6 px-2 text-[10px]">
                          <Copy className="h-3 w-3" />
                          Copy
                        </Btn>
                        <Btn ghost className="h-6 px-2 text-[10px]">
                          <Download className="h-3 w-3" />
                          Download
                        </Btn>
                        <Btn live="download-all" className="h-6 px-2 text-[10px]">
                          <DownloadCloud className="h-3 w-3" />
                          Download All (.zip)
                        </Btn>
                      </div>
                      <pre className="m-0 h-[170px] overflow-hidden whitespace-pre bg-code px-3 py-2 font-mono text-[9.5px] leading-[1.6] text-code-foreground">
                        {tokenize(LIVE_RESULT).map((t, i) =>
                          t.kind ? (
                            <span key={i} className={TOKEN_CLASS[t.kind]}>
                              {t.text}
                            </span>
                          ) : (
                            t.text
                          )
                        )}
                      </pre>
                    </div>
                    <div className="absolute bottom-3 left-4 right-4 flex justify-between">
                      <Btn ghost>Back to Config</Btn>
                      <Btn ghost>Close</Btn>
                    </div>
                  </div>
                </div>
              </Page>

              {/* The browser's download bubble */}
              <div
                data-live="download"
                className="live-download absolute right-2.5 top-[42px] z-20 w-[220px] rounded-lg border bg-card px-3 py-2.5 text-[11px] shadow-xl"
              >
                <div className="font-semibold">{LIVE_ZIP}</div>
                <div className="my-1.5 h-[3px] overflow-hidden rounded bg-muted">
                  <i className="live-progress block h-full bg-primary" />
                </div>
                <small data-live="download-state" className="text-muted-foreground">
                  Downloading…
                </small>
              </div>

              <div
                data-live="pointer"
                className="live-pointer absolute left-0 top-0 z-30 h-[18px] w-[18px]"
                style={{ transform: "translate(520px, 400px)" }}
              >
                <span className="live-ring" />
                <svg width="18" height="18" viewBox="0 0 18 18">
                  <path
                    d="M2 1l12 7-5.5 1.3L11.5 16l-2.3 1-2.6-6.6L2 14z"
                    fill="#fff"
                    stroke="#111"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ol ref={pointsRef} className="m-0 grid list-none gap-3 p-0">
        {POINTS.map((p, i) => (
          <li
            key={p.title}
            data-on={i === 0 ? "" : undefined}
            className="live-point grid grid-cols-[34px_minmax(0,1fr)] gap-3 rounded-2xl border border-transparent p-3.5"
          >
            <span className="live-num grid h-[34px] w-[34px] place-items-center rounded-[10px] text-sm font-bold">
              {i + 1}
            </span>
            <div>
              <h3 className="mb-1 mt-0.5 text-[17px] font-semibold text-foreground">{p.title}</h3>
              <p className="text-[14.5px] leading-relaxed text-muted-foreground font-sans">
                {p.text}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
