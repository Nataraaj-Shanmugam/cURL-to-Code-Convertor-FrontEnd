/**
 * Runs a batch job in a web worker where the browser has one, otherwise on the page in small slices.
 * Either way it can be stopped: aborting the signal ends the worker, or stops between two requests.
 */
import {
  assembleBatch,
  generateBatchItem,
  needsTargetModule,
  type BatchItemResult,
  type BatchJob,
  type BatchResult,
} from "./batch";
import type { BatchWorkerMessage } from "./batchMessages";
import type { SecretPart } from "./model";
import { loadTarget } from "./targets/load";

export interface RunBatchOptions {
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

/** The error a stopped batch rejects with. */
export class BatchCancelledError extends Error {
  constructor() {
    super("Batch generation was stopped.");
    this.name = "BatchCancelledError";
  }
}

export const isBatchCancelled = (e: unknown): e is BatchCancelledError =>
  e instanceof BatchCancelledError;

/** Creates the worker. A function of its own so tests can supply one. */
export const workerFactory = {
  create(): Worker | null {
    if (typeof Worker === "undefined") return null;
    try {
      return new Worker(new URL("../../workers/batchWorker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      return null; // for example a browser that refuses module workers: run on the page instead
    }
  },
};

export function runBatch(job: BatchJob, options: RunBatchOptions = {}): Promise<BatchResult> {
  if (options.signal?.aborted) return Promise.reject(new BatchCancelledError());
  const worker = workerFactory.create();
  return worker ? runInWorker(worker, job, options) : runOnPage(job, options);
}

function runInWorker(
  worker: Worker,
  job: BatchJob,
  { onProgress, signal }: RunBatchOptions
): Promise<BatchResult> {
  return new Promise<BatchResult>((resolve, reject) => {
    const finish = () => {
      worker.terminate();
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      finish();
      reject(new BatchCancelledError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<BatchWorkerMessage>) => {
      const message = event.data;
      if (message.type === "progress") {
        onProgress?.(message.done);
        return;
      }
      finish();
      if (message.type === "done") resolve(message.result);
      else reject(new Error(message.message));
    };
    worker.onerror = (event: ErrorEvent) => {
      event.preventDefault();
      finish();
      // The worker could not run (for example its script failed to load): do the work on the page instead.
      runOnPage(job, { onProgress, signal }).then(resolve, reject);
    };
    worker.postMessage(job);
  });
}

const nextTick = () => new Promise<void>((done) => setTimeout(done, 0));

async function runOnPage(
  job: BatchJob,
  { onProgress, signal }: RunBatchOptions
): Promise<BatchResult> {
  const registry: SecretPart[] = [];
  const results: BatchItemResult[] = [];
  const emitter = needsTargetModule(job) ? await loadTarget(job.settings.target) : undefined;
  for (let index = 0; index < job.items.length; index++) {
    // Give the page a turn between requests, so it can repaint and the Cancel button can be pressed.
    await nextTick();
    if (signal?.aborted) throw new BatchCancelledError();
    results.push(generateBatchItem(job, index, registry));
    onProgress?.(index + 1);
  }
  return assembleBatch(job, results, registry, emitter);
}
