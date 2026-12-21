import type { CSSProperties } from "react";
import { FileArchive } from "lucide-react";
import { MethodBadge } from "@/components/ui/method-badge";

/*
 * The three pictures of "Built for whole API suites", drawn in one shared 3D angle so they read as one set.
 * They are decorative: the text beside them carries the meaning, so callers hide them from assistive technology.
 * With reduced motion every animation stops on the resting state set in the markup.
 */

/** The angle every scene is seen from, slightly from above and from the right. */
export const SCENE_ANGLE = "[transform:rotateX(14deg)_rotateY(-20deg)]";

const REQUESTS = [
  { method: "GET", path: "/users" },
  { method: "POST", path: "/orders" },
  { method: "PUT", path: "/orders/7" },
  { method: "DELETE", path: "/carts/9" },
];

/** Many requests: request cards stacked in depth over the sources they came from. */
export function RequestLayers() {
  return (
    <div className={`relative h-40 w-52 [transform-style:preserve-3d] ${SCENE_ANGLE}`}>
      {/* The sources, as a pane at the back */}
      <div
        className="absolute inset-x-2 top-0 flex h-full items-end justify-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 pb-2"
        style={{ transform: "translateZ(-40px)" }}
      >
        {["cURL", "Postman", "OpenAPI"].map((source) => (
          <span
            key={source}
            className="rounded bg-card px-1.5 py-0.5 font-mono text-[9px] font-semibold text-primary shadow-sm"
          >
            {source}
          </span>
        ))}
      </div>
      {REQUESTS.map((r, i) => (
        <div
          key={r.path}
          className="absolute left-0 flex w-44 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 shadow-lg animate-layer-breathe"
          style={
            {
              top: `${i * 26}px`,
              left: `${i * 8}px`,
              "--z": `${i * 14}px`,
              "--i": i,
              transform: `translateZ(${i * 14}px)`,
            } as CSSProperties
          }
        >
          <MethodBadge method={r.method} />
          <span className="font-mono text-xs">{r.path}</span>
        </div>
      ))}
    </div>
  );
}

export const LANGUAGES = [
  "REST Assured",
  "Java HttpClient",
  "Playwright TS",
  "Playwright Java",
  "pytest",
] as const;

/** Each face of the drum is this tall; the radius puts five faces edge to edge round the drum. */
const FACE_PX = 36;
const RADIUS_PX = Math.round(FACE_PX / 2 / Math.tan(Math.PI / LANGUAGES.length));

/**
 * Five languages: a drum with one language on each face, turning to the next face every 2 seconds, so one
 * name faces the reader at a time. Reduced motion leaves REST Assured at the front.
 */
export function LanguageDrum() {
  return (
    <div className={`relative h-40 w-52 [transform-style:preserve-3d] ${SCENE_ANGLE}`}>
      {/* The axle's ends, so the drum reads as a solid that turns */}
      <div
        className="absolute left-1/2 top-1/2 -ml-[86px] -mt-[22px] h-11 w-3 rounded-full bg-primary/40"
        style={{ transform: "translateZ(-4px)" }}
      />
      <div
        className="absolute left-1/2 top-1/2 ml-[74px] -mt-[22px] h-11 w-3 rounded-full bg-primary/40"
        style={{ transform: "translateZ(-4px)" }}
      />
      <div
        className="absolute left-1/2 top-1/2 h-0 w-0 [transform-style:preserve-3d] animate-drum-turn"
        style={{ transform: "rotateX(0deg)" }}
      >
        {LANGUAGES.map((name, i) => (
          <div
            key={name}
            className="absolute flex w-40 items-center justify-center rounded-md border border-primary bg-primary font-mono text-xs font-semibold text-primary-foreground shadow-md [backface-visibility:hidden]"
            style={{
              height: `${FACE_PX}px`,
              left: "-80px",
              top: `${-FACE_PX / 2}px`,
              transform: `rotateX(${-i * (360 / LANGUAGES.length)}deg) translateZ(${RADIUS_PX}px)`,
            }}
          >
            {name}
          </div>
        ))}
      </div>
      {/* Its shadow on the floor */}
      <div
        className="absolute bottom-3 left-1/2 h-4 w-40 -translate-x-1/2 rounded-[50%] bg-foreground/10 blur-md"
        style={{ transform: "translateZ(-30px)" }}
      />
    </div>
  );
}

