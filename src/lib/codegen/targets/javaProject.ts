/**
 * What the Java targets share: a Maven pom.xml for TestNG or JUnit 5, testng.xml, Java string literals that
 * stay under the class file's constant limit, and the env() helper for secrets.
 */
import { fieldIdentifier, isJavaKeyword, javaString } from "../java";
import type { RequestModel, Val } from "../model";
import type { TargetFile, TargetOptions } from "./info";

const V = {
  testng: "7.9.0",
  testngJava8: "7.5.1",
  junit: "5.10.1",
  surefire: "3.2.3",
  compiler: "3.12.1",
};

export interface MavenDependency {
  groupId: string;
  artifactId: string;
  version: string;
  comment: string;
}

const xmlText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A complete pom.xml that compiles the test and runs it with `mvn test`. */
export function javaPom(
  opts: TargetOptions,
  javaVersion: string,
  extra: MavenDependency[],
  description: string
): TargetFile {
  const testng = opts.framework === "testng";
  const deps: MavenDependency[] = [
    ...extra,
    testng
      ? {
          groupId: "org.testng",
          artifactId: "testng",
          version: javaVersion === "8" ? V.testngJava8 : V.testng,
          comment: "TestNG",
        }
      : {
          groupId: "org.junit.jupiter",
          artifactId: "junit-jupiter",
          version: V.junit,
          comment: "JUnit 5",
        },
  ];
  const release = javaVersion === "8" ? "1.8" : javaVersion;
  const p = opts.project;
  const content = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<project xmlns="http://maven.apache.org/POM/4.0.0"',
    '         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 http://maven.apache.org/xsd/maven-4.0.0.xsd">',
    "    <modelVersion>4.0.0</modelVersion>",
    "",
    `    <groupId>${xmlText(p.groupId || "com.example")}</groupId>`,
    `    <artifactId>${xmlText(p.artifactId || "api-tests")}</artifactId>`,
    `    <version>${xmlText(p.version || "1.0-SNAPSHOT")}</version>`,
    `    <description>${xmlText(description)}</description>`,
    "",
    "    <properties>",
    `        <maven.compiler.source>${release}</maven.compiler.source>`,
    `        <maven.compiler.target>${release}</maven.compiler.target>`,
    "        <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>",
    "    </properties>",
    "",
    "    <dependencies>",
    ...deps.flatMap((d) => [
      `        <!-- ${xmlText(d.comment)} -->`,
      "        <dependency>",
      `            <groupId>${d.groupId}</groupId>`,
      `            <artifactId>${d.artifactId}</artifactId>`,
      `            <version>${d.version}</version>`,
      "            <scope>test</scope>",
      "        </dependency>",
    ]),
    "    </dependencies>",
    "",
    "    <build>",
    "        <plugins>",
    "            <plugin>",
    "                <groupId>org.apache.maven.plugins</groupId>",
    "                <artifactId>maven-compiler-plugin</artifactId>",
    `                <version>${V.compiler}</version>`,
    "            </plugin>",
    "            <plugin>",
    "                <groupId>org.apache.maven.plugins</groupId>",
    "                <artifactId>maven-surefire-plugin</artifactId>",
    `                <version>${V.surefire}</version>`,
    ...(testng
      ? [
          "                <configuration>",
          "                    <suiteXmlFiles>",
          "                        <suiteXmlFile>testng.xml</suiteXmlFile>",
          "                    </suiteXmlFiles>",
          "                </configuration>",
        ]
      : []),
    "            </plugin>",
    "        </plugins>",
    "    </build>",
    "</project>",
    "",
  ].join("\n");
  return {
    tab: "build",
    label: "pom.xml",
    name: "pom.xml",
    content,
    language: "xml",
    hint: `Save pom.xml in the project folder and the test class under src/test/java, then run mvn test.${testng ? " The pom runs testng.xml, so save that next to pom.xml." : ""}`,
  };
}

/** testng.xml that runs `className`, for a TestNG project. */
export function testngFile(className: string): TargetFile {
  return testngSuiteFile([className]);
}

