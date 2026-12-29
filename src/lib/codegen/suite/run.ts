/**
 * Generates a suite in a web worker where the browser has one, otherwise on the page. Aborting the signal ends
 * the worker.
 */
import type { SuiteJob, SuiteResult } from "./index";

export type SuiteWorkerMessage =
  { type: "done"; result: SuiteResult } | { type: "error"; message: string };

/** Creates the worker. A function of its own so tests can supply one. */
export const suiteWorkerFactory = {
  create(): Worker | null {
    if (typeof Worker === "undefined") return null;
    try {
      return new Worker(new URL("../../../workers/suiteWorker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      return null; // for example a browser that refuses module workers
    }
  },
};

/** What a stopped run rejects with. */
export class SuiteStoppedError extends Error {
  constructor() {
    super("Generation stopped. Nothing was generated.");
  }
}

const onPage = async (job: SuiteJob): Promise<SuiteResult> =>
  (await import("./index")).generateSuite(job);

export function runSuite(job: SuiteJob, signal?: AbortSignal): Promise<SuiteResult> {
  const worker = suiteWorkerFactory.create();
  return new Promise((resolve, reject) => {
    const finish = () => {
      worker?.terminate();
      signal?.removeEventListener("abort", stop);
    };
    const stop = () => {
      finish();
      reject(new SuiteStoppedError());
    };
    if (signal?.aborted) return stop();
    signal?.addEventListener("abort", stop);
    const fallBack = () => onPage(job).then(resolve, reject).finally(finish);
    if (!worker) return void fallBack();
    worker.onmessage = ({ data }: MessageEvent<SuiteWorkerMessage>) => {
      finish();
      if (data.type === "done") resolve(data.result);
      else reject(new Error(data.message));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      // The worker could not run (its script failed to load, for example): the page does the work.
      void fallBack();
    };
    worker.postMessage(job);
  });
}
