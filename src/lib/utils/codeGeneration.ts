/**
 * Pure helpers for the Code Generation dialog: form state, validation, the request payload
 * (production's contract), result file names and testng.xml.
 */
import type {
  CodeGenerationConfig,
  CodeGenerationResponse,
  DataFormat,
  ParsedCurl,
  PomGenerationConfig,
} from "@/types/curl";
import { javaIdentifierError } from "@/lib/utils/codegenValidation";
import { buildRequestModel } from "@/lib/codegen/model";
import {
  DEFAULT_TARGET,
  usesJavaFramework,
  type FileLanguage,
  type TargetId,
  type TargetOptions,
} from "@/lib/codegen/targets/info";
import { gradleFromPom } from "@/lib/utils/gradle";
import type { BatchResult } from "@/lib/codegen/batch";

/** The class name the generator uses when a request names none (Method-only mode sets none). */
const DEFAULT_SERVICE_NAME = "ApiTest";

export type JavaVersion = PomGenerationConfig["javaVersion"];
export type PomType = PomGenerationConfig["pomType"];

export const JAVA_VERSIONS: readonly JavaVersion[] = ["8", "11", "17", "21"];

export type TestFramework = NonNullable<CodeGenerationConfig["testFramework"]>;

/** Methods that carry no request body, so POJO generation is not offered for them (production: isNonBodyMethod). */
const NON_BODY_METHODS = ["GET", "DELETE", "HEAD", "OPTIONS"];

export const isNonBodyMethod = (method: string | undefined): boolean =>
  NON_BODY_METHODS.includes((method ?? "").toUpperCase());

/** What the user edits. Text inputs stay strings; they are converted when the request is built. */
export interface CodeGenForm {
  /** Language and framework of the generated code. */
  target: TargetId;
  option: "" | "full" | "method";
  className: string;
  methodName: string;
  pojoClassName: string;
  needPojo: boolean;
  assertionRequired: boolean;
  statusCode: string;
  loggingRequired: boolean;
  assertResponseTime: boolean;
  maxResponseTimeMs: string;
  /** Comma separated. */
  testGroups: string;
  generatePom: boolean;
  pomType: PomType;
  javaVersion: JavaVersion;
  groupId: string;
  artifactId: string;
  version: string;
  /** null = use the format detected from the request. */
  dataFormatOverride: DataFormat | null;
  testFramework: TestFramework;
  /** Write the request as one given().when().then() chain. */
  fluentStyle: boolean;
  /** Read tokens, passwords and secret headers from environment variables. */
  secretsAsEnv: boolean;
}

export const DEFAULT_FORM: CodeGenForm = {
  target: DEFAULT_TARGET,
  option: "",
  className: "ApiTest",
  methodName: "testApiRequest",
  pojoClassName: "RequestBody",
  needPojo: false,
  assertionRequired: true,
  statusCode: "200",
  loggingRequired: true,
  assertResponseTime: false,
  maxResponseTimeMs: "2000",
  testGroups: "smoke",
  generatePom: false,
  pomType: "full",
  javaVersion: "11",
  groupId: "com.example",
  artifactId: "rest-assured-tests",
  version: "1.0-SNAPSHOT",
  dataFormatOverride: null,
  testFramework: "testng",
  fluentStyle: false,
  secretsAsEnv: true,
};

// Production's fixed values for the fields it has no control for.
const POM_NAME = "REST Assured Test Project";
const POM_DESCRIPTION = "Automated REST API tests using REST Assured";
const TEST_DESCRIPTION = "Generated REST-Assured test";

export type FormField =
  | "option"
  | "className"
  | "methodName"
  | "pojoClassName"
  | "statusCode"
  | "maxResponseTimeMs"
  | "groupId"
  | "artifactId"
  | "version";

/** Fields that live in the collapsed "Maven & advanced" section. */
export const ADVANCED_FIELDS: readonly FormField[] = [
  "maxResponseTimeMs",
  "groupId",
  "artifactId",
  "version",
];

