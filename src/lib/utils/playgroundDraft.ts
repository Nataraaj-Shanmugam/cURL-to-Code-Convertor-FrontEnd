/**
 * What is in the Playground's boxes, so that Back from the editor finds the commands again. Commands can hold
 * secrets, so the draft lives in memory only, like the live copy of an edited request: a reload starts empty.
 */
import type { Box, Origin } from "@/lib/design/boxes";
import type { KnownSecret } from "@/lib/design/knownSecrets";
import type { ImportedEnvironment } from "@/types/import";
import {
  forgetLiveRequest,
  recallLiveRequest,
  rememberLiveRequest,
} from "@/lib/utils/liveRequestStore";

const SLOT = "playground";

export interface PlaygroundDraft {
  boxes: Box[];
  /** The Postman environment that came with them. */
  environment?: ImportedEnvironment | null;
  /** Every command imported on this page, also when its box is gone. */
  imports?: readonly Origin[];
  /** What the files call secret, also typed over since. */
  secrets?: readonly KnownSecret[];
}

export function savePlaygroundDraft({
  boxes,
  environment,
  imports,
  secrets,
}: PlaygroundDraft): void {
  if (boxes.some((box) => box.value.trim()))
    rememberLiveRequest(SLOT, {
      boxes: boxes.map(({ value, from, origin, unread }) => ({
        value,
        ...(from && { from }),
        ...(origin && { origin }),
        ...(unread && { unread }),
      })),
      environment,
      imports,
      secrets,
    });
  else clearPlaygroundDraft();
}

export const loadPlaygroundDraft = (): PlaygroundDraft =>
  recallLiveRequest<PlaygroundDraft>(SLOT) ?? { boxes: [] };

export const clearPlaygroundDraft = (): void => forgetLiveRequest(SLOT);
