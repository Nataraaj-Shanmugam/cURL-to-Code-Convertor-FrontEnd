import type { CSSProperties, ReactNode } from "react";
import { MethodBadge } from "@/components/ui/method-badge";

const LANGUAGES = [
  "REST Assured",
  "Java HttpClient",
  "Playwright TS",
  "Playwright Java",
  "pytest",
] as const;

/** Five faces 140px wide meet at 72°, so each sits 140 / (2 · tan 36°) ≈ 96px from the axis. */
const PRISM_RADIUS = 96;

/** Many requests: three request cards stacked in depth, fanning out on hover. */
function RequestStack() {
  const cards = [
    { method: "GET", path: "/users", z: 0, y: 0 },
    { method: "POST", path: "/orders", z: 18, y: 46 },
    { method: "DELETE", path: "/carts/9", z: 36, y: 92 },
  ];
  return (
    <div className="relative h-36 w-52 [transform-style:preserve-3d] [transform:rotateX(42deg)_rotateZ(-22deg)_translateY(-24px)] transition-transform duration-500 group-hover:[transform:rotateX(30deg)_rotateZ(-14deg)_translateY(-24px)]">
      {cards.map((card, i) => (
        <div
          key={card.path}
          className="absolute left-0 top-0 flex w-48 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5 shadow-lg transition-transform duration-500"
          style={{
            transform: `translate3d(0, ${card.y}px, ${card.z}px)`,
            zIndex: i,
          }}
        >
          <MethodBadge method={card.method} />
          <span className="font-mono text-xs">{card.path}</span>
        </div>
      ))}
    </div>
  );
}

/** Five targets on the faces of a slowly turning prism. */
function LanguagePrism() {
  return (
    <div className="relative h-14 w-[140px] [transform-style:preserve-3d] animate-prism-spin">
      {LANGUAGES.map((name, i) => (
        <div
          key={name}
          className="absolute inset-0 flex items-center justify-center rounded-md border border-primary/40 bg-card/95 px-2 text-center font-mono text-xs font-semibold text-foreground [backface-visibility:hidden]"
          style={{ transform: `rotateY(${i * 72}deg) translateZ(${PRISM_RADIUS}px)` }}
        >
          {name}
        </div>
      ))}
    </div>
  );
}

/** One download: the project's files lifting out of their folder. */
function FileFan() {
  const files = [
    { name: "ApiTest.java", x: -54, r: -14 },
    { name: "pom.xml", x: 0, r: 0 },
    { name: ".env.example", x: 54, r: 14 },
  ];
  return (
    <div className="relative h-36 w-56 [transform-style:preserve-3d] [transform:rotateX(18deg)]">
      {files.map((file) => (
        <div
          key={file.name}
          className="absolute bottom-9 left-[calc(50%-48px)] w-24 rounded-md border border-border bg-card px-2 py-3 text-center font-mono text-[10px] shadow-md transition-transform duration-500 [transform:translate3d(var(--x),-6px,0)_rotateZ(var(--r))] group-hover:[transform:translate3d(var(--x),-34px,30px)_rotateZ(var(--r))]"
          style={{ "--x": `${file.x}px`, "--r": `${file.r}deg` } as CSSProperties}
        >
          {file.name}
        </div>
      ))}
      <div className="absolute bottom-0 left-[calc(50%-88px)] h-12 w-44 rounded-lg border border-primary/40 bg-primary/20 shadow-lg backdrop-blur-[1px] [transform:translateZ(20px)]" />
    </div>
  );
}

function Tile({
  title,
  children,
  picture,
}: {
  title: string;
  children: ReactNode;
  picture: ReactNode;
}) {
  return (
    <li className="group [perspective:900px]">
      <div className="flex h-full flex-col rounded-xl border bg-card p-6 transition-all duration-300 hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg">
        <div
          aria-hidden="true"
          className="mb-6 flex h-44 items-center justify-center overflow-hidden rounded-lg bg-muted/40 [perspective:700px]"
        >
          {picture}
        </div>
        <h3 className="mb-1.5 font-mono text-sm font-semibold text-foreground">{title}</h3>
        <p className="text-xs leading-relaxed text-muted-foreground font-sans">{children}</p>
      </div>
    </li>
  );
}

/**
 * Three things that set the app apart, each with a small CSS 3D picture. Decorative pictures are hidden from
 * assistive technology; the text carries the meaning.
 */
export default function Showcase3D() {
  return (
    <ul className="grid max-w-5xl gap-4 mx-auto md:grid-cols-3">
      <Tile title="Many APIs at once" picture={<RequestStack />}>
        Paste several cURL commands, or import a Postman collection or an OpenAPI file, then edit
        each request and generate tests for all of them in one run.
      </Tile>
      <Tile title="Five languages" picture={<LanguagePrism />}>
        REST Assured, Java HttpClient, Playwright in TypeScript or Java, and pytest, each with the
        build file it needs to run.
      </Tile>
      <Tile title="One-click download" picture={<FileFan />}>
        Download All saves the test with its pom.xml, package.json or requirements.txt and the list
        of environment variables to set.
      </Tile>
    </ul>
  );
}
