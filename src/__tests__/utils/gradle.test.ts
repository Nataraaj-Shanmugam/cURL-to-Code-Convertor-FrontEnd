import { describe, expect, it } from "vitest";
import { generatePom } from "@/lib/codegen/pom";
import { javaPom } from "@/lib/codegen/targets/javaProject";
import { gradleFromPom } from "@/lib/utils/gradle";

const PROJECT = { groupId: "com.example", artifactId: "api-tests", version: "1.0-SNAPSHOT" };

describe("gradleFromPom", () => {
  it("copies a REST Assured pom's dependencies, Java version and TestNG", () => {
    const pom = generatePom({
      pomType: "full",
      needPojo: true,
      dataFormat: "json",
      includeJunit: false,
      includeLogging: true,
      javaVersion: "17",
    });
    const gradle = gradleFromPom(pom)!;
    expect(gradle).toContain("testImplementation 'io.rest-assured:rest-assured:5.4.0'");
    expect(gradle).toContain("testImplementation 'org.testng:testng:7.9.0'");
    // Lombok runs as an annotation processor only from the processor path
    expect(gradle).toMatch(/testCompileOnly 'org\.projectlombok:lombok:[\d.]+'/);
    expect(gradle).toMatch(/testAnnotationProcessor 'org\.projectlombok:lombok:[\d.]+'/);
    expect(gradle).toContain("sourceCompatibility = JavaVersion.VERSION_17");
    expect(gradle).toContain("useTestNG()");
    expect(gradle).toContain("mavenCentral()");
  });

  it("uses the JUnit Platform, with its launcher, for a JUnit 5 project on Java 8", () => {
    const pom = javaPom(
      {
        className: "A",
        assertStatus: true,
        logging: true,
        framework: "junit5",
        assertResponseTime: false,
        maxResponseTimeMs: 0,
        javaVersion: "8",
        project: PROJECT,
      },
      "8",
      [],
      "Tests"
    ).content;
    const gradle = gradleFromPom(pom)!;
    expect(gradle).toContain("useJUnitPlatform()");
    expect(gradle).toContain("testImplementation 'org.junit.jupiter:junit-jupiter:5.10.1'");
    expect(gradle).toContain("testRuntimeOnly 'org.junit.platform:junit-platform-launcher:1.10.1'");
    expect(gradle).toContain("sourceCompatibility = JavaVersion.VERSION_1_8");
    expect(gradle).toContain("group = 'com.example'");
  });

  it("reads XML entities in the coordinates and quotes them for Groovy", () => {
    const pom = javaPom(
      {
        className: "A",
        assertStatus: true,
        logging: true,
        framework: "testng",
        assertResponseTime: false,
        maxResponseTimeMs: 0,
        javaVersion: "17",
        project: { groupId: "com.o'neil&co", artifactId: "x", version: "1" },
      },
      "17",
      [],
      "Tests"
    ).content;
    expect(pom).toContain("com.o'neil&amp;co");
    expect(gradleFromPom(pom)).toContain("group = 'com.o\\'neil&co'");
    expect(gradleFromPom(pom)).toContain("exceptionFormat = 'full'");
  });

  it("returns null for a dependency list that is not a project file", () => {
    expect(gradleFromPom("<dependencies><dependency></dependency></dependencies>")).toBeNull();
  });
});
