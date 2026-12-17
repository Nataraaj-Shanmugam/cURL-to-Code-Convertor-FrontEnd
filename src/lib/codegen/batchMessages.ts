/** Messages between the page and the batch worker. */
import { generateBatch, type BatchJob, type BatchResult } from "./batch";

export type BatchWorkerMessage =
  | { type: "progress"; done: number }
  | { type: "done"; result: BatchResult }
  | { type: "error"; message: string };

/** What the worker does with a job: runs it and reports progress, then the result or the error. */
export function handleBatchJob(job: BatchJob, post: (message: BatchWorkerMessage) => void): void {
  try {
    const result = generateBatch(job, (done) => post({ type: "progress", done }));
    post({ type: "done", result });
  } catch (e) {
    post({ type: "error", message: e instanceof Error ? e.message : String(e) });
  }
}
