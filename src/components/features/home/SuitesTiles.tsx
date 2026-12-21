import { SUITE_ITEMS } from "./SuiteScenes";

/**
 * Sample A: three tiles, each a slab with two layers behind it so it has thickness, the outer two turned toward
 * the middle so the row reads as one curved wall. The picture floats over a lit floor; hover turns the tile to
 * face the reader and spreads its layers.
 */
export default function SuitesTiles() {
  const turn = ["rotateY(10deg)", "rotateY(0deg)", "rotateY(-10deg)"];
  return (
    <ul className="mx-auto grid max-w-5xl gap-6 [perspective:1200px] md:grid-cols-3 md:gap-5">
      {SUITE_ITEMS.map(({ kicker, title, text, Picture }, i) => (
        <li key={title} className="group [transform-style:preserve-3d]">
          <div
            className="relative h-full [transform-style:preserve-3d] transition-transform duration-500 md:[transform:var(--turn)] md:group-hover:[transform:translateZ(24px)]"
            style={{ "--turn": `rotateX(6deg) ${turn[i]}` } as React.CSSProperties}
          >
            {/* Two layers behind the tile, for thickness */}
            <div
              aria-hidden="true"
              className="absolute inset-0 rounded-2xl border border-primary/20 bg-primary/10 transition-transform duration-500 group-hover:[transform:translate3d(10px,10px,-36px)]"
              style={{ transform: "translate3d(6px,6px,-18px)" }}
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 rounded-2xl border border-primary/30 bg-primary/5 transition-transform duration-500 group-hover:[transform:translate3d(5px,5px,-18px)]"
              style={{ transform: "translate3d(3px,3px,-9px)" }}
            />
            <div className="relative flex h-full flex-col overflow-hidden rounded-2xl border bg-card shadow-xl shadow-primary/5 [transform-style:preserve-3d]">
              <div
                aria-hidden="true"
                className="relative flex h-52 items-center justify-center bg-[radial-gradient(ellipse_at_50%_85%,hsl(var(--primary)/0.18),transparent_65%)] [perspective:700px]"
              >
                {/* The floor the picture stands on */}
                <div className="absolute inset-x-0 bottom-0 h-20 bg-[linear-gradient(hsl(var(--primary)/0.12)_1px,transparent_1px),linear-gradient(90deg,hsl(var(--primary)/0.12)_1px,transparent_1px)] bg-[size:22px_22px] [mask-image:linear-gradient(to_top,black,transparent)] [transform:rotateX(60deg)] origin-bottom" />
                <div className="relative transition-transform duration-500 group-hover:[transform:translateZ(18px)]">
                  <Picture />
                </div>
              </div>
              <div className="border-t px-6 pb-6 pt-5">
                <p className="mb-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-primary">
                  {kicker}
                </p>
                <h3 className="mb-2 text-lg font-semibold text-foreground">{title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground font-sans">{text}</p>
              </div>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
