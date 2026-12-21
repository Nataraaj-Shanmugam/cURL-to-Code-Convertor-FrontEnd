/**
 * build.gradle for a generated Maven project: the same dependencies, Java version and test framework as its
 * pom.xml, so the tests run with `gradle test` as well as `mvn test`. Read from the pom the generators wrote
 * (one <dependency> per block, versions written out), not from any pom.
 */

interface PomDependency {
  groupId: string;
  artifactId: string;
  version: string;
}

/** The text of `<name>` in `block`, with XML entities read. */
const tag = (block: string, name: string): string =>
  (new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(block)?.[1] ?? "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** A Groovy single-quoted string. */
const groovy = (text: string): string => `'${text.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

/** Gradle's JavaVersion constant for a Maven release ("8", "1.8", "17"). */
function javaVersionConstant(release: string): string {
  const major = release.replace(/^1\./, "");
  return /^\d+$/.test(major)
    ? `JavaVersion.VERSION_${major === "8" ? "1_8" : major}`
    : "JavaVersion.VERSION_11";
}

/** The build.gradle that matches `pom` (a full pom.xml), or null when `pom` is not a full project file. */
export function gradleFromPom(pom: string): string | null {
  if (!/<modelVersion>/.test(pom)) return null;
  const depsSection = /<dependencies>([\s\S]*?)<\/dependencies>/.exec(pom)?.[1] ?? "";
  const deps: PomDependency[] = [
    ...depsSection.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g),
  ].map((m) => ({
    groupId: tag(m[1]!, "groupId"),
    artifactId: tag(m[1]!, "artifactId"),
    version: tag(m[1]!, "version"),
  }));
  const junit = deps.some((d) => d.groupId === "org.junit.jupiter");
  const release =
    tag(pom, "maven.compiler.release") ||
    tag(pom, "maven.compiler.source") ||
    tag(pom, "source") ||
    "11";
  const group = tag(
    pom.replace(/<parent>[\s\S]*?<\/parent>|<dependencies>[\s\S]*$/g, ""),
    "groupId"
  );
  const version = tag(
    pom.replace(/<parent>[\s\S]*?<\/parent>|<dependencies>[\s\S]*$/g, ""),
    "version"
  );

  const lines: string[] = [];
  for (const d of deps) {
    const coords = groovy(`${d.groupId}:${d.artifactId}${d.version ? `:${d.version}` : ""}`);
    if (d.artifactId === "lombok") {
      // Gradle runs annotation processors only from the processor path.
      lines.push(`    testCompileOnly ${coords}`, `    testAnnotationProcessor ${coords}`);
    } else lines.push(`    testImplementation ${coords}`);
  }
  const jupiter = deps.find((d) => d.groupId === "org.junit.jupiter")?.version;
  if (junit && jupiter && /^5\./.test(jupiter))
    // Gradle 9 needs the JUnit Platform launcher on the test runtime path (5.x.y pairs with launcher 1.x.y).
    lines.push(
      `    testRuntimeOnly 'org.junit.platform:junit-platform-launcher:${jupiter.replace(/^5\./, "1.")}'`
    );

  const javaVersion = javaVersionConstant(release);
  return [
    "// The same project as pom.xml, for Gradle: run the tests with `gradle test`.",
    "plugins {",
    "    id 'java'",
    "}",
    "",
    ...(group ? [`group = ${groovy(group)}`] : []),
    ...(version ? [`version = ${groovy(version)}`] : []),
    ...(group || version ? [""] : []),
    "java {",
    `    sourceCompatibility = ${javaVersion}`,
    `    targetCompatibility = ${javaVersion}`,
    "}",
    "",
    "repositories {",
    "    mavenCentral()",
    "}",
    "",
    "dependencies {",
    ...lines,
    "}",
    "",
    "tasks.withType(JavaCompile).configureEach {",
    "    options.encoding = 'UTF-8'",
    "}",
    "",
    "test {",
    `    ${junit ? "useJUnitPlatform()" : "useTestNG()"}`,
    "    testLogging {",
    "        events 'passed', 'skipped', 'failed'",
    "        exceptionFormat = 'full'",
    "        showStandardStreams = true",
    "    }",
    "}",
    "",
  ].join("\n");
}
