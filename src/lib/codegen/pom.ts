/**
 * pom.xml for a generated REST Assured project: a full POM, or the dependencies and plugins to paste into
 * an existing one. A port of the 3.0 back end's PomGenerator and dependencies.yaml (same versions and order).
 */
import type { DataFormat, PomProjectInfo } from "@/types/curl";

interface Dependency {
  groupId: string;
  artifactId: string;
  version: string;
  comment: string;
}

const V = {
  rest_assured: "5.4.0",
  testng: "7.9.0",
  junit: "5.10.1",
  jackson_databind: "2.16.1",
  jackson_xml: "2.16.1",
  lombok: "1.18.48",
  maven_surefire: "3.2.3",
  maven_compiler: "3.12.1",
  slf4j: "2.0.9",
  logback: "1.4.14",
  hamcrest: "2.2",
  json_path: "5.4.0",
  xml_path: "5.4.0",
  json_schema_validator: "5.4.0",
  commons_io: "2.15.1",
  allure_testng: "2.25.0",
  extent_reports: "5.1.1",
  apache_poi: "5.2.5",
  java_faker: "1.0.2",
  jaxb_api: "2.3.1",
  jaxb_runtime: "4.0.5",
  jakarta_api: "4.0.2",
  xmlunit_core: "2.9.1",
  xmlunit_matchers: "2.9.1",
} as const;

/** Java 8 versions, matched by the version string they replace (first match wins, as in 3.0). */
const JAVA8_VERSIONS: Array<[string, string]> = [
  [V.testng, "7.5.1"],
  [V.logback, "1.2.13"],
  [V.jaxb_runtime, "2.3.9"],
];

const dep = (
  groupId: string,
  artifactId: string,
  version: string,
  comment: string
): Dependency => ({
  groupId,
  artifactId,
  version,
  comment,
});

const LOMBOK = dep("org.projectlombok", "lombok", V.lombok, "Lombok - Reduce boilerplate code");
const DATABIND = dep(
  "com.fasterxml.jackson.core",
  "jackson-databind",
  V.jackson_databind,
  "Jackson - JSON serialization/deserialization"
);
const JACKSON_XML = dep(
  "com.fasterxml.jackson.dataformat",
  "jackson-dataformat-xml",
  V.jackson_xml,
  "Jackson XML - XML data format support"
);
const JAXB_RUNTIME = dep(
  "org.glassfish.jaxb",
  "jaxb-runtime",
  V.jaxb_runtime,
  "JAXB Runtime - XML binding implementation"
);

const POJO_DEPS: Record<DataFormat, Dependency[]> = {
  json: [
    DATABIND,
    LOMBOK,
    dep("io.rest-assured", "json-path", V.json_path, "JSON Path support for REST Assured"),
    dep(
      "io.rest-assured",
      "json-schema-validator",
      V.json_schema_validator,
      "JSON Schema validation"
    ),
  ],
  xml: [
    JACKSON_XML,
    LOMBOK,
    dep("io.rest-assured", "xml-path", V.xml_path, "XML Path support for REST Assured"),
    JAXB_RUNTIME,
    dep(
      "jakarta.xml.bind",
      "jakarta.xml.bind-api",
      V.jakarta_api,
      "Jakarta API - XML binding implementation"
    ),
  ],
  both: [DATABIND, JACKSON_XML, LOMBOK, JAXB_RUNTIME],
};

export interface PomOptions {
  pomType: "full" | "dependencies_only";
  projectInfo?: Partial<PomProjectInfo>;
  needPojo: boolean;
  dataFormat: DataFormat;
  includeJunit?: boolean;
  includeAllure?: boolean;
  includeExtent?: boolean;
  includeExcel?: boolean;
  includeFaker?: boolean;
  includeLogging?: boolean;
  includeCommonsIo?: boolean;
  includeXmlUnit?: boolean;
  includeJaxb?: boolean;
  javaVersion?: string;
  parallelExecution?: string;
  threadCount?: number;
}

/** '11' -> 11, '1.8' -> 8, anything else -> 11. */
export function javaMajor(version: unknown): number {
  let text = String(version || "11").trim();
  if (text.startsWith("1.")) text = text.slice(2);
  const digits = (text.split(".")[0] ?? "").replace(/\D/g, "");
  return digits ? Number(digits) : 11;
}

