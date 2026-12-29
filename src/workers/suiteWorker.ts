/// <reference lib="webworker" />
/** Generates a whole suite off the page's main thread, so its rows and files don't freeze the page. */
import { generateSuite, type SuiteJob } from "@/lib/codegen/suite";
import type { SuiteWorkerMessage } from "@/lib/codegen/suite/run";

const post = (message: SuiteWorkerMessage) => self.postMessage(message);

self.onmessage = (event: MessageEvent<SuiteJob>) => {
  generateSuite(event.data).then(
    (result) => post({ type: "done", result }),
    (e: unknown) => post({ type: "error", message: e instanceof Error ? e.message : String(e) })
  );
};