export const ZIP_FILES = ["ApiTest.java", "pom.xml", "build.gradle", ".env.example"] as const;

/**
 * One download: an open box (the .zip) with the project's files dropping into it one after another. Reduced
 * motion shows every file standing in the box.
 */
export function ZipBox() {
  const w = 132;
  const h = 64;
  const d = 64;
  const face = "absolute border border-primary/40 bg-card";
  return (
    <div className={`relative h-40 w-52 [transform-style:preserve-3d] ${SCENE_ANGLE}`}>
      <div
        className="absolute left-1/2 top-[62%] [transform-style:preserve-3d]"
        style={{ transform: "rotateX(-18deg) rotateY(28deg)" }}
      >
        {/* Back and sides first, then the files, then the front, so the files stand inside the box */}
        <div
          className={`${face} bg-muted`}
          style={{
            width: w,
            height: h,
            left: -w / 2,
            top: -h / 2,
            transform: `translateZ(${-d / 2}px)`,
          }}
        />
        <div
          className={`${face} bg-muted`}
          style={{
            width: d,
            height: h,
            left: -d / 2,
            top: -h / 2,
            transform: `rotateY(90deg) translateZ(${-w / 2}px)`,
          }}
        />
        <div
          className={`${face} bg-muted`}
          style={{
            width: d,
            height: h,
            left: -d / 2,
            top: -h / 2,
            transform: `rotateY(90deg) translateZ(${w / 2}px)`,
          }}
        />
        {ZIP_FILES.map((name, i) => (
          <div
            key={name}
            className="absolute rounded border border-border bg-background px-1.5 py-1 font-mono text-[9px] font-semibold shadow-sm animate-file-drop"
            style={
              {
                width: 86,
                left: -43 + (i % 2) * 12 - 6,
                top: -h / 2 - 14 - i * 3,
                transform: `translateZ(${d / 2 - 12 - i * 13}px)`,
                "--z": `${d / 2 - 12 - i * 13}px`,
                "--i": i,
              } as CSSProperties
            }
          >
            {name}
          </div>
        ))}
        <div
          className={`${face} flex items-center justify-center gap-1.5 bg-primary text-primary-foreground`}
          style={{
            width: w,
            height: h,
            left: -w / 2,
            top: -h / 2,
            transform: `translateZ(${d / 2}px)`,
          }}
        >
          <FileArchive className="h-4 w-4" />
          <span className="font-mono text-[11px] font-semibold">api-tests.zip</span>
        </div>
      </div>
    </div>
  );
}

export interface SuiteItem {
  kicker: string;
  title: string;
  text: string;
  Picture: () => JSX.Element;
}

export const SUITE_ITEMS: SuiteItem[] = [
  {
    kicker: "Collections",
    title: "Many APIs at once",
    text: "Paste several cURL commands, or import a Postman collection or an OpenAPI file, then edit each request and generate tests for all of them in one run.",
    Picture: RequestLayers,
  },
  {
    kicker: "Targets",
    title: "Five languages",
    text: "REST Assured, Java HttpClient, Playwright in TypeScript or Java, and pytest, each with the build file it needs to run.",
    Picture: LanguageDrum,
  },
  {
    kicker: "Download",
    title: "One-click download",
    text: "Download All saves every file at once. A Java project comes as one .zip, ready for mvn test or gradle test, with .env.example listing the secrets to fill in.",
    Picture: ZipBox,
  },
];
