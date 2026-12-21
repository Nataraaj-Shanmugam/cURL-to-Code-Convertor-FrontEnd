import type { CSSProperties, ReactNode } from "react";
import { CheckCircle2, Download, FileArchive } from "lucide-react";
import { MethodBadge } from "@/components/ui/method-badge";

const LANGUAGES = [
  "REST Assured",
  "Java HttpClient",
  "Playwright TS",
  "Playwright Java",
  "pytest",
] as const;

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

/**
 * All five targets at once, as a stack of cards in depth; the lit card moves down the stack in turn, so
 * every name stays readable while the picture still moves. Reduced motion leaves the first card lit.
 */
function LanguageStack() {
  return (
    <ol className="relative flex w-48 flex-col gap-1.5 [transform-style:preserve-3d] [transform:rotateX(28deg)_rotateZ(-8deg)] transition-transform duration-500 group-hover:[transform:rotateX(16deg)_rotateZ(-4deg)]">
      {LANGUAGES.map((name, i) => (
        <li
          key={name}
          className="relative rounded-md border border-border bg-card px-3 py-1.5 text-center font-mono text-[11px] font-semibold text-foreground shadow-sm"
          style={{ transform: `translateZ(${i * 6}px)` }}
        >
          {name}
          <span
            className={`absolute inset-0 flex items-center justify-center rounded-md bg-primary text-primary-foreground shadow-lg shadow-primary/30 animate-cycle-5 ${i === 0 ? "cycle-first" : ""}`}
            style={{ "--i": i } as CSSProperties}
          >
            {name}
          </span>
        </li>
      ))}
    </ol>
  );
}

const ZIP_FILES = ["ApiTest.java", "pom.xml", "testng.xml", ".env.example"] as const;

/**
 * One download: a Download All button over a .zip filling up, its files checking in one after another while the
 * bar fills, then the loop starts again. Reduced motion shows the finished .zip with every file in it.
 */
function ZipDownload() {
  return (
    <div className="w-48 [transform:rotateX(14deg)_rotateZ(-3deg)] transition-transform duration-500 group-hover:[transform:rotateX(6deg)_rotateZ(-1deg)]">
      <div className="mb-2 flex justify-center">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[11px] font-semibold text-primary-foreground shadow-md shadow-primary/30">
          <Download className="h-3.5 w-3.5 animate-arrow-bob" />
          Download All
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border border-border bg-card shadow-lg">
        <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
          <FileArchive className="h-3.5 w-3.5 text-primary" />
          <span className="font-mono text-[10px] font-semibold">api-tests.zip</span>
        </div>
        <div className="h-1 bg-muted">
          <div className="h-full origin-left bg-primary animate-zip-fill" />
        </div>
        <ul className="space-y-1 px-3 py-2">
          {ZIP_FILES.map((name) => (
            <li
              key={name}
              className="flex items-center gap-1.5 font-mono text-[10px] animate-zip-file"
            >
              <CheckCircle2 className="h-3 w-3 shrink-0 text-primary" />
              {name}
            </li>
          ))}
        </ul>
      </div>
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
      <Tile title="Five languages" picture={<LanguageStack />}>
        REST Assured, Java HttpClient, Playwright in TypeScript or Java, and pytest, each with the
        build file it needs to run.
      </Tile>
      <Tile title="One-click download" picture={<ZipDownload />}>
        Download All saves the test with its build file (for REST Assured, when you ask for one) and
        the list of environment variables to set.
      </Tile>
    </ul>
  );
}
