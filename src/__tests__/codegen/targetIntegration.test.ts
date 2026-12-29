/**
 * How the four new targets plug into the app: the single-request helpers, the batch (on the page and in the
 * worker) and the shared header and cookie handling.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BATCH_SETTINGS,
  assembleBatch,
  generateBatch,
  generateBatchItem,
  needsTargetModule,
  type BatchJob,
  type BatchSettings,
} from "@/lib/codegen/batch";
import { handleBatchJob, type BatchWorkerMessage } from "@/lib/codegen/batchMessages";
import { runBatch } from "@/lib/codegen/runBatch";
import { buildRequestModel } from "@/lib/codegen/model";
import { mergeVal, requestHeaders } from "@/lib/codegen/targets/common";
import { javaLongString } from "@/lib/codegen/targets/javaProject";
import { loadTarget } from "@/lib/codegen/targets/load";
import type { TargetId } from "@/lib/codegen/targets/info";
import {
  DEFAULT_FORM,
  downloadAllFiles,
  effectiveOption,
  generateForTarget,
  isPlainJavaTarget,
  isRestAssured,
  needsCoordinates,
  resultFiles,
  resultFromTarget,
  targetOptions,
  validateForm,
  type CodeGenForm,
} from "@/lib/utils/codeGeneration";
import { parseCurl } from "@/lib/curl/parser";

// A token-shaped value built at run time, so no secret-looking literal sits in the source.
const TOKEN = ["tok", "xyz", "789"].join("_");

const job = (curls: string[], settings: Partial<BatchSettings> = {}): BatchJob => ({
  className: "OrdersTest",
  settings: { ...DEFAULT_BATCH_SETTINGS, ...settings },
  items: curls.map((curl, i) => ({
    id: String(i),
    name: `Request ${i + 1}`,
    parsed: parseCurl(curl),
    methodName: `getOrder${i + 1}`,
    statusCode: "200",
  })),
});

const form = (patch: Partial<CodeGenForm> = {}): CodeGenForm => ({
  ...DEFAULT_FORM,
  option: "full",
  className: "OrderApiTest",
  methodName: "getOrder",
  ...patch,
});

describe("form helpers for targets", () => {
  it("tells REST Assured from the plain Java and other targets", () => {
    expect(isRestAssured(form())).toBe(true);
    expect(isPlainJavaTarget(form())).toBe(false);
    expect(isPlainJavaTarget(form({ target: "java-httpclient" }))).toBe(true);
    expect(isPlainJavaTarget(form({ target: "playwright-java" }))).toBe(true);
    expect(isPlainJavaTarget(form({ target: "python-pytest" }))).toBe(false);
  });

  it("always generates a full file for another target, whatever the radio said", () => {
    expect(effectiveOption(form({ option: "method" }))).toBe("method");
    expect(effectiveOption(form({ option: "", target: "playwright-ts" }))).toBe("full");
  });

  it("asks for Maven coordinates for the plain Java targets only", () => {
    expect(needsCoordinates(form({ target: "java-httpclient" }))).toBe(true);
    expect(needsCoordinates(form({ target: "python-pytest" }))).toBe(false);
    expect(needsCoordinates(form({ generatePom: true, pomType: "full" }))).toBe(true);
  });

  it("validates another target without a generation type or POJO name", () => {
    const errors = validateForm(
      form({ option: "", target: "python-pytest", needPojo: true, pojoClassName: "" })
    );
    expect(errors).toEqual({});
  });

  it("renames the REST Assured default artifact and falls back on bad numbers", () => {
    const opts = targetOptions(
      form({ target: "java-httpclient", maxResponseTimeMs: "abc", className: "  " })
    );
    expect(opts.project.artifactId).toBe("api-tests");
    expect(opts.maxResponseTimeMs).toBe(2000);
    expect(opts.className).toBeTruthy();
    expect(targetOptions(form({ artifactId: " shop ", maxResponseTimeMs: "750" }))).toMatchObject({
      project: { artifactId: "shop" },
      maxResponseTimeMs: 750,
    });
  });

  it("generates one target's files and carries them in the result", async () => {
    const result = await generateForTarget(
      form({ target: "python-pytest", secretsAsEnv: true, statusCode: "" }),
      parseCurl(`curl https://shop.test/orders -H 'Authorization: Bearer ${TOKEN}'`)
    );
    expect(result.option).toBe("full");
    expect(result.testCode).toContain("def test_get_order():");
    expect(result.testCode).toContain("assert response.status_code == 200");
    expect(result.testCode).not.toContain(TOKEN);
    expect(result.envExample).toContain("API_TOKEN=");
    expect(resultFiles(result)).toBe(result.files);
    expect(downloadAllFiles(result)).toEqual(result.files);

    const inline = await generateForTarget(
      form({ target: "playwright-ts", secretsAsEnv: false }),
      parseCurl(`curl https://shop.test/orders -H 'Authorization: Bearer ${TOKEN}'`)
    );
    expect(inline.testCode).toContain(TOKEN);
  });

  it("builds an empty result when a target returns no test or env file", () => {
    const result = resultFromTarget({ files: [], warnings: ["w"] }, "Svc", "m");
    expect(result).toMatchObject({ testCode: "", envExample: "", warnings: ["w"], files: [] });
  });
});

describe("batch with another target", () => {
  it("needs the target module for every target but REST Assured", () => {
    expect(needsTargetModule(job([]))).toBe(false);
    expect(needsTargetModule(job([], { target: "python-pytest" }))).toBe(true);
  });

  it("one item becomes a test case named and titled after the request", () => {
    const item = generateBatchItem(
      job(["curl https://shop.test/orders/1"], { target: "playwright-ts" }),
      0,
      []
    );
    expect(item).toMatchObject({
      ok: true,
      test: { name: "getOrder1", statusCode: 200, title: "Request 1" },
    });
  });

  it("refuses to assemble without the generator for that target", () => {
    const j = job(["curl https://shop.test/orders/1"], { target: "python-pytest" });
    const results = j.items.map((_, i) => generateBatchItem(j, i, []));
    expect(() => assembleBatch(j, results, [])).toThrow();
  });

  it.each<TargetId>(["java-httpclient", "playwright-ts", "playwright-java", "python-pytest"])(
    "%s: every request becomes a test, a failed one is left out and reported",
    async (target) => {
      const emitter = await loadTarget(target);
      const j = job(
        [
          "curl https://shop.test/orders/1",
          "curl -X POST https://shop.test/orders -H 'Content-Type: application/json' -d '{\"n\":1}'",
          "curl https://shop.test/orders/3",
        ],
        { target, testFramework: "junit5", secretsAsEnv: true }
      );
      // A request the generator cannot read fails on its own; the others are still generated.
      j.items[2]!.parsed = null as never;
      const result = generateBatch(j, undefined, emitter);
      expect(result.files?.length).toBeGreaterThan(1);
      expect(result.code).toBe(result.files!.find((f) => f.tab === "test")!.content);
      expect(result.pomXml).toBe("");
      expect(result.failures).toHaveLength(1);
      expect(result.failures[0]!.name).toBe("Request 3");
      expect(result.code).not.toContain("Code could not be generated");
    }
  );

  it("the worker loads the generator, then posts progress and the result", async () => {
    const messages: BatchWorkerMessage[] = [];
    await handleBatchJob(
      job(["curl https://shop.test/a", "curl https://shop.test/b"], { target: "playwright-ts" }),
      (m) => messages.push(m)
    );
    expect(messages.map((m) => m.type)).toEqual(["progress", "progress", "done"]);
    const done = messages[2] as Extract<BatchWorkerMessage, { type: "done" }>;
    expect(done.result.files?.some((f) => f.name.endsWith(".spec.ts"))).toBe(true);
  });

  it("the worker posts an error when the generator cannot be loaded", async () => {
    const messages: BatchWorkerMessage[] = [];
    await handleBatchJob(job(["curl https://shop.test/a"], { target: "cobol" as TargetId }), (m) =>
      messages.push(m)
    );
    expect(messages).toEqual([{ type: "error", message: expect.any(String) }]);
  });

  it("runs another target on the page when there is no worker", async () => {
    const result = await runBatch(job(["curl https://shop.test/a"], { target: "python-pytest" }));
    expect(result.files?.some((f) => f.name === "requirements.txt")).toBe(true);
  });
});

describe("shared request pieces", () => {
  it("joins adjacent text and drops empty pieces", () => {
    const secret = { env: "API_TOKEN", value: TOKEN };
    expect(mergeVal(["a", "b", secret, "", "c"])).toEqual(["ab", secret, "c"]);
    expect(mergeVal([""])).toEqual([""]);
  });

  it("folds -b cookies into one Cookie header after any given one, and adds the bearer token", () => {
    const model = buildRequestModel(
      parseCurl(`curl https://shop.test -b 'sid=1; lang=en' --oauth2-bearer ${TOKEN}`),
      { secrets: "inline" }
    );
    // A Cookie header given beside -b (an edited request can hold both) comes first.
    model.headers.push(["Cookie", ["theme=dark"]]);
    const headers = requestHeaders(model);
    const cookies = headers.filter(([n]) => n.toLowerCase() === "cookie");
    expect(cookies).toHaveLength(1);
    expect(cookies[0]![1].join("")).toBe("theme=dark; sid=1; lang=en");
    expect(headers.find(([n]) => n === "Authorization")?.[1].join("")).toBe(`Bearer ${TOKEN}`);
  });

  it("splits a very long Java string into literals the compiler accepts", () => {
    const text = "x".repeat(25_000);
    const expr = javaLongString(text, "    ");
    expect(expr.startsWith('String.join("",')).toBe(true);
    expect(expr.match(/"x+"/g)).toHaveLength(3);
    expect(javaLongString("short", "")).toBe('"short"');
  });
});
