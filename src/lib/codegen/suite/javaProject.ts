/** Build files, README and CI workflow of a Java suite project. */
import { gradleFromPom } from "@/lib/utils/gradle";
import type { TargetFile } from "../targets/info";
import {
  envFiles,
  fence,
  flagsOf,
  frameworkEnvFiles,
  ignoreFile,
  readme,
  workflowFile,
} from "./files";
import { p12Name, type SuitePlan } from "./plan";

interface Dependency {
  comment: string;
  id: string;
}

const xml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A tag as both test runners take it on the command line: JUnit refuses spaces and these signs, TestNG splits at a comma. */
export const javaTag = (tag: string) => tag.trim().replace(/[\s,()&|!]+/g, "-");

export function javaBuildFiles(
  plan: SuitePlan,
  supportFolder: string,
  /** The files go into the user's own project, which has its build files. */
  framework: boolean
): TargetFile[] {
  const { settings, suite } = plan;
  const junit = settings.framework === "junit5";
  const target = settings.target;
  const java =
    target === "java-httpclient" && settings.javaVersion === "8" ? "11" : settings.javaVersion;
  const flags = flagsOf(plan);
  const dependencies: Dependency[] = [
    ...(target === "java-restassured"
      ? [
          { comment: "Sends the requests", id: "io.rest-assured:rest-assured:5.4.0" },
          { comment: "Checks", id: "org.hamcrest:hamcrest:2.2" },
        ]
      : target === "playwright-java"
        ? [{ comment: "Sends the requests", id: "com.microsoft.playwright:playwright:1.66.0" }]
        : []),
    ...(flags.has("json")
      ? [
          {
            comment: "Reads and writes JSON",
            id: "com.fasterxml.jackson.core:jackson-databind:2.16.1",
          },
        ]
      : []),
    ...(flags.has("schema")
      ? [
          {
            comment: "Checks an answer against a JSON Schema",
            id: "com.networknt:json-schema-validator:1.5.6",
          },
        ]
      : []),
    ...(settings.pojos && target === "java-restassured"
      ? [{ comment: "Builders of the classes in models/", id: "org.projectlombok:lombok:1.18.38" }]
      : []),
    junit
      ? { comment: "Runs the tests", id: "org.junit.jupiter:junit-jupiter:5.10.1" }
      : { comment: "Runs the tests", id: `org.testng:testng:${java === "8" ? "7.5.1" : "7.9.0"}` },
    ...(settings.allure
      ? [
          {
            comment: "Allure report",
            id: `io.qameta.allure:allure-${junit ? "junit5" : "testng"}:2.29.1`,
          },
        ]
      : []),
  ];
  const release = java === "8" ? "1.8" : java;
  const p = settings.project;
  const pom = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<project xmlns="http://maven.apache.org/POM/4.0.0"',
    '         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 http://maven.apache.org/xsd/maven-4.0.0.xsd">',
    "    <modelVersion>4.0.0</modelVersion>",
    "",
    `    <groupId>${xml(p.groupId || "com.example")}</groupId>`,
    `    <artifactId>${xml(p.artifactId.trim().replace(/[^\w.-]+/g, "-") || "api-tests")}</artifactId>`,
    `    <version>${xml(p.version || "1.0-SNAPSHOT")}</version>`,
    `    <name>${xml(suite.name || "API tests")}</name>`,
    "",
    "    <properties>",
    `        <maven.compiler.source>${release}</maven.compiler.source>`,
    `        <maven.compiler.target>${release}</maven.compiler.target>`,
    "        <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>",
    "    </properties>",
    "",
    "    <dependencies>",
    ...dependencies.flatMap(({ comment, id }) => {
      const [group, artifact, version] = id.split(":");
      return [
        `        <!-- ${comment} -->`,
        "        <dependency>",
        `            <groupId>${group}</groupId>`,
        `            <artifactId>${artifact}</artifactId>`,
        `            <version>${version}</version>`,
        "            <scope>test</scope>",
        "        </dependency>",
      ];
    }),
    "    </dependencies>",
    "",
    "    <build>",
    "        <plugins>",
    "            <plugin>",
    "                <groupId>org.apache.maven.plugins</groupId>",
    "                <artifactId>maven-compiler-plugin</artifactId>",
    "                <version>3.12.1</version>",
    "            </plugin>",
    "            <plugin>",
    "                <groupId>org.apache.maven.plugins</groupId>",
    "                <artifactId>maven-surefire-plugin</artifactId>",
    "                <version>3.2.3</version>",
    ...(junit
      ? [
          "                <configuration>",
          "                    <!-- The report shows each data case by its name. -->",
          '                    <statelessTestsetReporter implementation="org.apache.maven.plugin.surefire.extensions.junit5.JUnit5Xml30StatelessReporter">',
          "                        <usePhrasedTestCaseMethodName>true</usePhrasedTestCaseMethodName>",
          "                    </statelessTestsetReporter>",
          "                </configuration>",
        ]
      : []),
    "            </plugin>",
    "        </plugins>",
    "    </build>",
    "</project>",
    "",
  ].join("\n");
  const pick = (method: string) => [
    `${method} {`,
    "        // gradle test -Dgroups=smoke runs one tag",
    "        def groups = System.getProperty('groups')",
    "        if (groups) {",
    `            ${junit ? "includeTags" : "includeGroups"}(*groups.split(','))`,
    "        }",
    "    }",
  ];
  const gradle = gradleFromPom(pom)!.replace(
    junit ? "useJUnitPlatform()" : "useTestNG()",
    pick(junit ? "useJUnitPlatform" : "useTestNG").join("\n")
  );
  const files: TargetFile[] = [
    {
      tab: "build",
      label: "pom.xml",
      name: "pom.xml",
      path: "pom.xml",
      language: "xml",
      content: pom,
      hint: "Download All saves the project as a .zip: run mvn test in its folder.",
    },
    {
      tab: "gradle",
      label: "build.gradle",
      name: "build.gradle",
      path: "build.gradle",
      content: gradle,
      hint: "The same project for Gradle: run gradle test in its folder.",
    },
  ];
  if (settings.allure)
    files.push({
      tab: "allure",
      label: "allure.properties",
      name: "allure.properties",
      path: "src/test/resources/allure.properties",
      content: "allure.results.directory=target/allure-results\n",
    });
  const notes = (own?: { folder: string; needs: string[] }) =>
    readme(plan, {
      install: [],
      run: "mvn test",
      tagName: javaTag,
      runTag: (tag) => `mvn test -Dgroups=${tag}`,
      parallel: junit
        ? "To run test classes side by side, add `-Djunit.jupiter.execution.parallel.enabled=true -Djunit.jupiter.execution.parallel.mode.default=same_thread -Djunit.jupiter.execution.parallel.mode.classes.default=concurrent`."
        : "To run test classes side by side, add `-Dparallel=classes -DthreadCount=4`.",
      report: `Gradle works too: \`gradle test\`. The reports are in \`target/surefire-reports\`${settings.allure ? ", and Allure's results in `target/allure-results`: `allure serve target/allure-results` opens them" : ""}.`,
      certificate: certificateNotes(plan),
      supportFolder,
      customFile: flags.has("signed") ? `${supportFolder}/Custom.java` : null,
      ...(own && { framework: own }),
    });
  if (framework)
    return [
      notes({
        folder: supportFolder.replace(/\/support$/, ""),
        needs: [
          "These libraries, with test scope:",
          "",
          ...dependencies.map((d) => `- \`${d.id}\``),
        ],
      }),
      ...frameworkEnvFiles(plan, supportFolder.replace(/\/support$/, "")),
    ];
  files.push(
    ...envFiles(plan),
    notes(),
    ignoreFile(["target/", "build/", ".gradle/", ...(settings.allure ? ["allure-report/"] : [])])
  );
  if (settings.workflow)
    files.push(
      workflowFile(
        plan,
        {
          setup: [
            "- uses: actions/setup-java@v4",
            "  with:",
            "    distribution: temurin",
            `    java-version: ${java === "8" ? "8" : java}`,
            "    cache: maven",
          ],
          run: 'mvn --batch-mode test ${TAG:+"-Dgroups=$TAG"}',
          reportPath: settings.allure ? "target/*-re*" : "target/surefire-reports",
        },
        javaTag
      )
    );
  return files;
}

function certificateNotes(plan: SuitePlan): string[] {
  const out: string[] = [];
  const pw = plan.settings.target === "playwright-java";
  const told = new Set<string>();
  for (const { certificate: c } of plan.connections) {
    const files = JSON.stringify([c?.cert, c?.key, c?.ca]);
    if (!c || told.has(files)) continue;
    told.add(files);
    if (c.cert && !pw && !c.p12)
      out.push(
        `Java reads the client certificate from a .p12 file. Make \`${p12Name(c.cert)}\` once, with the password of the key, or none when it has none:`,
        "",
        ...fence([
          `openssl pkcs12 -export -in ${c.cert}${c.key ? ` -inkey ${c.key}` : ""} -out ${p12Name(c.cert)}`,
        ])
      );
    else if (c.cert)
      out.push(`- \`${c.cert}\`${c.key ? ` and \`${c.key}\`` : ""}: the client certificate`);
    if (c.ca)
      out.push(
        ...(pw
          ? [
              "",
              `The API's certificate comes from a private authority. Tell Playwright about it: \`NODE_EXTRA_CA_CERTS=${c.ca} mvn test\`.`,
            ]
          : [`- \`${c.ca}\`: the private certificate authority`])
      );
  }
  return out;
}
