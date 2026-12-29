import { describe, it, expect, vi, afterEach } from "vitest";
import {
  DEFAULT_BATCH_SETTINGS,
  assembleBatch,
  generateBatch,
  generateBatchItem,
  type BatchJob,
  type BatchSettings,
} from "@/lib/codegen/batch";
import { handleBatchJob, type BatchWorkerMessage } from "@/lib/codegen/batchMessages";
import {
  BatchCancelledError,
  isBatchCancelled,
  runBatch,
  workerFactory,
} from "@/lib/codegen/runBatch";
import { parseCurl } from "@/lib/curl/parser";
import { parseBodyData } from "@/lib/hooks/useEditorState";
import { loadTarget } from "@/lib/codegen/targets/load";

// Fake secrets are built at run time so no secret-shaped literal sits in the source.
const tokenA = ["tok", "aaa", "111"].join("_");
const tokenB = ["tok", "bbb", "222"].join("_");

const job = (
  curls: string[],
  settings: Partial<BatchSettings> = {},
  className = "BatchApiTest"
): BatchJob => ({
  className,
  settings: { ...DEFAULT_BATCH_SETTINGS, ...settings },
  items: curls.map((curl, i) => ({
    id: String(i),
    name: `Request ${i + 1}`,
    parsed: parseCurl(curl),
    methodName: `test${i + 1}`,
    statusCode: "200",
  })),
});

describe("a number JavaScript can't hold exactly, through the editor", () => {
  // The editor normalises every request (parseBodyData) before Generate All sees it.
  const curl = 'curl https://api.example.com/n -d \'{"id":12345678901234567890,"ratio":0.1}\'';
  const edited = (settings: Partial<BatchSettings>): BatchJob => {
    const j = job([curl], settings);
    return {
      ...j,
      items: j.items.map((item) => ({ ...item, parsed: parseBodyData(item.parsed) })),
    };
  };

  it("keeps every digit in every target's code", async () => {
    expect(generateBatch(edited({})).code).toContain("12345678901234567890");
    for (const target of [
      "java-httpclient",
      "playwright-java",
      "playwright-ts",
      "python-pytest",
    ] as const) {
      const result = generateBatch(edited({ target }), undefined, await loadTarget(target));
      const test = result.files!.find((f) => f.tab === "test")!.content;
      expect(test).toContain("12345678901234567890");
      expect(test).not.toContain("12345678901234567000");
    }
  });
});