/** REST Assured has its own generator with POJOs, method snippets and an optional pom; the other targets do not. */
export const isRestAssured = (form: Pick<CodeGenForm, "target">): boolean =>
  form.target === "java-restassured";

/** A Java target other than REST Assured: it always writes a full pom.xml. */
export const isPlainJavaTarget = (form: Pick<CodeGenForm, "target">): boolean =>
  !isRestAssured(form) && usesJavaFramework(form.target);

/** What is generated: the other targets always write a whole test file. */
export const effectiveOption = (form: CodeGenForm): CodeGenForm["option"] =>
  isRestAssured(form) ? form.option : "full";

/** The POM coordinates are asked for when a full POM is produced for a full class. */
export const needsCoordinates = (form: CodeGenForm): boolean =>
  isPlainJavaTarget(form) ||
  (isRestAssured(form) && form.generatePom && form.option === "full" && form.pomType === "full");

export interface FormContext {
  pojoDisabled: boolean;
}

const identifierError = (value: string): string | undefined =>
  javaIdentifierError(value) ?? undefined;

/**
 * Errors for the fields that are in use right now. Derived from the form each time, never stored, so a field that
 * is hidden (class name in Method-only mode, POJO name with POJO off, ...) can never block Generate.
 */
export function validateForm(
  form: CodeGenForm,
  ctx: FormContext
): Partial<Record<FormField, string>> {
  const errors: Partial<Record<FormField, string>> = {};
  const option = effectiveOption(form);
  if (!option) errors.option = "Choose what to generate";
  if (option === "full") {
    const e = identifierError(form.className);
    if (e) errors.className = e;
  }
  const methodError = identifierError(form.methodName);
  if (methodError) errors.methodName = methodError;

  if (isRestAssured(form) && form.needPojo && !ctx.pojoDisabled) {
    const e = identifierError(form.pojoClassName);
    if (e) errors.pojoClassName = e;
  }
  if (form.assertionRequired) {
    const code = Number(form.statusCode);
    if (!form.statusCode.trim() || !Number.isInteger(code) || code < 100 || code > 599) {
      errors.statusCode = "Enter a status code between 100 and 599";
    }
  }
  if (form.assertResponseTime) {
    const ms = Number(form.maxResponseTimeMs);
    if (!form.maxResponseTimeMs.trim() || !Number.isFinite(ms) || ms <= 0) {
      errors.maxResponseTimeMs = "Enter a maximum response time above 0 ms";
    }
  }
  if (needsCoordinates(form)) {
    if (!form.groupId.trim()) errors.groupId = "Required";
    if (!form.artifactId.trim()) errors.artifactId = "Required";
    if (!form.version.trim()) errors.version = "Required";
  }
  return errors;
}

export function parseTestGroups(value: string): string[] {
  return value
    .split(",")
    .map((g) => g.trim())
    .filter(Boolean);
}

/** The config handed to the browser generator (generateResponse in src/lib/codegen). */
export function buildGenerateConfig(
  form: CodeGenForm,
  opts: { dataFormat: DataFormat; pojoDisabled: boolean }
): CodeGenerationConfig {
  if (!form.option) throw new Error("A generation type is required");
  const needPojo = form.needPojo && !opts.pojoDisabled;
  const maxMs = Number(form.maxResponseTimeMs);
  const config: CodeGenerationConfig = {
    option: form.option,
    // The class name is hidden in Method-only mode, so it is neither validated nor set (the generator defaults it).
    ...(form.option === "full" ? { serviceName: form.className.trim() } : {}),
    methodName: form.methodName.trim(),
    assertionRequired: form.assertionRequired,
    statusCode: form.statusCode,
    loggingRequired: form.loggingRequired,
    needPojo,
    useFluentApi: form.fluentStyle,
    testFramework: form.testFramework,
    secretsAsEnv: form.secretsAsEnv,
    testGroups: parseTestGroups(form.testGroups),
    testPriority: 1,
    testDescription: TEST_DESCRIPTION,
    assertResponseTime: form.assertResponseTime,
    maxResponseTimeMs: form.maxResponseTimeMs.trim() && Number.isFinite(maxMs) ? maxMs : undefined,
    generatePom: form.generatePom,
    dataFormat: opts.dataFormat,
    pomConfig: form.generatePom
      ? {
          // A method snippet has no project of its own, so it only ever gets a dependency list.
          pomType: form.option === "method" ? "dependencies_only" : form.pomType,
          projectInfo: {
            groupId: form.groupId.trim(),
            artifactId: form.artifactId.trim(),
            version: form.version.trim(),
            name: POM_NAME,
            description: POM_DESCRIPTION,
          },
          includeJunit: form.testFramework === "junit5",
          includeAllure: false,
          includeLogging: true,
          includeCommonsIo: false,
          javaVersion: form.javaVersion,
        }
      : undefined,
  };
  if (needPojo) config.pojoClassName = form.pojoClassName.trim();
  return config;
}

