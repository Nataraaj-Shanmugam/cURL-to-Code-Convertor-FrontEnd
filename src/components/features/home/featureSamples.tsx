// SAMPLES (Powerful Features): the six features with a fuller line each and the scene that shows it, shared by
// sample A (tiles) and sample B (spotlight), plus the mouse tilt both use.
import type { ComponentType, PointerEvent as ReactPointerEvent } from "react";
import {
  Boxes,
  Code2,
  Edit3,
  FileJson,
  Package,
  ShieldCheck,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  BuildScene,
  EditorScene,
  JsonScene,
  ParseScene,
  PojoScene,
  SecretsScene,
  TestsScene,
} from "./FeatureScenes";

export interface FeatureItem {
  id: string;
  icon: LucideIcon;
  title: string;
  line: string;
  Scene: ComponentType;
}

export const FEATURE_ITEMS: FeatureItem[] = [
  {
    id: "parse",
    icon: Code2,
    title: "Smart parsing",
    line: "Paste any cURL, from a terminal or browser DevTools, and it's read into method, URL, headers and body.",
    Scene: ParseScene,
  },
  {
    id: "secrets",
    icon: ShieldCheck,
    title: "Secrets kept out",
    line: "Tokens and passwords are masked on screen and read from environment variables in the test.",
    Scene: SecretsScene,
  },
  {
    id: "editor",
    icon: Edit3,
    title: "Visual editor",
    line: "Change headers, params and body in place, and export it all to JSON as a backup.",
    Scene: EditorScene,
  },
  {
    id: "json",
    icon: FileJson,
    title: "JSON body editor",
    line: "Open nested objects and edit any value in the tree.",
    Scene: JsonScene,
  },
  {
    id: "tests",
    icon: Zap,
    title: "Ready-to-run tests",
    line: "Status checks and logging on failure are written in, so the test runs as soon as you paste it.",
    Scene: TestsScene,
  },
  {
    id: "pojo",
    icon: Boxes,
    title: "Class or method, with POJOs",
    line: "Generate a full test class or just the method, with Lombok POJOs built for the body.",
    Scene: PojoScene,
  },
  {
    id: "build",
    icon: Package,
    title: "Build files included",
    line: "pom.xml, package.json or requirements.txt comes with the test, matching the language you pick.",
    Scene: BuildScene,
  },
];

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Tilts the element toward a mouse pointer (never touch or pen) through --rx/--ry, and moves a glow via --mx/--my. */
export const tiltHandlers = (maxDeg = 8) => ({
  onPointerMove(e: ReactPointerEvent<HTMLElement>) {
    if (e.pointerType !== "mouse" || reducedMotion()) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--ry", `${(x * maxDeg * 2).toFixed(2)}deg`);
    el.style.setProperty("--rx", `${(-y * maxDeg * 1.6).toFixed(2)}deg`);
    el.style.setProperty("--mx", `${((x + 0.5) * 100).toFixed(1)}%`);
    el.style.setProperty("--my", `${((y + 0.5) * 100).toFixed(1)}%`);
  },
  onPointerLeave(e: ReactPointerEvent<HTMLElement>) {
    const el = e.currentTarget;
    el.style.setProperty("--ry", "0deg");
    el.style.setProperty("--rx", "0deg");
  },
});