export function collectDependencies(opts: PomOptions): Dependency[] {
  const java = javaMajor(opts.javaVersion ?? "11");
  const includeJaxb =
    !!opts.includeJaxb || ((opts.dataFormat === "xml" || opts.dataFormat === "both") && java >= 11);
  let all: Dependency[] = [
    dep(
      "io.rest-assured",
      "rest-assured",
      V.rest_assured,
      "REST Assured - REST API testing framework"
    ),
  ];
  all.push(
    ...(opts.includeJunit
      ? [
          dep("org.junit.jupiter", "junit-jupiter-api", V.junit, "JUnit 5 API"),
          dep("org.junit.jupiter", "junit-jupiter-engine", V.junit, "JUnit 5 Engine"),
          dep("org.junit.jupiter", "junit-jupiter-params", V.junit, "JUnit 5 Parameterized Tests"),
        ]
      : [dep("org.testng", "testng", V.testng, "TestNG - Testing framework")])
  );
  if (opts.needPojo) all.push(...POJO_DEPS[opts.dataFormat]);
  if (includeJaxb)
    all.push(
      dep(
        "jakarta.xml.bind",
        "jakarta.xml.bind-api",
        V.jakarta_api,
        "Jakarta XML Binding (JAXB) API"
      ),
      JAXB_RUNTIME
    );
  if (opts.includeXmlUnit)
    all.push(
      dep("org.xmlunit", "xmlunit-core", V.xmlunit_core, "XMLUnit Core - XML comparison utilities"),
      dep(
        "org.xmlunit",
        "xmlunit-matchers",
        V.xmlunit_matchers,
        "XMLUnit Matchers - Hamcrest matchers for XML"
      )
    );
  all.push(dep("org.hamcrest", "hamcrest", V.hamcrest, "Hamcrest - Matchers for assertions"));
  if (opts.includeLogging ?? true)
    all.push(
      dep("org.slf4j", "slf4j-api", V.slf4j, "SLF4J - Logging facade"),
      dep("ch.qos.logback", "logback-classic", V.logback, "Logback - Logging implementation")
    );
  if (opts.includeAllure)
    all.push(
      dep("io.qameta.allure", "allure-testng", V.allure_testng, "Allure - Test reporting framework")
    );
  if (opts.includeExtent)
    all.push(
      dep("com.aventstack", "extentreports", V.extent_reports, "Extent Reports - Test reporting")
    );
  if (opts.includeExcel)
    all.push(
      dep("org.apache.poi", "poi", V.apache_poi, "Apache POI - Excel support"),
      dep("org.apache.poi", "poi-ooxml", V.apache_poi, "Apache POI - XLSX support")
    );
  if (opts.includeFaker)
    all.push(
      dep("com.github.javafaker", "javafaker", V.java_faker, "Java Faker - Test data generation")
    );
  if (opts.includeCommonsIo)
    all.push(dep("commons-io", "commons-io", V.commons_io, "Apache Commons IO - File utilities"));

  if (java < 11)
    all = all.map((d) => {
      if (d.groupId === "jakarta.xml.bind" && d.artifactId === "jakarta.xml.bind-api")
        return dep("javax.xml.bind", "jaxb-api", V.jaxb_api, "JAXB API (javax.xml.bind, Java 8)");
      const java8 = JAVA8_VERSIONS.find(([from]) => from === d.version);
      return java8 ? { ...d, version: java8[1] } : d;
    });

  const seen = new Set<string>();
  return all.filter((d) => {
    const key = `${d.groupId}:${d.artifactId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const xmlEscape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

interface Plugin {
  groupId: string;
  artifactId: string;
  version: string;
  comment: string;
  configuration?: Array<[string, string | string[] | Dependency]>;
}

function collectPlugins(opts: PomOptions, deps: Dependency[]): Plugin[] {
  const java = opts.javaVersion ?? "11";
  const compiler: Array<[string, string | string[] | Dependency]> = [
    ["source", java],
    ["target", java],
    ["encoding", "UTF-8"],
  ];
  // Java 23 and later run annotation processors only when they are named, so Lombok is listed here.
  const lombok = deps.find((d) => d.artifactId === "lombok");
  if (lombok) compiler.push(["annotationProcessorPaths", lombok]);
  const surefire: Array<[string, string | string[]]> = [
    ["parallel", opts.parallelExecution ?? "methods"],
    ["threadCount", String(opts.threadCount ?? 3)],
  ];
  if (!opts.includeJunit) surefire.push(["suiteXmlFiles", ["testng.xml"]]);
  const plugins: Plugin[] = [
    {
      groupId: "org.apache.maven.plugins",
      artifactId: "maven-compiler-plugin",
      version: V.maven_compiler,
      comment: "Maven Compiler Plugin",
      configuration: compiler,
    },
    {
      groupId: "org.apache.maven.plugins",
      artifactId: "maven-surefire-plugin",
      version: V.maven_surefire,
      comment: "Maven Surefire Plugin - Test execution",
      configuration: surefire,
    },
  ];
  if (opts.includeAllure)
    plugins.push({
      groupId: "io.qameta.allure",
      artifactId: "allure-maven",
      version: V.allure_testng,
      comment: "Allure Maven Plugin",
    });
  return plugins;
}

function depLines(deps: Dependency[], pad: string): string[] {
  const out: string[] = [];
  for (const d of deps)
    out.push(
      "",
      `${pad}<!-- ${d.comment} -->`,
      `${pad}<dependency>`,
      `${pad}    <groupId>${d.groupId}</groupId>`,
      `${pad}    <artifactId>${d.artifactId}</artifactId>`,
      `${pad}    <version>${d.version}</version>`,
      `${pad}</dependency>`
    );
  return out;
}

function pluginLines(plugins: Plugin[], pad: string): string[] {
  const out: string[] = [];
  for (const p of plugins) {
    out.push(
      "",
      `${pad}<!-- ${p.comment} -->`,
      `${pad}<plugin>`,
      `${pad}    <groupId>${p.groupId}</groupId>`,
      `${pad}    <artifactId>${p.artifactId}</artifactId>`,
      `${pad}    <version>${p.version}</version>`
    );
    if (p.configuration) {
      out.push(`${pad}    <configuration>`);
      for (const [key, value] of p.configuration) {
        if (typeof value === "object" && !Array.isArray(value)) {
          out.push(
            `${pad}        <!-- Java 23 and later run only the annotation processors named here; add any others you use -->`,
            `${pad}        <${key}>`,
            `${pad}            <path>`,
            `${pad}                <groupId>${value.groupId}</groupId>`,
            `${pad}                <artifactId>${value.artifactId}</artifactId>`,
            `${pad}                <version>${value.version}</version>`,
            `${pad}            </path>`,
            `${pad}        </${key}>`
          );
        } else if (Array.isArray(value)) {
          out.push(`${pad}        <${key}>`);
          for (const item of value)
            out.push(`${pad}            <suiteXmlFile>${item}</suiteXmlFile>`);
          out.push(`${pad}        </${key}>`);
        } else out.push(`${pad}        <${key}>${value}</${key}>`);
      }
      out.push(`${pad}    </configuration>`);
    }
    out.push(`${pad}</plugin>`);
  }
  return out;
}

export function generatePom(opts: PomOptions): string {
  const deps = collectDependencies(opts);
  const plugins = collectPlugins(opts, deps);
  if (opts.pomType !== "full") {
    return [
      "<!-- ============================================ -->",
      "<!-- Add these dependencies to your pom.xml -->",
      "<!-- ============================================ -->",
      "<dependencies>",
      ...depLines(deps, "    "),
      "</dependencies>",
      "",
      "<!-- ============================================ -->",
      "<!-- Recommended Maven Plugins -->",
      "<!-- ============================================ -->",
      "<build>",
      "    <plugins>",
      ...pluginLines(plugins, "        "),
      "    </plugins>",
      "</build>",
    ].join("\n");
  }
  const info = opts.projectInfo ?? {};
  const field = (value: string | undefined, fallback: string) =>
    xmlEscape(String(value || fallback));
  const java = opts.javaVersion ?? "11";
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<project xmlns="http://maven.apache.org/POM/4.0.0"',
    '         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0',
    '         http://maven.apache.org/xsd/maven-4.0.0.xsd">',
    "    <modelVersion>4.0.0</modelVersion>",
    "",
    `    <groupId>${field(info.groupId, "com.example")}</groupId>`,
    `    <artifactId>${field(info.artifactId, "rest-assured-tests")}</artifactId>`,
    `    <version>${field(info.version, "1.0-SNAPSHOT")}</version>`,
    `    <name>${field(info.name, "REST Assured Test Project")}</name>`,
    `    <description>${field(info.description, "Automated REST API tests using REST Assured")}</description>`,
    "",
    "    <properties>",
    `        <maven.compiler.source>${java}</maven.compiler.source>`,
    `        <maven.compiler.target>${java}</maven.compiler.target>`,
    "        <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>",
    "    </properties>",
    "",
    "    <dependencies>",
    ...depLines(deps, "        "),
    "    </dependencies>",
    "",
    "    <build>",
    "        <plugins>",
    ...pluginLines(plugins, "            "),
    "        </plugins>",
    "    </build>",
    "",
    "</project>",
  ].join("\n");
}
