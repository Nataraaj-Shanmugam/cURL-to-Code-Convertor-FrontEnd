import { useEffect, useRef, type ReactNode } from "react";
import { MethodBadge } from "@/components/ui/method-badge";
import {
  LIVE_CURLS,
  LIVE_LANGUAGES,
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
    text: "Download All saves every file at once. A Java project comes as one .zip, ready for mvn test or gradle test.",
  },
] as const;

const TOKEN_CLASS = {
  s: "text-emerald-300",
  c: "text-slate-500",
  k: "text-sky-300",
  n: "text-amber-300",
};

function Code({ code, className = "" }: { code: string; className?: string }) {
  return (
    <pre
      className={`m-0 overflow-hidden whitespace-pre rounded-lg bg-code px-3 py-2.5 font-mono text-[10.5px] leading-[1.6] text-code-foreground ${className}`}
    >
      {tokenize(code).map((t, i) =>
        t.kind ? (
          <span key={i} className={TOKEN_CLASS[t.kind]}>
            {t.text}
          </span>
        ) : (
          t.text
        )
      )}
    </pre>
  );
}

function Btn({ children, ghost, live }: { children: ReactNode; ghost?: boolean; live?: string }) {
  return (
    <span
      data-live={live}
      className={`live-btn inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-[11.5px] font-semibold ${
        ghost ? "border bg-card text-foreground" : "bg-primary text-primary-foreground"
      }`}
    >
      {children}
    </span>
  );
}

/** One screen of the tool inside the window; only the current one shows. */
function Page({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div data-page={id} className="live-page absolute inset-x-[18px] bottom-[14px] top-[80px]">
      {children}
    </div>
  );
}

/**
 * Built for whole API suites: a browser window, tilted a little in 3D, that plays the real tool. A pointer types
 * three cURL commands into the Playground, presses Parse All, opens Generate All from the batch editor, runs down
 * the five languages while the preview follows, generates, and presses Download All, and the browser shows the
 * .zip arriving. The three points beside it light up for the part that is playing. The window is decorative and
 * hidden from assistive technology; the points carry the meaning. It plays only while on screen, and with reduced
 * motion it shows the finished result and does not move.
 */
