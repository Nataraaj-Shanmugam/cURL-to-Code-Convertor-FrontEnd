/**
 * The languages and frameworks code can be generated for. This module holds names only, so the dialogs can list
 * the targets without loading any generator; each generator is loaded when its target is picked (load.ts).
 */
import type { RequestModel } from "../model";

export type TargetId =
  "java-restassured" | "java-httpclient" | "playwright-ts" | "playwright-java" | "python-pytest";

export type TargetLanguage = "java" | "typescript" | "python";

export interface TargetInfo {
  id: TargetId;
  label: string;
  /** One line under the picker. */
  description: string;
  language: TargetLanguage;
  fileExtension: string;
}

export const TARGETS: readonly TargetInfo[] = [
  {
    id: "java-restassured",
    label: "Java · REST Assured",
    description:
      "REST Assured with TestNG or JUnit 5, optional POJOs, and a Maven pom.xml if you ask for one.",
    language: "java",
    fileExtension: "java",
  },
  {
    id: "java-httpclient",
    label: "Java · HttpClient (JDK's own HTTP)",
    description:
      "The JDK's own java.net.http client (Java 11+), with TestNG or JUnit 5 and a pom.xml.",
    language: "java",
    fileExtension: "java",
  },
  {
    id: "playwright-ts",
    label: "Playwright · TypeScript",
    description: "A Playwright API test (no browser needed) and a package.json.",
    language: "typescript",
    fileExtension: "ts",
  },
  {
    id: "playwright-java",
    label: "Playwright · Java",
    description: "Playwright for Java's API request context, with TestNG or JUnit 5 and a pom.xml.",
    language: "java",
    fileExtension: "java",
  },
  {
    id: "python-pytest",
    label: "Python · pytest + requests",
    description: "A pytest test using requests, and a requirements.txt.",
    language: "python",
    fileExtension: "py",
  },
];

export const DEFAULT_TARGET: TargetId = "java-restassured";

export const isTargetId = (value: unknown): value is TargetId =>
  TARGETS.some((t) => t.id === value);

export const targetInfo = (id: TargetId): TargetInfo => TARGETS.find((t) => t.id === id)!;

/** Targets that write Java and run with TestNG or JUnit 5. */
export const usesJavaFramework = (id: TargetId): boolean =>
  id === "java-restassured" || id === "java-httpclient" || id === "playwright-java";

/** One test: a request and what it should answer. */
export interface TestCase {
  model: RequestModel;
  /** Test method name, a valid Java identifier (each target converts it to its own style). */
  name: string;
  statusCode: number;
  /** Shown as a comment above the test (a batch item's name); optional. */
  title?: string;
}

export interface ProjectInfo {
  groupId: string;
  artifactId: string;
  version: string;
}

export interface TargetOptions {
  /** Test class name, a valid Java identifier; the TypeScript and Python file names are made from it. */
  className: string;
  assertStatus: boolean;
  logging: boolean;
  framework: "testng" | "junit5";
  assertResponseTime: boolean;
  maxResponseTimeMs: number;
  javaVersion: "8" | "11" | "17" | "21";
  project: ProjectInfo;
}

export type FileLanguage = TargetLanguage | "xml" | "json";

/** A file of the generated project. */
export interface TargetFile {
  /** Tab id, unique within a result: "test" for the test file, then "build", "testng", "env". */
  tab: string;
  label: string;
  name: string;
  /** Where the file goes in the project; worked out from its name when absent. */
  path?: string;
  content: string;
  /** For syntax highlighting; plain text when absent. */
  language?: FileLanguage;
  /** Where to save the file or how to use it, shown above it. */
  hint?: string;
}

export interface TargetResult {
  files: TargetFile[];
  warnings: string[];
}

/** What a generator module exports. */
export interface TargetModule {
  emit(tests: readonly TestCase[], opts: TargetOptions): TargetResult;
}