/** The Maven project name offered for a language, until the user types one. */
export const defaultArtifactId = (target: TargetId): string =>
  target === "java-restassured" ? "rest-assured-tests" : "api-tests";

/** The options a target other than REST Assured takes. */
export function targetOptions(form: CodeGenForm): TargetOptions {
  const maxMs = Number(form.maxResponseTimeMs);
  // The live preview's form keeps the REST Assured name whatever the language.
  const artifactId =
    form.artifactId.trim() === DEFAULT_FORM.artifactId
      ? defaultArtifactId(form.target)
      : form.artifactId.trim();
  return {
    className: form.className.trim() || DEFAULT_SERVICE_NAME,
    assertStatus: form.assertionRequired,
    logging: form.loggingRequired,
    framework: form.testFramework,
    assertResponseTime: form.assertResponseTime,
    maxResponseTimeMs: Number.isFinite(maxMs) && maxMs > 0 ? maxMs : 2000,
    javaVersion: form.javaVersion,
    project: { groupId: form.groupId.trim(), artifactId, version: form.version.trim() },
  };
}

/**
 * Code for a target other than REST Assured. Its generator is loaded only now, so the targets nobody picks are
 * never downloaded.
 */
export async function generateForTarget(
  form: CodeGenForm,
  parsed: ParsedCurl
): Promise<GeneratedResult> {
  const { loadTarget } = await import("@/lib/codegen/targets/load");
  const target = await loadTarget(form.target);
  const model = buildRequestModel(parsed, { secrets: form.secretsAsEnv ? "env" : "inline" });
  const opts = targetOptions(form);
  const out = target.emit(
    [{ model, name: form.methodName.trim(), statusCode: Number(form.statusCode) || 200 }],
    opts
  );
  return resultFromTarget(out, opts.className, form.methodName.trim());
}

/** A GeneratedResult that carries a target's files. */
export function resultFromTarget(
  out: { files: ResultFile[]; warnings: string[] },
  serviceName: string,
  methodName: string
): GeneratedResult {
  return {
    option: "full",
    serviceName,
    methodName,
    testCode: out.files.find((f) => f.tab === "test")?.content ?? "",
    pojoCode: "",
    pomXml: "",
    pomIsFull: false,
    warnings: out.warnings,
    envExample: out.files.find((f) => f.tab === "env")?.content ?? "",
    testngXml: "",
    testngFileName: "testng.xml",
    testngHint: "",
    files: out.files,
  };
}

// ── generated result ─────────────────────────────────────────────────────────

/** "test", "pojo", "pom", "testng" and "env" for REST Assured; a target's own tab ids (such as "build") otherwise. */
export type ResultTab = string;

/** File name of the list of environment variables the generated code reads. */
export const ENV_FILE_NAME = ".env.example";

/** How to give the tests their secrets; the same words on every target's .env.example tab. */
export const ENV_FILE_HINT =
  "The tests read these secrets from environment variables, or from a .env file in the folder you run them from: copy this file to .env and fill in the values. Keep .env out of version control.";