export default function Showcase3D() {
  const fitRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const pointsRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const fit = fitRef.current!;
    const screen = screenRef.current!;
    const points = [...pointsRef.current!.children] as HTMLElement[];
    const q = (sel: string) => screen.querySelector<HTMLElement>(`[data-live="${sel}"]`)!;
    const qa = (sel: string) => [...screen.querySelectorAll<HTMLElement>(`[data-live="${sel}"]`)];
    const pointer = q("pointer");
    const menu = q("menu");
    const options = qa("option");
    const previews = qa("preview");
    const terms = qa("term");
    const download = q("download");

    const scale = () => {
      screen.style.transform = `scale(${fit.clientWidth / SCREEN_W})`;
    };
    scale();
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(scale);
    resize?.observe(fit);

    const mark = (i: number) => points.forEach((p, k) => p.toggleAttribute("data-on", k === i));
    const page = (id: string) => {
      screen
        .querySelectorAll<HTMLElement>("[data-page]")
        .forEach((p) => p.toggleAttribute("data-on", p.dataset.page === id));
      q("path").textContent = id === "play" ? "playground" : "batch";
    };
    const language = (i: number) => {
      options.forEach((o, k) => o.toggleAttribute("data-on", k === i));
      previews.forEach((p, k) => (p.hidden = k !== i));
      q("selected").textContent = LIVE_LANGUAGES[i]!.name;
    };
    const setTerm = (i: number, text: string, caret: boolean) => {
      terms[i]!.firstElementChild!.textContent = text;
      (terms[i]!.lastElementChild as HTMLElement).hidden = !caret;
    };

    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      // The finished result, still.
      LIVE_CURLS.forEach((c, i) => setTerm(i, c, false));
      language(0);
      page("result");
      mark(2);
      pointer.hidden = true;
      return () => resize?.disconnect();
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
      }
      return [x, y] as const;
    };
    const move = async (el: HTMLElement, ms = 800) => {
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
        // 1. Paste three commands and parse them all
        mark(0);
        page("play");
        download.removeAttribute("data-on");
        menu.removeAttribute("data-on");
        terms.forEach((_, i) => setTerm(i, "", false));
        pointer.style.transform = "translate(520px, 380px)";
        await wait(500);
        for (let i = 0; i < LIVE_CURLS.length; i++) {
          await move(terms[i]!, 550);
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
        // 2. The batch editor lists them; Generate All
        page("batch");
        await wait(1300);
        await move(q("generate-all"));
        await click(q("generate-all"));
        // 3. Run down the languages; the preview follows
        mark(1);
        page("generate");
        language(0);
        await wait(700);
        await move(q("select"), 700);
        await click(q("select"));
        menu.setAttribute("data-on", "");
        for (let i = 1; i < LIVE_LANGUAGES.length; i++) {
          await move(options[i]!, 450);
          language(i);
          await wait(750);
        }
        await move(options[0]!, 600);
        language(0);
        await click(options[0]!);
        menu.removeAttribute("data-on");
        await wait(700);
        await move(q("generate"));
        await click(q("generate"));
        // 4. The result; Download All saves one .zip
        mark(2);
        page("result");
        await wait(1500);
        await move(q("download-all"));
        await click(q("download-all"));
        q("download-state").textContent = "Downloading…";
        download.setAttribute("data-on", "");
        await wait(1100);
        q("download-state").textContent = "Done";
        await wait(2600);
      }
    };
    mark(0);
    page("play");
    language(0);
    play().catch(() => undefined);

    return () => {
      alive = false;
      io?.disconnect();
      resize?.disconnect();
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
              {/* App header */}
              <div className="flex items-center justify-between px-[18px] pt-3">
                <div className="flex items-center gap-[7px] text-[13px] font-bold">
                  <span className="grid h-[18px] w-[18px] place-items-center rounded bg-primary text-[10px] text-primary-foreground">
                    &gt;_
                  </span>
                  Curl Craft Assured
                </div>
                <div className="flex gap-3.5 text-[11px] text-muted-foreground">
                  <span>Playground</span>
                  <span>Docs</span>
                  <span>Feedback</span>
                </div>
              </div>

              <Page id="play">
                <h4 className="mb-2 text-[14px] font-semibold">Paste your cURL commands</h4>
                {LIVE_CURLS.map((_, i) => (
                  <div key={i} className="mb-2 rounded-lg border bg-card px-2.5 py-2">
                    <div className="mb-1 flex justify-between text-[10.5px] text-muted-foreground">
                      <span>cURL {i + 1}</span>
                      <span>Copy</span>
                    </div>
                    <div
                      data-live="term"
                      className="min-h-[34px] whitespace-pre-wrap break-all rounded-md bg-muted px-2 py-1.5 font-mono text-[11px] leading-[1.5]"
                    >
                      <span />
                      <span hidden className="live-caret" />
                    </div>
                  </div>
                ))}
                <div className="mt-1 flex items-center justify-between">
                  <Btn ghost>+ Add another cURL</Btn>
                  <Btn live="parse">▶ Parse All (3)</Btn>
                </div>
              </Page>

              <Page id="batch">
                <div className="mb-2 flex items-center justify-between">
                  <h4 className="text-[14px] font-semibold">3 requests</h4>
                  <Btn live="generate-all">Generate All</Btn>
                </div>
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="text-left text-[10.5px] text-muted-foreground">
                      {["", "Method", "URL", "Headers", "Body"].map((h) => (
                        <th key={h} className="border-b px-2 py-1.5 font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {LIVE_ROWS.map((r, i) => (
                      <tr key={r.path} className={i === 0 ? "bg-accent" : ""}>
                        <td className="border-b px-2 py-[7px]">
                          <span className="live-check">✓</span>
                        </td>
                        <td className="border-b px-2 py-[7px]">
                          <MethodBadge method={r.method} />
                        </td>
                        <td className="border-b px-2 py-[7px] font-mono">
                          https://api.example.com{r.path}
                        </td>
                        <td className="border-b px-2 py-[7px]">
                          <span className="rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">
                            {r.headers}
                          </span>
                        </td>
                        <td className="border-b px-2 py-[7px]">
                          <span className="rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">
                            {r.body}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-2.5 rounded-lg border bg-card px-2.5 py-2">
                  <div className="mb-1 flex justify-between text-[10.5px] text-muted-foreground">
                    <span>Headers of GET /users</span>
                    <span>Edit</span>
                  </div>
                  <div className="rounded-md bg-muted px-2 py-1.5 font-mono text-[11px] leading-[1.5]">
                    Accept: application/json
                    <br />
                    Authorization: Bearer ••••••••
                  </div>
                </div>
              </Page>

              <Page id="generate">
                <div className="absolute inset-0 rounded-lg bg-black/30" />
                <div className="absolute left-1/2 top-1/2 -ml-[280px] -mt-[170px] h-[340px] w-[560px] rounded-xl border bg-card px-4 py-3.5 shadow-2xl">
                  <h4 className="mb-2 text-[14px] font-semibold">Generate All</h4>
                  <div className="grid h-[262px] grid-cols-[200px_1fr] gap-3.5">
                    <div>
                      <div className="mb-1 text-[10.5px] text-muted-foreground">Language</div>
                      <div
                        data-live="select"
                        className="relative mb-2.5 flex h-[30px] items-center justify-between rounded-md border bg-card px-2.5"
                      >
                        <span data-live="selected" />
                        <span className="text-muted-foreground">▾</span>
                        <div
                          data-live="menu"
                          className="live-menu absolute inset-x-0 top-[34px] z-10 rounded-lg border bg-card p-1 shadow-xl"
                        >
                          {LIVE_LANGUAGES.map((l) => (
                            <div
                              key={l.name}
                              data-live="option"
                              className="live-option rounded px-2 py-[5px]"
                            >
                              {l.name}
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="mb-1 text-[10.5px] text-muted-foreground">Layout</div>
                      <div className="mb-2.5 flex h-[30px] items-center rounded-md border bg-card px-2.5">
                        One class for all
                      </div>
                      {["Include assertions", "Secrets from environment", "Build file"].map((o) => (
                        <div
                          key={o}
                          className="my-1.5 flex items-center gap-[7px] text-[11px] text-muted-foreground"
                        >
                          <span className="live-check">✓</span>
                          {o}
                        </div>
                      ))}
                    </div>
                    <div>
                      {LIVE_LANGUAGES.map((l) => (
                        <div key={l.name} data-live="preview" hidden>
                          <Code code={l.code} className="h-[262px]" />
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="mt-2.5 flex justify-end gap-2">
                    <Btn ghost>Cancel</Btn>
                    <Btn live="generate">Generate</Btn>
                  </div>
                </div>
              </Page>

              <Page id="result">
                <div className="mb-1.5 flex items-center justify-between">
                  <h4 className="text-[14px] font-semibold">Generated tests</h4>
                  <span className="flex gap-1.5">
                    <Btn ghost>Copy</Btn>
                    <Btn live="download-all">Download All (.zip)</Btn>
                  </span>
                </div>
                <div className="mb-2 flex gap-0.5 border-b">
                  {LIVE_RESULT_TABS.map((t, i) => (
                    <span
                      key={t}
                      className={`border-b-2 px-2.5 py-1.5 text-[11px] ${
                        i === 0
                          ? "border-primary font-semibold text-foreground"
                          : "border-transparent text-muted-foreground"
                      }`}
                    >
                      {t}
                    </span>
                  ))}
                </div>
                <Code code={LIVE_RESULT} className="h-[250px]" />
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
