/** Messages between the page and the batch worker. */
import { generateBatch, needsTargetModule, type BatchJob, type BatchResult } from "./batch";
import { loadTarget } from "./targets/load";

export type BatchWorkerMessage =
  | { type: "progress"; done: number }
  | { type: "done"; result: BatchResult }
  | { type: "error"; message: string };

/**
 * What the worker does with a job: runs it and reports progress, then the result or the error. A REST Assured job
 * runs at once; another target's generator is loaded first, so the returned promise settles when it is done.
 */
export function handleBatchJob(
  job: BatchJob,
  post: (message: BatchWorkerMessage) => void
): void | Promise<void> {
  const fail = (e: unknown) =>
    post({ type: "error", message: e instanceof Error ? e.message : String(e) });
  const run = (emitter?: Parameters<typeof generateBatch>[2]) => {
    try {
      const result = generateBatch(job, (done) => post({ type: "progress", done }), emitter);
      post({ type: "done", result });
    } catch (e) {
      fail(e);
    }
  };
  if (!needsTargetModule(job)) return run();
  return loadTarget(job.settings.target).then(run, fail);
}