export interface GeneratedResult {
  option: "full" | "method";
  serviceName: string;
  methodName: string;
  testCode: string;
  pojoCode: string;
  pomXml: string;
  /** True when pomXml is a complete project file rather than a dependency list. */
  pomIsFull: boolean;
  warnings: string[];
  /** Names of the environment variables the code reads, one `NAME=` per line; empty when it reads none. */
  envExample: string;
  /** testng.xml to go with a full POM for a TestNG test; empty otherwise. */
  testngXml: string;
  testngFileName: string;
  testngHint: string;
  /** Every file, in tab order, for a target other than REST Assured (which builds its files from the fields). */
  files?: ResultFile[];
}

/**
 * Test code, POJOs, POM and warnings from a generation response. A method generated on its own already carries the
 * request's host and -k (the emitter adds them), so it does not run against localhost.
 */
export function readGenerateResponse(
  response: CodeGenerationResponse,
  config: CodeGenerationConfig
): GeneratedResult {
  const testCode = response.generated_code || response.complete_code || "";
  const pojoCode =
    response.pojo_code ||
    (response.pojo_classes ? Object.values(response.pojo_classes).join("\n\n") : "");
  const pomXml = response.pomXml || "";
  const pomIsFull = !!pomXml && config.pomConfig?.pomType === "full";
  return {
    option: config.option,
    serviceName: config.serviceName ?? DEFAULT_SERVICE_NAME,
    methodName: config.methodName,
    testCode,
    pojoCode,
    pomXml,
    pomIsFull,
    warnings: response.warnings ?? [],
    envExample: response.env_example ?? "",
    ...testngFiles(
      testCode,
      pomIsFull ? pomXml : "",
      config.serviceName ?? DEFAULT_SERVICE_NAME,
      config.testFramework
    ),
  };
}

/**
 * testng.xml, its file name and where to save it, to go with a full POM (`fullPom`); empty without one, and
 * empty for a JUnit 5 test, which Maven runs without a suite file.
 */
export function testngFiles(
  testCode: string,
  fullPom: string,
  serviceName: string,
  framework: TestFramework = "testng"
): Pick<GeneratedResult, "testngXml" | "testngFileName" | "testngHint"> {
  const withSuite = !!fullPom && framework === "testng";
  const suite = withSuite ? suiteFileFromPom(fullPom) : undefined;
  return {
    testngXml: withSuite ? buildTestngXml(testCode, serviceName) : "",
    testngFileName: suite ? suite.split("/").pop()! : "testng.xml",
    testngHint: suite
      ? `The generated pom.xml runs ${suite}. Save this file at that path, relative to pom.xml, then run mvn test.`
      : "Save this file next to pom.xml. If the pom does not already list it, add " +
        "<suiteXmlFiles><suiteXmlFile>testng.xml</suiteXmlFile></suiteXmlFiles> to the maven-surefire-plugin configuration, then run mvn test.",
  };
}