/** A testng.xml that runs every class in `classNames`, in order, as one suite. */
export function testngSuiteFile(
  classNames: readonly string[],
  hint = "Save this file next to pom.xml; the pom runs it."
): TargetFile {
  const testName = classNames.length === 1 ? classNames[0]! : "API Tests";
  return {
    tab: "testng",
    label: "testng.xml",
    name: "testng.xml",
    language: "xml",
    hint,
    content: [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE suite SYSTEM "https://testng.org/testng-1.0.dtd">',
      '<suite name="API Tests">',
      `    <test name="${xmlText(testName)}">`,
      "        <classes>",
      ...classNames.map((name) => `            <class name="${xmlText(name)}"/>`),
      "        </classes>",
      "    </test>",
      "</suite>",
      "",
    ].join("\n"),
  };
}

/** A Java string constant holds at most 65535 bytes; 10,000 characters stay below that. */
const LITERAL_CHUNK = 10_000;

/** A Java expression for `text`: one literal, or String.join of literals when it is long. */
export function javaLongString(text: string, indent: string): string {
  const chars = Array.from(text);
  if (chars.length <= LITERAL_CHUNK) return javaString(text);
  const parts: string[] = [];
  for (let i = 0; i < chars.length; i += LITERAL_CHUNK)
    parts.push(chars.slice(i, i + LITERAL_CHUNK).join(""));
  return `String.join("",\n${parts.map((p) => `${indent}    ${javaString(p)}`).join(",\n")})`;
}

/** A Java expression for a value with secrets: "Bearer " + env("API_TOKEN"). */
export function javaVal(v: Val): string {
  const parts = v
    .filter((p) => p !== "")
    .map((p) => (typeof p === "string" ? javaString(p) : `env(${javaString(p.env)})`));
  return parts.length ? parts.join(" + ") : '""';
}

/** The env() helper every Java test with secrets declares. */
export const JAVA_ENV_HELPER = [
  "    /** Reads a secret from the environment; the test fails with a clear message when it is not set. */",
  "    private static String env(String name) {",
  "        String value = System.getenv(name);",
  "        if (value == null) {",
  '            throw new IllegalStateException("Set the " + name + " environment variable");',
  "        }",
  "        return value;",
  "    }",
];

/** `Assert.assertEquals(actual, expected, message)` (TestNG) or `assertEquals(expected, actual, message)` (JUnit). */
export function javaAssertEquals(
  framework: "testng" | "junit5",
  actual: string,
  expected: string,
  message: string
): string {
  return framework === "testng"
    ? `Assert.assertEquals(${actual}, ${expected}, ${javaString(message)});`
    : `Assertions.assertEquals(${expected}, ${actual}, ${javaString(message)});`;
}

export function javaAssertTrue(
  framework: "testng" | "junit5",
  condition: string,
  message: string
): string {
  return framework === "testng"
    ? `Assert.assertTrue(${condition}, ${message});`
    : `Assertions.assertTrue(${condition}, ${message});`;
}

/** The Java version a target that needs at least `min` uses, with a warning when the chosen one is older. */
export function atLeastJava(chosen: string, min: number, what: string, warnings: string[]): string {
  if (Number(chosen) >= min) return chosen;
  warnings.push(
    `${what} needs Java ${min} or later, so the pom.xml targets Java ${min} instead of ${chosen}.`
  );
  return String(min);
}

export type JavaPiece = { text: string } | { expr: string };

/** A query string written at generation time, with each secret value encoded when the test runs. */
export function queryExpr(query: RequestModel["query"]): JavaPiece[] {
  const out: JavaPiece[] = [];
  query.forEach(([name, value], i) => {
    out.push({ text: `${i ? "&" : "?"}${encodeURIComponent(name)}=` });
    for (const p of value) {
      if (typeof p === "string") out.push({ text: encodeURIComponent(p) });
      else out.push({ expr: `enc(env(${javaString(p.env)}))` });
    }
  });
  return out;
}

/** Joins literal and expression pieces into one Java expression. */
export function concat(pieces: JavaPiece[]): string {
  const merged: JavaPiece[] = [];
  for (const p of pieces) {
    const last = merged[merged.length - 1];
    if ("text" in p && last && "text" in last) last.text += p.text;
    else if (!("text" in p) || p.text) merged.push({ ...p });
  }
  if (!merged.length) return '""';
  return merged.map((p) => ("text" in p ? javaString(p.text) : p.expr)).join(" + ");
}

/** A local variable for a path parameter: the name itself when it is a valid Java name (userId stays userId). */
export function javaParamLocal(param: string, used: Set<string>): string {
  if (/^[A-Za-z_$][\w$]*$/.test(param) && !isJavaKeyword(param) && !used.has(param)) {
    used.add(param);
    return param;
  }
  return fieldIdentifier(param, used);
}
