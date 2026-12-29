/** Requests that reach the API as the command sent them, in every target. */
import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import type { TargetId } from "@/lib/codegen";
import { generateSuite } from "@/lib/codegen/suite";
import { EMPTY_TABLE } from "@/lib/design/cases";
import { emptySuite } from "@/lib/design/defaults";
import { DEFAULT_SUITE_SETTINGS, suiteJob } from "@/lib/design/generateSettings";
import { parseCurlCommand } from "@/lib/utils/parseCurlBatch";
import { holdsSecret, redactBodyString, redactCurlString } from "@/lib/utils/redaction";
import type { CaseTable } from "@/types/design";
import type { SuiteSettings } from "@/lib/codegen/suite";

const TARGET_IDS: TargetId[] = [
  "playwright-ts",
  "playwright-java",
  "python-pytest",
  "java-restassured",
  "java-httpclient",
];

async function suite(
  target: TargetId,
  curl: string,
  more: Partial<SuiteSettings> = {},
  cases?: CaseTable
) {
  const parsed = parseCurl(curl);
  const item = {
    id: "a",
    name: "upload",
    originalCurl: curl,
    parsed: { ...parsed, ...(cases && { test_design: { cases } }) },
    baseline: parsed,
  };
  const result = await generateSuite(
    suiteJob([item], emptySuite("s"), { ...DEFAULT_SUITE_SETTINGS, target, ...more })
  );
  return {
    all: result.files.map((f) => f.content).join("\n"),
    warnings: result.warnings.join("\n"),
  };
}

const RAW = `curl https://a.example.com/batch -H 'Content-Type: multipart/mixed; boundary=b1' --data-binary $'--b1\\r\\n\\r\\nx\\r\\n--b1--'`;

describe("a multipart body that was written out by hand", () => {
  it.each(TARGET_IDS)("keeps its Content-Type: %s", async (target) => {
    const { all } = await suite(target, RAW);
    expect(all).toContain("multipart/mixed; boundary=b1");
    if (target === "java-restassured")
      expect(all).toContain('.encodeContentTypeAs("multipart/mixed", ContentType.TEXT)');
  });
});

