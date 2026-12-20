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
    line: "Paste a cURL from a terminal or DevTools; get method, URL, headers and body.",
    Scene: ParseScene,
  },
  {
    id: "secrets",
    icon: ShieldCheck,
    title: "Secrets kept out",
    line: "Tokens are masked on screen and read from environment variables.",
    Scene: SecretsScene,
  },
  {
    id: "editor",
    icon: Edit3,
    title: "Visual editor",
    line: "Edit headers, params and body in place; export it all to JSON.",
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
    line: "A status check and logging are written in, so there's nothing to add.",
    Scene: TestsScene,
  },
  {
    id: "pojo",
    icon: Boxes,
    title: "Class or method, with POJOs",
    line: "For REST Assured: a full class or just the method, with Lombok POJOs.",
    Scene: PojoScene,
  },
  {
    id: "build",
    icon: Package,
    title: "Build files included",
    line: "package.json, requirements.txt or pom.xml, to match your language.",
    Scene: BuildScene,
  },
];
