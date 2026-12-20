import type { CSSProperties } from "react";
import { Download } from "lucide-react";
import { MethodBadge } from "@/components/ui/method-badge";
import { TARGET_SNIPPETS } from "@/components/features/home/targetSnippets";

const PANEL =
  "absolute rounded-xl border border-border bg-card shadow-2xl shadow-primary/10 overflow-hidden";

const STEPS = ["Paste cURL", "Edit the request", "Get the test"] as const;

/** A glow that lights panel `i` in its turn: the cURL, then the editor, then the test. */
function StepGlow({ i }: { i: number }) {
  return (
    <span
      className={`pointer-events-none absolute inset-0 rounded-xl ring-2 ring-primary animate-cycle-3 ${i === 0 ? "cycle-first" : ""}`}
      style={{ "--i": i } as CSSProperties}
    />
  );
}

/**
 * The hero picture: the cURL command, the editor and the generated test as three panels tilted in 3D, back to
 * front. Each panel lights up in turn with its step named below, and the test panel runs through all five
 * targets, so the picture shows the whole flow. CSS only (no WebGL), decorative, and still when the reader
 * asks for reduced motion (the first step and first target stay lit).
 */
export default function HeroStack3D() {
  return (
    <div aria-hidden="true">
      <div className="group relative h-[340px] sm:h-[420px] [perspective:1400px]">
        <div className="absolute inset-0 animate-float-3d">
          <div className="relative h-full transition-transform duration-700 ease-out [transform-style:preserve-3d] [transform:rotateX(12deg)_rotateY(-24deg)_rotateZ(2deg)] group-hover:[transform:rotateX(6deg)_rotateY(-14deg)_rotateZ(1deg)]">
            {/* Back: the cURL command */}
            <div className={`${PANEL} left-0 top-0 w-[74%] [transform:translateZ(-70px)]`}>
              <div className="flex items-center gap-2 px-3 py-2 bg-muted/60 border-b border-border">
                <span className="w-2.5 h-2.5 rounded-full bg-red-400/70" />
                <span className="w-2.5 h-2.5 rounded-full bg-yellow-400/70" />
                <span className="w-2.5 h-2.5 rounded-full bg-green-400/70" />
                <span className="ml-1 text-[11px] text-muted-foreground font-mono">terminal</span>
              </div>
              <div className="p-4 font-mono text-[11px] sm:text-xs leading-relaxed text-muted-foreground">
                <p>
                  <span className="text-primary">$</span> curl -X POST \
                </p>
                <p className="pl-3">"https://api.example.com/users" \</p>
                <p className="pl-3">
                  -H <span className="text-accent-foreground">"Authorization: Bearer …"</span> \
                </p>
                <p className="pl-3">
                  -d <span className="text-accent-foreground">'{`{"name": "John"}`}'</span>
                </p>
              </div>
              <StepGlow i={0} />
            </div>

            {/* Middle: the parsed request in the editor */}
            <div className={`${PANEL} left-[13%] top-[27%] w-[70%] [transform:translateZ(0px)]`}>
              <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
                <MethodBadge method="POST" />
                <span className="font-mono text-xs font-semibold text-foreground">/users</span>
                <span className="ml-auto text-[10px] text-muted-foreground">Editor</span>
              </div>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 p-3 text-[11px]">
                <dt className="text-muted-foreground">Base URL</dt>
                <dd className="font-mono truncate">https://api.example.com</dd>
                <dt className="text-muted-foreground">Authorization</dt>
                <dd className="font-mono">Bearer ••••••••</dd>
                <dt className="text-muted-foreground">name</dt>
                <dd className="font-mono">"John"</dd>
              </dl>
              <StepGlow i={1} />
            </div>

            {/* Front: the generated test, running through the five targets */}
            <div
              className={`${PANEL} left-[22%] top-[52%] w-[78%] border-code-border bg-code [transform:translateZ(80px)]`}
            >
              <div className="flex items-center gap-0.5 px-2 pt-2 border-b border-code-border">
                {TARGET_SNIPPETS.map((target, i) => (
                  <span
                    key={target.name}
                    className="relative whitespace-nowrap rounded-t-md px-1.5 py-1 text-[9px] text-code-foreground/60"
                  >
                    {target.name}
                    {/* The lit copy of the tab, on top, in its turn */}
                    <span
                      className={`absolute inset-0 flex items-center justify-center rounded-t-md bg-primary font-semibold text-primary-foreground animate-cycle-5 ${i === 0 ? "cycle-first" : ""}`}
                      style={{ "--i": i } as CSSProperties}
                    >
                      {target.name}
                    </span>
                  </span>
                ))}
              </div>
              <div className="relative h-[6.5rem]">
                {TARGET_SNIPPETS.map((target, i) => (
                  <pre
                    key={target.name}
                    className={`absolute inset-0 m-0 overflow-hidden px-3 py-2.5 font-mono text-[10px] sm:text-[11px] leading-relaxed text-code-foreground animate-cycle-5 ${i === 0 ? "cycle-first" : ""}`}
                    style={{ "--i": i } as CSSProperties}
                  >
                    {target.code}
                  </pre>
                ))}
              </div>
              <div className="flex items-center justify-end px-3 pb-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-[10px] font-semibold text-primary-foreground">
                  <Download className="h-3 w-3" />
                  Download All
                </span>
              </div>
              <StepGlow i={2} />
            </div>
          </div>
        </div>
      </div>

      {/* The step being shown, in step with the glow on its panel */}
      <ol className="mt-4 flex justify-center gap-1.5 whitespace-nowrap text-[11px] font-medium sm:gap-2 sm:text-xs">
        {STEPS.map((step, i) => (
          <li
            key={step}
            className="relative overflow-hidden rounded-full border border-border px-2.5 py-1 text-muted-foreground sm:px-3"
          >
            <span className="font-mono">{i + 1}</span> {step}
            {/* The lit copy of the step, on top, in its turn */}
            <span
              className={`absolute inset-0 flex items-center justify-center gap-1 bg-primary text-primary-foreground animate-cycle-3 ${i === 0 ? "cycle-first" : ""}`}
              style={{ "--i": i } as CSSProperties}
            >
              <span className="font-mono">{i + 1}</span> {step}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