describe("generateBatch", () => {
  it("builds one class with every method, the imports merged once and sorted", () => {
    const result = generateBatch(
      job([
        "curl https://a.test/users",
        "curl -X POST https://b.test/items -H 'Content-Type: application/json' -d '{\"n\":1}'",
      ])
    );
    const lines = result.code.split("\n");
    const imports = lines.filter((l) => l.startsWith("import "));
    expect(imports).toEqual([...new Set(imports)].sort());
    expect(imports).toContain("import io.restassured.http.ContentType;");
    expect(result.code).toContain("public class BatchApiTest {");
    expect(result.code.match(/@Test/g)).toHaveLength(2);
    expect(result.code).toContain("public void test1()");
    expect(result.code).toContain('baseUri(setting("BASE_URL", "https://a.test"))');
    expect(result.code).toContain('baseUri(setting("B_BASE_URL", "https://b.test"))');
    expect(result.code.trimEnd().endsWith("}")).toBe(true);
    expect(result.failures).toEqual([]);
  });

  it("makes an unusable class name valid", () => {
    expect(generateBatch(job(["curl https://a.test"], {}, "2nd batch")).code).toMatch(
      /public class \w+ \{/
    );
    expect(generateBatch(job(["curl https://a.test"], {}, "")).code).toContain(
      "public class BatchApiTest {"
    );
  });

  it("reports progress after each request", () => {
    const progress: number[] = [];
    generateBatch(job(["curl https://a.test", "curl https://b.test", "curl https://c.test"]), (n) =>
      progress.push(n)
    );
    expect(progress).toEqual([1, 2, 3]);
  });

  it("prefixes each warning with the request it belongs to", () => {
    const result = generateBatch(
      job(["curl https://a.test", "curl --noproxy example.com https://b.test"])
    );
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings.every((w) => w.startsWith("Request 2: "))).toBe(true);
  });

  it("names secrets once across the class: one value, one variable; another value, a new one", () => {
    const result = generateBatch(
      job(
        [
          `curl https://a.test -H 'Authorization: Bearer ${tokenA}'`,
          `curl https://b.test -H 'Authorization: Bearer ${tokenA}'`,
          `curl https://c.test -H 'Authorization: Bearer ${tokenB}'`,
        ],
        { secretsAsEnv: true }
      )
    );
    expect(result.code).not.toContain(tokenA);
    expect(result.code).not.toContain(tokenB);
    expect(result.code.match(/= env\("API_TOKEN"\);/g)).toHaveLength(2);
    expect(result.code.match(/= env\("API_TOKEN_2"\);/g)).toHaveLength(1);
    // One env() helper for the whole class, reading the environment and then .env
    expect(result.code.match(/private static String env\(String name\)/g)).toHaveLength(1);
    expect(result.envExample).toContain("API_TOKEN=\nAPI_TOKEN_2=\n");
    expect(result.envExample).not.toContain(tokenA);
  });

  it("reads secrets from environment variables by default", () => {
    expect(DEFAULT_BATCH_SETTINGS.secretsAsEnv).toBe(true);
    const result = generateBatch(job([`curl https://a.test -H 'Authorization: Bearer ${tokenA}'`]));
    expect(result.code).toContain('String apiToken = env("API_TOKEN");');
    expect(result.code).toContain("System.getenv(name)");
    expect(result.code).toContain('java.nio.file.Paths.get(".env")');
    expect(result.code).not.toContain(tokenA);
  });

  it("gives each per-request class its own env() helper, and none to a class without secrets", () => {
    const result = generateBatch(
      job([`curl https://a.test -H 'Authorization: Bearer ${tokenA}'`, "curl https://b.test"], {
        layout: "perRequest",
      })
    );
    const [withSecret, without] = result.files!.filter((f) => f.name.endsWith(".java"));
    expect(withSecret!.content).toContain("private static String env(String name)");
    expect(without!.content).not.toMatch(/\benv\(/);
  });

  it("has no environment list when secrets stay in the code", () => {
    expect(
      generateBatch(
        job([`curl https://a.test -H 'Authorization: Bearer ${tokenA}'`], { secretsAsEnv: false })
      ).envExample
    ).toBe("");
  });

  it("follows the framework and style settings", () => {
    const result = generateBatch(
      job(["curl https://a.test"], {
        testFramework: "junit5",
        useFluentApi: true,
        loggingRequired: false,
      })
    );
    expect(result.code).toContain("import org.junit.jupiter.api.Test;");
    expect(result.code).toContain(".when()");
    expect(result.code).not.toContain("log().all()");
  });

  describe("pom.xml", () => {
    it("lists dependencies by default", () => {
      const result = generateBatch(job(["curl https://a.test"]));
      expect(result.pomIsFull).toBe(false);
      expect(result.pomXml).toContain("<artifactId>rest-assured</artifactId>");
      expect(result.pomXml).not.toContain("<project");
    });

    it("is a full project file with the Java version and JUnit when asked", () => {
      const result = generateBatch(
        job(["curl https://a.test"], { pom: "full", javaVersion: "21", testFramework: "junit5" })
      );
      expect(result.pomIsFull).toBe(true);
      expect(result.pomXml).toContain("<project");
      expect(result.pomXml).toContain("<maven.compiler.source>21</maven.compiler.source>");
      expect(result.pomXml).toContain("junit-jupiter");
    });

    it("adds JAXB when any request sends XML", () => {
      const xml =
        "curl -X POST https://a.test -H 'Content-Type: application/xml' -d '<a><b>1</b></a>'";
      expect(generateBatch(job(["curl https://a.test", xml])).pomXml).toContain("jaxb");
      expect(generateBatch(job(["curl https://a.test"])).pomXml).not.toContain("jaxb");
    });

    it("is left out when None is chosen", () => {
      const result = generateBatch(job(["curl https://a.test"], { pom: "none" }));
      expect(result.pomXml).toBe("");
      expect(result.pomIsFull).toBe(false);
    });
  });
});

describe("generateBatchItem and assembleBatch", () => {
  it("turns a request that cannot be generated into a failure, and a comment in the class", () => {
    const broken = job(["curl https://a.test"]);
    broken.items[0]!.parsed = null as never;
    const item = generateBatchItem(broken, 0, []);
    expect(item.ok).toBe(false);

    const result = assembleBatch(
      broken,
      [item, generateBatchItem(job(["curl https://b.test"]), 0, [])],
      []
    );
    expect(result.failures).toEqual([{ name: "Request 1", message: expect.any(String) }]);
    expect(result.code).toContain("// Code could not be generated for: Request 1");
    expect(result.code.match(/@Test/g)).toHaveLength(1);
  });

  it("keeps a thrown non-Error as text", () => {
    const odd = job(["curl https://a.test"]);
    Object.defineProperty(odd.items[0]!, "parsed", {
      get() {
        throw "plain text";
      },
    });
    expect(generateBatchItem(odd, 0, [])).toEqual({
      ok: false,
      name: "Request 1",
      message: "plain text",
    });
  });

  it("with another target, lists a request its generator cannot write and writes the rest", async () => {
    const { loadTarget } = await import("@/lib/codegen/targets/load");
    const real = await loadTarget("python-pytest");
    const j = job(["curl https://a.test/ok", "curl https://b.test/bad", "curl https://c.test/ok"], {
      target: "python-pytest",
    });
    const registry: never[] = [];
    const results = j.items.map((_, i) => generateBatchItem(j, i, registry));
    const picky = {
      ...real,
      emit: (tests: Parameters<typeof real.emit>[0], opts: Parameters<typeof real.emit>[1]) => {
        if (tests.some((t) => t.model.baseUrl.includes("b.test"))) throw new Error("cannot write");
        return real.emit(tests, opts);
      },
    };
    const result = assembleBatch(j, results, registry, picky);
    expect(result.failures).toEqual([{ name: "Request 2", message: "cannot write" }]);
    expect(result.code).toContain("a.test");
    expect(result.code).toContain("c.test");
    expect(result.code).not.toContain("b.test");

    const none = assembleBatch(j, results, registry, {
      ...real,
      emit: () => {
        throw "nothing works";
      },
    });
    expect(none.failures).toHaveLength(3);
    expect(none.failures[0]!.message).toBe("nothing works");
    expect(none.files).toEqual([]);
  });

  it("gives no pom.xml when every request failed", () => {
    const j = job(["curl https://a.test"]);
    const result = assembleBatch(j, [{ ok: false, name: "Request 1", message: "x\ny" }], []);
    expect(result.pomXml).toBe("");
    expect(result.code).toContain("    // x y");
  });
});

describe("handleBatchJob (the worker)", () => {
  it("posts progress, then the result", () => {
    const messages: BatchWorkerMessage[] = [];
    handleBatchJob(job(["curl https://a.test", "curl https://b.test"]), (m) => messages.push(m));
    expect(messages.map((m) => m.type)).toEqual(["progress", "progress", "done"]);
    expect((messages[2] as Extract<BatchWorkerMessage, { type: "done" }>).result.code).toContain(
      "public class"
    );
  });

  it("posts the error when the job itself is unusable", () => {
    const messages: BatchWorkerMessage[] = [];
    handleBatchJob(
      { className: "X", settings: DEFAULT_BATCH_SETTINGS, items: null as never },
      (m) => messages.push(m)
    );
    expect(messages).toEqual([{ type: "error", message: expect.any(String) }]);
    handleBatchJob(
      Object.defineProperty({ className: "X", settings: DEFAULT_BATCH_SETTINGS }, "items", {
        get() {
          throw "odd";
        },
      }) as never,
      (m) => messages.push(m)
    );
    expect(messages[1]).toEqual({ type: "error", message: "odd" });
  });

  it("the worker script hands each message to handleBatchJob", async () => {
    const post = vi.spyOn(self, "postMessage").mockImplementation(() => {});
    await import("@/workers/batchWorker");
    (self.onmessage as (e: MessageEvent) => void)({
      data: job(["curl https://a.test"]),
    } as MessageEvent);
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: "done" }));
    post.mockRestore();
    self.onmessage = null;
  });
});