const TYPE_DECLARATION =
  /^\s*public\s+(?:(?:abstract|final|static)\s+)*(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/gm;

/** Names of the public top-level types declared in Java source. */
/** Public top-level type names; nested types (e.g. `public static class Address`) are skipped. */
export function publicTypeNames(code: string): string[] {
  return [...code.matchAll(TYPE_DECLARATION)]
    .filter((m) => braceDepth(code, m.index ?? 0) === 0)
    .map((m) => m[1]!);
}

/** Brace depth at `end`, ignoring braces inside string/char literals and comments. */
function braceDepth(code: string, end: number): number {
  let depth = 0;
  for (let i = 0; i < end; i++) {
    const c = code[i];
    if (c === "/" && code[i + 1] === "/") {
      i = code.indexOf("\n", i);
      if (i === -1) break;
    } else if (c === "/" && code[i + 1] === "*") {
      i = code.indexOf("*/", i + 2);
      if (i === -1) break;
      i++;
    } else if (c === '"' || c === "'") {
      for (i++; i < end && code[i] !== c; i++) if (code[i] === "\\") i++;
    } else if (c === "{") depth++;
    else if (c === "}") depth--;
  }
  return depth;
}

const PACKAGE_DECLARATION = /^\s*package\s+([\w.]+)\s*;/m;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** A TestNG suite that runs the generated test class. */
export function buildTestngXml(testCode: string, serviceName: string): string {
  const pkg = PACKAGE_DECLARATION.exec(testCode)?.[1];
  const type = publicTypeNames(testCode)[0] ?? serviceName;
  const fqn = pkg ? `${pkg}.${type}` : type;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE suite SYSTEM "https://testng.org/testng-1.0.dtd">
<suite name="API Tests">
    <test name="${escapeXml(type)}">
        <classes>
            <class name="${escapeXml(fqn)}"/>
        </classes>
    </test>
</suite>
`;
}

/** The suite file a pom's surefire configuration points at, if any. */
export function suiteFileFromPom(pomXml: string): string | undefined {
  const path = /<suiteXmlFile>\s*([^<\s][^<]*?)\s*<\/suiteXmlFile>/.exec(pomXml)?.[1];
  return path && !path.includes("${") ? path : undefined;
}

export interface ResultFile {
  tab: ResultTab;
  name: string;
  content: string;
  /** Tab label; the file name when absent. */
  label?: string;
  /** Where the file goes in the project; worked out from its name when absent. */
  path?: string;
  language?: FileLanguage;
  /** Where to save the file or how to use it. */
  hint?: string;
}

/**
 * The files of a result. Java files are named after the public class inside them (a file named differently from
 * its class does not compile); the {Service}_Test / {Service}_Model names are the fallback.
 */
export function resultFiles(result: GeneratedResult): ResultFile[] {
  if (result.files) return withGradle(result.files);
  const files: ResultFile[] = [];
  if (result.testCode) {
    const type = publicTypeNames(result.testCode)[0];
    const name =
      result.option === "full"
        ? `${type ?? `${result.serviceName}_Test`}.java`
        : `${type ?? result.methodName}.java`;
    files.push({ tab: "test", name, content: result.testCode });
  }
  if (result.pojoCode) {
    const types = publicTypeNames(result.pojoCode);
    files.push({
      tab: "pojo",
      name: types.length === 1 ? `${types[0]}.java` : `${result.serviceName}_Model.java`,
      content: result.pojoCode,
    });
  }
  if (result.pomXml) {
    files.push({
      tab: "pom",
      name: result.pomIsFull ? "pom.xml" : "pom-dependencies.xml",
      content: result.pomXml,
    });
  }
  if (result.testngXml)
    files.push({ tab: "testng", name: result.testngFileName, content: result.testngXml });
  if (result.envExample)
    files.push({ tab: "env", name: ENV_FILE_NAME, content: result.envExample });
  return withGradle(files);
}

const GRADLE_HINT =
  "The same project as pom.xml, for Gradle: Download All saves both, with the tests under src/test/java. Run gradle test in that folder.";

/** `files` with a build.gradle after a full pom.xml, so the project builds with Gradle as well as Maven. */
function withGradle(files: ResultFile[]): ResultFile[] {
  if (files.some((f) => f.path)) return files;
  const at = files.findIndex((f) => f.name === "pom.xml");
  if (at < 0 || files.some((f) => f.name === "build.gradle")) return files;
  const gradle = gradleFromPom(files[at]!.content);
  if (!gradle) return files;
  return [
    ...files.slice(0, at + 1),
    { tab: "gradle", name: "build.gradle", content: gradle, hint: GRADLE_HINT },
    ...files.slice(at + 1),
  ];
}

/**
 * A Generate All result as the dialog shows and downloads it: a target's own files, or REST Assured's combined
 * class with its pom.xml, testng.xml and .env.example.
 */
export function resultFromBatch(
  r: Pick<BatchResult, "code" | "pomXml" | "pomIsFull" | "envExample" | "warnings"> & {
    files?: ResultFile[];
  },
  className: string,
  framework: TestFramework
): GeneratedResult {
  return r.files
    ? resultFromTarget({ files: r.files, warnings: r.warnings }, className, className)
    : {
        option: "method",
        serviceName: className,
        methodName: className,
        testCode: r.code,
        pojoCode: "",
        pomXml: r.pomXml,
        pomIsFull: r.pomIsFull,
        warnings: r.warnings,
        envExample: r.envExample,
        ...testngFiles(r.code, r.pomIsFull ? r.pomXml : "", className, framework),
      };
}

type ProjectKind = "java" | "typescript" | "python";

/** The kind of project the files make up, which Download All saves as one .zip; null for loose files. */
export function projectKind(files: readonly ResultFile[]): ProjectKind | null {
  const has = (name: string) => files.some((f) => f.name === name);
  if (has("pom.xml") && files.some((f) => f.name.endsWith(".java"))) return "java";
  if (has("package.json")) return "typescript";
  if (has("requirements.txt")) return "python";
  return null;
}

/** Where a file goes in a downloaded Java project: Java sources under src/test/java, where Maven and Gradle look. */
export const projectPath = (file: ResultFile): string =>
  file.path ?? (file.name.endsWith(".java") ? `src/test/java/${file.name}` : file.name);

/** What each kind of project writes when it is installed and run. */
const BUILD_OUTPUT: Record<ProjectKind, string[]> = {
  java: ["target/", "build/", ".gradle/"],
  typescript: ["node_modules/", "test-results/", "playwright-report/", "blob-report/"],
  python: ["__pycache__/", ".pytest_cache/", ".venv/", "venv/"],
};

/** Keeps every .env file but the example, and the build and report folders, out of version control. */
const gitignore = (kind: ProjectKind): string =>
  [".env*", "!.env*.example", ...BUILD_OUTPUT[kind], ""].join("\n");

/**
 * What "Download All" saves: one .zip (named `zipName`, or after the class for a project, with Java tests under
 * src/test/java so mvn test and gradle test find them), or else each file on its own.
 */
export function downloadPlan(
  result: GeneratedResult,
  zipName?: string
): { zip: string | null; files: Array<{ path: string; content: string }> } {
  const files = downloadAllFiles(result);
  const kind = projectKind(files);
  const base = (result.serviceName ?? "").trim().replace(/[^\w.-]+/g, "") || "api-tests";
  // A suite's files know their places, and its .gitignore is one of them.
  if (files.some((f) => f.path))
    return {
      zip: zipName ?? `${base}.zip`,
      files: files.map((f) => ({ path: projectPath(f), content: f.content })),
    };
  // Without a pom.xml the .zip is no project, but its .env.example still asks for a .env file.
  const ignores = kind ?? (zipName && files.some((f) => f.name.startsWith(".env")) ? "java" : null);
  return {
    zip: zipName ?? (kind ? `${base}.zip` : null),
    files: [
      ...files.map((f) => ({ path: kind === "java" ? projectPath(f) : f.name, content: f.content })),
      ...(ignores ? [{ path: ".gitignore", content: gitignore(ignores) }] : []),
    ],
  };
}

/** Files that "Download All" saves: a dependency list is a fragment, not a project file, so it is left out. */
export function downloadAllFiles(result: GeneratedResult): ResultFile[] {
  // A dependencies-only pom (pom-dependencies.xml) is a fragment to paste, not a file to save, in either layout.
  // Judged by the file itself: a per-request result carries its full pom.xml in `files` without pomIsFull.
  return resultFiles(result).filter((f) => f.tab !== "pom" || f.name === "pom.xml");
}

export function downloadTextFile(name: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
}

/** A signature that changes whenever the request changes, so a result for an older request can be dropped. */
export function requestSignature(parsed: ParsedCurl): string {
  return JSON.stringify(parsed);
}
