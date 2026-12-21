/// <reference lib="webworker" />
/** Generates a batch off the page's main thread, so a large batch does not freeze the page. */
import { handleBatchJob, type BatchWorkerMessage } from "@/lib/codegen/batchMessages";
import type { BatchJob } from "@/lib/codegen/batch";

self.onmessage = (event: MessageEvent<BatchJob>) => {
  handleBatchJob(event.data, (message: BatchWorkerMessage) => self.postMessage(message));
};
