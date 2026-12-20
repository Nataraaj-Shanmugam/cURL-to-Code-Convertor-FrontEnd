// Powerful Features: each feature with its line and the scene that shows it at work.
import type { ComponentType } from "react";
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
    line: "Status checks and logging are written in, so the test runs as soon as you paste it.",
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
