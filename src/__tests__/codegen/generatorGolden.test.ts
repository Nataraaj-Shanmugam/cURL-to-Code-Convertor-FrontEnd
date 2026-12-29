/**
 * The browser generator against the 3.0 back end's REST Assured generator, on the parser corpus and on
 * bodies that exercise POJOs (fixture written by scripts/golden/gen_generator_golden.py).
 *
 * The outputs are compared after removing the changes 3.1 makes on purpose:
 * - imports are computed from the code, so both sides drop them here (imports.test covers them);
 * - the class has no "_Test" suffix;
 * - timeouts use the parameter names in place of the deprecated CoreConnectionPNames constants;
 * - the request disables redirects unless -L, sends -x proxies, configures the method snippet's timeouts
 *   and hides secrets from the log (these blocks are removed here and tested on their own);
 * - the method snippet sets the base URI and -k on the RequestSpecification (3.0 did that in the UI);
 * - multipart text parts keep their ;type=;
 * - there is no retry loop, and no Excel or Faker dependency in the pom (the app never offered them);
 * - the host is a setting with the request's host as its default;
 * - the "(POJOGenerationError)" detail is gone from the POJO warning.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { generateResponse } from "@/lib/codegen";
import type { CodeGenerationConfig, ParsedCurl } from "@/types/curl";

interface GoldenCase {
  id: string;
  config: Record<string, unknown>;
  generated_code: string;
  pojo_code: string;
  warnings: string[];
  pomXml?: string;
  pom_dependencies?: string;
}
// JSON.parse keeps a "__proto__" key as data (Vite's JSON import drops it).
const data = JSON.parse(
  readFileSync(resolve(__dirname, "../fixtures/generator-golden.json"), "utf-8")
) as {
  requests: Record<string, ParsedCurl>;
  cases: GoldenCase[];
  poms: Record<string, string>;
};

/** Warnings 3.1 adds. */
const NEW_WARNINGS = [
  /--aws-sigv4/,
  /^The (?:client|CA) certificate \(--/,
  /^--noproxy /,
  /^The SOCKS proxy /,
  /^The proxy '.*' could not be read/,
];

function normaliseOld(code: string, contentType?: string): string {
  let out = code
    .split("\n")
    .filter((l) => !/^import /.test(l))
    .join("\n")
    .replace(/^public class (\w+)_Test \{$/m, "public class $1 {")
    .replace(/CoreConnectionPNames\.CONNECTION_TIMEOUT/g, '"http.connection.timeout"')
    .replace(/CoreConnectionPNames\.SO_TIMEOUT/g, '"http.socket.timeout"');
  // 3.0 sent text/xml (and +json / +xml types) as ContentType.XML / JSON, which change the type on the wire;
  // 3.1 sends any type but exactly application/json or application/xml as the header gives it.
  const base = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  if (contentType && base !== "application/json" && base !== "application/xml") {
    out = out.replace(
      / {8}\/\/ Set (?:XML|JSON) content type\n {8}request\.contentType\(ContentType\.(?:XML|JSON)\);/,
      `        // Set content type (from the Content-Type header)\n        request.contentType(${JSON.stringify(contentType)});`
    );
  }
  // 3.0 asserted that every XML response parses as XML; 3.1 leaves that as a commented example, since an API
  // can answer an XML request with JSON or an empty 204.
  out = out
    .replace(/^ {8}XmlPath xmlPath = response\.xmlPath\(\);\n/m, "")
    .replace(
      / {8}\/\/ XML-specific assertions\n {8}\/\/ Example: Verify root element exists\n {8}(\w+)\.assertNotNull\(xmlPath\.get\(""\), /,
      '        // Example XML assertion (customize as needed; it fails when the response is not XML)\n        // $1.assertNotNull(response.xmlPath().get(""), '
    );
  // 3.0 used challenged Basic auth (credentials only after a 401); 3.1 sends them up front, as curl does.
  out = out.replace(/\.auth\(\)\.basic\(/g, ".auth().preemptive().basic(");
  return out.replace(
    / {8}\/\/ Retry configuration:[\s\S]*? {16}response = (.*);\n[\s\S]*? {8}Assert\.assertNotNull\(response, "No response received"\);\n/,
    (_m, call: string) => `        // Execute request\n        Response response = ${call};\n`
  );
}

// 3.0 put @AllArgsConstructor on a class with no fields too, which Lombok rejects (two no-argument
// constructors); 3.1 leaves it off there.
function normaliseOldPojo(code: string | undefined): string | undefined {
  return code?.replace(
    /^([ \t]*)@AllArgsConstructor\n((?:\1@.*\n)*\1(?:public )?(?:static )?class \w+ \{\s*\})/gm,
    "$2"
  );
}

// 3.0 pinned Lombok 1.18.30, which fails on Java 22 and later; 3.2 uses a newer Lombok and names it as the
// annotation processor, since Java 23 and later run only the processors that are named.
const LOMBOK = "1.18.48";
function normaliseOldPom(old: string | undefined): string | undefined {
  const pom = old?.replace(
    /\n\n *<!-- [^\n]* -->\n *<dependency>\n *<groupId>(?:org\.apache\.poi|com\.github\.javafaker)<[\s\S]*?<\/dependency>/g,
    ""
  );
  if (!pom?.includes("<artifactId>lombok</artifactId>")) return pom;
  return pom
    .replace(/(<artifactId>lombok<\/artifactId>\s*<version>)1\.18\.30</g, `$1${LOMBOK}<`)
    .replace(
      /^( *)<encoding>UTF-8<\/encoding>\n/m,
      (line: string, pad: string) =>
        `${line}${pad}<!-- Java 23 and later run only the annotation processors named here; add any others you use -->\n${pad}<annotationProcessorPaths>\n${pad}    <path>\n${pad}        <groupId>org.projectlombok</groupId>\n${pad}        <artifactId>lombok</artifactId>\n${pad}        <version>${LOMBOK}</version>\n${pad}    </path>\n${pad}</annotationProcessorPaths>\n`
    );
}

function normaliseNew(code: string): string {
  const lines = code.split("\n").filter((l) => !/^import /.test(l));
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (
      /^ {8}\/\/ (curl follows redirects only with -L|curl follows a redirect back to the same address|Follow at most \d+ redirects|Send the request through the proxy|Request configuration: )/.test(
        l
      )
    ) {
      while (i < lines.length && lines[i] !== "") i++; // skip the block and its blank line
      continue;
    }
    out.push(l);
  }
  return out
    .join("\n")
    // 3.3 reads the host from a setting whose default is the host itself, through helpers at the class's end.
    .replace(/RestAssured\.baseURI = setting\("BASE_URL", ("(?:\\.|[^"\\])*")\);/, "RestAssured.baseURI = $1;")
    .replace(
      /\n\n {4}\/\*\* A setting that changes by environment[\s\S]*return dotEnvValues;\n {4}\}(?=\n\}$)/,
      ""
    )
    .replace(
      /RequestSpecification request = RestAssured\.given\(\)[^;]*;/,
      "RequestSpecification request = RestAssured.given();"
    )
    .replace(
      // 3.2.1 leaves secrets out of the request log.
      /request(?:\.log\(\)\.(?:method|uri|headers|cookies|body)\(\))+;/,
      "request.log().all();"
    )
    .replace(
      /request\.multiPart\(("(?:\\.|[^"\\])*"), ("(?:\\.|[^"\\])*"), "(?:\\.|[^"\\])*"\);/g,
      "request.multiPart($1, $2);"
    );
}

// 3.0 built a list's item class from the first item only, so later items lost keys (or sent null for a value
// of another type); 3.1 builds it from every item, so these requests' POJO output differs on purpose.
const LIST_ITEMS_MERGED: Record<string, RegExp[]> = {
  "pojo-nested": [
    /private Double total;/,
    /private String note;/,
    /\.total\(7\.0\)/,
    /\.note\("x"\)/,
  ],
  "pojo-keywords": [/private Integer a;/, /private String b;/, /\.b\("y"\)/],
};

function contentTypeOf(parsed: unknown): string | undefined {
  const headers = (parsed as { headers?: Record<string, unknown> }).headers ?? {};
  const entry = Object.entries(headers).find(([k]) => k.toLowerCase() === "content-type");
  return typeof entry?.[1] === "string" ? entry[1] : undefined;
}

describe("REST Assured generator matches the 3.0 back end", () => {
  it.each(data.cases.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    const parsed = data.requests[c.id.split("/")[0]!]!;
    const result = generateResponse(parsed, c.config as unknown as CodeGenerationConfig);
    const warnings = result.warnings ?? [];
    const merged = c.pojo_code ? LIST_ITEMS_MERGED[c.id.split("/")[0]!] : undefined;
    if (merged) {
      const code = `${result.generated_code ?? ""}\n${result.pojo_code ?? ""}`;
      for (const re of merged) expect(code).toMatch(re);
      expect(code).not.toMatch(/\.(?:total|note|a|b)\(null\)/);
    } else {
      expect(normaliseNew(result.generated_code ?? "")).toBe(
        normaliseOld(c.generated_code, contentTypeOf(parsed))
      );
      expect(result.pojo_code ?? "").toBe(normaliseOldPojo(c.pojo_code));
    }
    expect(warnings.filter((w) => !NEW_WARNINGS.some((re) => re.test(w)))).toEqual(
      c.warnings.map((w) => w.replace(" (POJOGenerationError)", ""))
    );
    expect(result.pomXml).toBe(c.pomXml ? normaliseOldPom(data.poms[c.pomXml]) : undefined);
    expect(result.pom_dependencies).toBe(
      c.pom_dependencies ? normaliseOldPom(data.poms[c.pom_dependencies]) : undefined
    );
  });
});