/** A stand-in for a browser Worker that runs the job with handleBatchJob. */
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((e: MessageEvent<BatchWorkerMessage>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  terminated = false;
  constructor(public mode: "run" | "hang" | "crash" | "reject" = "run") {
    FakeWorker.instances.push(this);
  }
  postMessage(data: BatchJob) {
    setTimeout(() => {
      if (this.mode === "hang") {
        this.onmessage?.({
          data: { type: "progress", done: 1 },
        } as MessageEvent<BatchWorkerMessage>);
        return;
      }
      if (this.mode === "crash") {
        this.onerror?.({ preventDefault: () => {} } as ErrorEvent);
        return;
      }
      if (this.mode === "reject") {
        this.onmessage?.({
          data: { type: "error", message: "bad job" },
        } as MessageEvent<BatchWorkerMessage>);
        return;
      }
      handleBatchJob(data, (m) =>
        this.onmessage?.({ data: m } as MessageEvent<BatchWorkerMessage>)
      );
    }, 0);
  }
  terminate() {
    this.terminated = true;
  }
}

describe("runBatch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    FakeWorker.instances = [];
  });

  it("runs on the page when there is no worker, with progress", async () => {
    expect(workerFactory.create()).toBeNull(); // jsdom has no Worker
    const progress: number[] = [];
    const result = await runBatch(job(["curl https://a.test", "curl https://b.test"]), {
      onProgress: (n) => progress.push(n),
    });
    expect(progress).toEqual([1, 2]);
    expect(result.code.match(/@Test/g)).toHaveLength(2);
  });

  it("stops on the page between requests when aborted", async () => {
    const controller = new AbortController();
    const done: number[] = [];
    const run = runBatch(
      job(["curl https://a.test", "curl https://b.test", "curl https://c.test"]),
      {
        signal: controller.signal,
        onProgress: (n) => {
          done.push(n);
          controller.abort();
        },
      }
    );
    await expect(run).rejects.toBeInstanceOf(BatchCancelledError);
    expect(done).toEqual([1]);
  });

  it("refuses at once when already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await runBatch(job(["curl https://a.test"]), { signal: controller.signal }).catch(
      (e: unknown) => e
    );
    expect(isBatchCancelled(error)).toBe(true);
    expect((error as Error).message).toBe("Batch generation was stopped.");
    expect(isBatchCancelled(new Error("x"))).toBe(false);
  });

  it("runs in a worker when there is one, and ends the worker when done", async () => {
    vi.spyOn(workerFactory, "create").mockImplementation(
      () => new FakeWorker() as unknown as Worker
    );
    const progress: number[] = [];
    const result = await runBatch(job(["curl https://a.test", "curl https://b.test"]), {
      onProgress: (n) => progress.push(n),
    });
    expect(progress).toEqual([1, 2]);
    expect(result.code).toContain("public class BatchApiTest");
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
  });

  it("ends the worker when aborted", async () => {
    vi.spyOn(workerFactory, "create").mockImplementation(
      () => new FakeWorker("hang") as unknown as Worker
    );
    const controller = new AbortController();
    const run = runBatch(job(["curl https://a.test"]), {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    await expect(run).rejects.toBeInstanceOf(BatchCancelledError);
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
  });

  it("rejects with the worker's error message", async () => {
    vi.spyOn(workerFactory, "create").mockImplementation(
      () => new FakeWorker("reject") as unknown as Worker
    );
    await expect(runBatch(job(["curl https://a.test"]))).rejects.toThrow("bad job");
  });

  it("falls back to the page when the worker fails to run", async () => {
    vi.spyOn(workerFactory, "create").mockImplementation(
      () => new FakeWorker("crash") as unknown as Worker
    );
    const result = await runBatch(job(["curl https://a.test"]));
    expect(result.code).toContain("public class BatchApiTest");
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
  });

  it("creates a module worker where the browser has Worker, and falls back if it refuses", () => {
    const created: unknown[] = [];
    vi.stubGlobal(
      "Worker",
      class {
        constructor(url: URL, options: WorkerOptions) {
          created.push([String(url), options]);
        }
      }
    );
    expect(workerFactory.create()).not.toBeNull();
    expect(created[0]).toEqual([expect.stringContaining("batchWorker"), { type: "module" }]);

    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("module workers not supported");
        }
      }
    );
    expect(workerFactory.create()).toBeNull();
  });
});
