/**
 * What is in the Playground's boxes, so that Back from the editor finds the commands again. Commands can hold
 * secrets, so the draft lives in memory only, like the live copy of an edited request: a reload starts empty.
 */
import type { ImportedEnvironment, ImportedRequest } from "@/types/import";
import {
  forgetLiveRequest,
  recallLiveRequest,
  rememberLiveRequest,
} from "@/lib/utils/liveRequestStore";

const SLOT = "playground";

export interface DraftBox {
  value: string;
  /** What the imported file knows about this command: its name, folder, cases and checks. */
  from?: Pick<ImportedRequest, "name" | "folder" | "design" | "hostTemplate">;
}

export interface PlaygroundDraft {
  boxes: DraftBox[];
  /** The Postman environment that came with them. */
  environment?: ImportedEnvironment | null;
}

export function savePlaygroundDraft({ boxes, environment }: PlaygroundDraft): void {
  if (boxes.some((box) => box.value.trim()))
    rememberLiveRequest(SLOT, {
      boxes: boxes.map(({ value, from }) => ({ value, ...(from && { from }) })),
      environment,
    });
  else clearPlaygroundDraft();
}

export const loadPlaygroundDraft = (): PlaygroundDraft =>
  recallLiveRequest<PlaygroundDraft>(SLOT) ?? { boxes: [] };

export const clearPlaygroundDraft = (): void => forgetLiveRequest(SLOT);