describe("the length of the body", () => {
  it.each(TARGET_IDS)("is counted by the library: %s", async (target) => {
    const { all } = await suite(
      target,
      `curl https://a.example.com/x -H 'Content-Type: text/plain' -H 'Content-Length: 7' -d 'seven77'`
    );
    expect(all).not.toMatch(/Content-Length", "7"|"Content-Length": "7"/i);
  });
});

describe("the type of a text part", () => {
  const PART = `curl https://a.example.com/x -F 'j={"a":1};type=application/json' -F 't=x'`;
  const rows: CaseTable = {
    ...EMPTY_TABLE,
    fields: [{ place: "part j", good: [{ value: { json: '"2"' } }], bad: [] }],
  };

  it("stays when a row changes the text: python-pytest", async () => {
    const { all } = await suite("python-pytest", PART, {}, rows);
    expect(all).toContain("given[1] if isinstance(given, tuple) else None");
  });

  it.each(["playwright-java", "playwright-ts"] as const)(
    "is said to be left out: %s",
    async (t) => {
      expect((await suite(t, PART)).warnings).toContain(";type=");
    }
  );
});

it("a name with spaces becomes one that Maven takes", async () => {
  const project = { ...DEFAULT_SUITE_SETTINGS.project, artifactId: " my api tests " };
  const { all } = await suite("java-restassured", RAW, { project });
  expect(all).toContain("<artifactId>my-api-tests</artifactId>");
});

describe("files of a form", () => {
  it.each(TARGET_IDS)("have the type that curl gives them by their name: %s", async (target) => {
    const { all } = await suite(
      target,
      "curl https://a.example.com/x -F f=@a.png -F g=@b.PDF -F h=@c.bin -F 'i=@d.png;type=image/x-own'"
    );
    for (const type of ["image/png", "application/pdf", "application/octet-stream", "image/x-own"])
      expect(all).toContain(type);
  });

  it.each([
    ["playwright-ts", 'readFileSync("meta.json", "utf8")'],
    ["python-pytest", 'Path("meta.json").read_text(encoding="utf-8")'],
    ["java-restassured", 'Files.readAllBytes(Paths.get("meta.json"))'],
    ["java-httpclient", 'Files.readAllBytes(Paths.get("meta.json"))'],
    ["playwright-java", 'Files.readAllBytes(Paths.get("meta.json"))'],
  ] as const)("are read as text for -F 'x=<file': %s", async (target, code) => {
    const { all } = await suite(
      target,
      `curl https://a.example.com/x -F 'data=<meta.json;type=application/json' -F f=@a.png`
    );
    expect(all).toContain(code);
    expect(all).not.toContain("File contents");
  });

  it("in the user's own REST Assured set-up, whatever type that names", async () => {
    const { all } = await suite("java-restassured", "curl https://a.example.com/x -F a=1", {
      setup: "framework",
    });
    expect(all).toContain('ApiSpec.on(given()).contentType("multipart/form-data")');
  });
});

describe("another file in a row", () => {
  it.each(TARGET_IDS)("brings the type of its own name: %s", async (target) => {
    const rows: CaseTable = {
      ...EMPTY_TABLE,
      fields: [{ place: "part f", good: [], bad: [{ value: { file: "note.txt" } }] }],
    };
    const curl = "curl https://a.example.com/x -F f=@a.png -F t=x";
    expect((await suite(target, curl, {}, rows)).all).toContain("note.txt;type=text/plain");
    const typed = "curl https://a.example.com/x -F 'f=@a.png;type=image/x-own' -F t=x";
    expect((await suite(target, typed, {}, rows)).all).not.toContain("note.txt;type=");
  });
});

describe("a client certificate", () => {
  it.each([
    ["-k --cert client.pem --key client.key", '"", null, true)'],
    ["--cacert ca.pem --cert client.pem --key client.key", 'setting("CA_CERT", "ca.pem"), false)'],
  ])("goes along with REST Assured, with and without a password: %s", async (flags, code) => {
    const { all } = await suite("java-restassured", `curl ${flags} https://a.example.com/x`);
    expect(all).toContain(".sslSocketFactory(Certificates.client(");
    expect(all).toContain(code);
    expect(all).not.toContain(".keyStore(");
  });

  it("is told once in the README, however many connections use it", async () => {
    const { all } = await suite(
      "java-httpclient",
      "curl --cert client.pem --key client.key https://a.example.com/x"
    );
    expect(all.split("openssl pkcs12 -export")).toHaveLength(2);
    expect(all).toContain("X509ExtendedTrustManager");
  });
});

it("the user's own expression for REST Assured can start from the class", async () => {
  const parsed = parseCurl("curl https://a.example.com/x");
  const own = emptySuite("s");
  const item = { id: "a", name: "x", originalCurl: "", parsed, baseline: parsed };
  const { files } = await generateSuite(
    suiteJob(
      [item],
      { ...own, framework: { ...own.framework, client: "RestAssured.given().auth().none()" } },
      { ...DEFAULT_SUITE_SETTINGS, target: "java-restassured", setup: "framework" }
    )
  );
  expect(files[0]!.content).toContain("import io.restassured.RestAssured;");
  expect(files[0]!.content).toContain("ApiSpec.on(RestAssured.given().auth().none())");
});

describe("a form that a browser wrote out as one body", () => {
  const field = (name: string, text: string, more = "") =>
    `--b1\\r\\nContent-Disposition: form-data; name="${name}"${more}\\r\\n\\r\\n${text}\\r\\n`;
  const command = (...fields: string[]) =>
    `curl https://a.example.com/login -H 'content-type: multipart/form-data; boundary=b1' --data-raw $'${fields.join("")}--b1--\\r\\n'`;
  const read = (curl: string) => {
    const outcome = parseCurlCommand(curl);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.parsed;
  };

  it("is read back into its fields, so a password is a secret", async () => {
    const curl = command(
      field("user", "@bob"),
      field("password", "made-up-1"),
      field("f", "", `; filename="a.png"\\r\\nContent-Type: image/png`)
    );
    const parsed = read(curl);
    expect(parsed).toMatchObject({
      form_data: { user: "@bob", password: "made-up-1" },
      form_data_literal: ["user"],
      form_files: { f: "a.png" },
      form_file_types: { f: "image/png" },
    });
    expect(parsed.data).toBeUndefined();
    expect(redactCurlString(curl)).not.toContain("made-up-1");
    for (const target of TARGET_IDS) {
      const item = { id: "a", name: "login", originalCurl: curl, parsed, baseline: parsed };
      const result = await generateSuite(
        suiteJob([item], emptySuite("s"), { ...DEFAULT_SUITE_SETTINGS, target })
      );
      expect(result.needs).toContain("PASSWORD");
      expect(result.files.map((f) => f.content).join()).not.toContain("made-up-1");
    }
  });

  it("stays as it was written when a field could not be sent alone, and still hides its secrets", () => {
    for (const odd of [
      command(field("password", "made-up-1"), field("a", "1"), field("a", "2")),
      command(field("password", "made-up-1"), field("f", "", '; filename=""')),
      command(field("password", "made-up-1"), field("f", "bytes", '; filename="a.png"')),
    ]) {
      const parsed = read(odd);
      expect(parsed.form_data).toBeUndefined();
      expect(holdsSecret(String(parsed.data))).toBe(true);
      expect(redactBodyString(String(parsed.data))).not.toContain("made-up-1");
    }
    expect(read(RAW).form_data).toBeUndefined();
  });
});
