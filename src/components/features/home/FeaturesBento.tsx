// SAMPLE A (Powerful Features): six tiles of different sizes, each showing its feature at work in a small 3D
// scene. The tile tilts toward the mouse and the scene's top layer lifts on hover; touch and reduced motion
// get the same tiles, still and flat-lit, with the layers already apart.
import { FEATURE_ITEMS, tiltHandlers } from "./featureSamples";

// Where each tile sits on the six-column large-screen grid (2 columns from md, 1 below).
const SPANS: Record<string, string> = {
  parse: "md:col-span-2 lg:col-span-4",
  secrets: "lg:col-span-2 lg:row-span-2",
  editor: "lg:col-span-2",
  json: "lg:col-span-2",
  tests: "lg:col-span-2",
  pojo: "lg:col-span-2",
  build: "lg:col-span-2",
};

export default function FeaturesBento() {
  return (
    <ul className="mx-auto grid max-w-5xl gap-4 md:grid-cols-2 lg:grid-cols-6">
      {FEATURE_ITEMS.map(({ id, icon: Icon, title, line, Scene }) => (
        <li key={id} className={`group [perspective:1100px] ${SPANS[id]}`} {...tiltHandlers()}>
          <div className="relative flex h-full flex-col rounded-2xl border bg-card p-5 shadow-sm transition-[transform,box-shadow,border-color] duration-300 ease-out [transform-style:preserve-3d] [transform:rotateX(var(--rx,0deg))_rotateY(var(--ry,0deg))] group-hover:border-primary/40 group-hover:shadow-xl group-hover:[--lift:44px] motion-reduce:transform-none">
            {/* Light that follows the mouse across the tile. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 transition-opacity duration-300 group-hover:opacity-100 [background:radial-gradient(420px_circle_at_var(--mx,50%)_var(--my,0%),hsl(var(--primary)/0.10),transparent_60%)]"
            />
            <div
              aria-hidden="true"
              className={`relative mb-8 flex flex-1 items-center justify-center rounded-xl bg-gradient-to-b from-muted/70 to-muted/20 px-3 pb-9 pt-5 sm:px-5 [transform-style:preserve-3d] ${id === "secrets" ? "lg:min-h-[17rem]" : "min-h-[11rem]"}`}
            >
              <div className="w-full max-w-sm [transform-style:preserve-3d] [transform:translateZ(18px)_rotateX(10deg)]">
                <Scene />
              </div>
            </div>
            <div className="relative flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <div>
                <h3 className="font-mono text-sm font-semibold text-foreground">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{line}</p>
              </div>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
