/**
 * What is in the Playground's boxes, so that Back from the editor finds the commands again. Commands can hold
 * secrets, so the draft lives in memory only, like the live copy of an edited request: a reload starts empty.
 */
import {
  forgetLiveRequest,
  recallLiveRequest,
  rememberLiveRequest,
} from "@/lib/utils/liveRequestStore";

const SLOT = "playground";

export function savePlaygroundDraft(commands: readonly string[]): void {
  if (commands.some((c) => c.trim())) rememberLiveRequest(SLOT, [...commands]);
  else clearPlaygroundDraft();
}

export const loadPlaygroundDraft = (): string[] => recallLiveRequest<string[]>(SLOT) ?? [];

export const clearPlaygroundDraft = (): void => forgetLiveRequest(SLOT);
