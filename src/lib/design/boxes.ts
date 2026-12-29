/** The Playground's boxes: which of them hold a command of an imported file, and what the file calls secret in any. */
import { splitCurlCommands } from "@/lib/curl/commands";
import { parseCurlCommand } from "@/lib/utils/parseCurlBatch";
import { currentSecrets, type KnownSecret, type SourceCommand } from "./incoming";

/** An imported command: what its file knows, and its text as it came and as it was last. */
export interface Origin {
  from: NonNullable<SourceCommand["from"]>;
  texts: string[];
  /** Its secrets as they were typed over since. */
  secrets?: readonly KnownSecret[];
}

export interface Box {
  value: string;
  /** What the imported file knows about this command; typing in the box keeps it. */
  from?: Origin["from"];
  /** The same, kept for when its text comes back. */
  origin?: Origin;
  /** Pasted over an imported command, and not readable yet: which request it is shows when it is. */
  unread?: boolean;
}

/** Less than this is an emptied box, not a command. */
const SHORTEST = "curl ".length;

const readOne = (text: string) => {
  if (splitCurlCommands(text).length > 1) return null;
  const read = parseCurlCommand(text);
  return read.ok ? read.parsed : null;
};

/** Another command than the one of this file; the same method and path on another host is the same request. */
function isOther(text: string, { texts }: Origin): boolean {
  const now = readOne(text);
  return !texts.some((t) => {
    const was = now && readOne(t);
    return was && was.method === now.method && was.endpoint === now.endpoint;
  });
}

/** Replaced as a whole without a paste (a drop, a phone's keyboard): most of both texts is not in the other. */
function isRewritten(before: string, now: string): boolean {
  const most = Math.min(before.length, now.length);
  let same = 0;
  while (same < most && before[same] === now[same]) same++;
  let tail = 0;
  while (tail < most - same && before[before.length - 1 - tail] === now[now.length - 1 - tail])
    tail++;
  return (same + tail) * 2 < most;
}

const hasText = (origin: Origin, text: string) => origin.texts.some((t) => t.trim() === text);

/** What the box came with, also when another text is in it now. */
export function originOf({ value, from, origin }: Box): Origin | undefined {
  if (!from) return origin;
  return { from, texts: [...new Set([origin?.texts[0] ?? value, value])] };
}

/**
 * A box with other text in it. Typing keeps what the file knows. A box emptied, or filled whole with another command,
 * is no longer that request; the old text put back, also into another box, is again.
 */
export function withText(
  box: Box,
  value: string,
  pastedWhole: boolean,
  origins: readonly Origin[]
): Box {
  const text = value.trim();
  const own = originOf(box);
  const held = (origin: Origin): Box => ({ value, from: origin.from, origin });
  const dropped = (unread = false): Box => {
    if (!own) return { value };
    const origin = box.from
      ? { ...own, secrets: currentSecrets({ curl: box.value, from: box.from }) }
      : own;
    return { value, origin, ...(unread && { unread }) };
  };
  if (text.length < SHORTEST) return dropped();
  if (own && hasText(own, text)) return held(own);
  if (pastedWhole || box.unread) {
    const moved = origins.find((o) => hasText(o, text));
    if (moved) return held(moved);
    if (!own) return { value };
    if (!isOther(text, own)) return held(own);
    return dropped(!splitCurlCommands(text)[1] && !readOne(text));
  }
  if (!box.from || !own) return dropped();
  return isRewritten(box.value, value) && readOne(text) && isOther(text, own)
    ? dropped()
    : held(own);
}

/** The values that imported files call secret, wherever on the page they stand now. */
export function secretsOf(boxes: readonly Box[], origins: readonly Origin[]): KnownSecret[] {
  const all = [
    ...origins.flatMap((o) => o.from.design?.secrets ?? []),
    ...boxes.flatMap((b) => [
      ...(b.from ? currentSecrets({ curl: b.value, from: b.from }) : []),
      ...(b.origin?.secrets ?? []),
    ]),
  ];
  return [
    ...new Map(all.map(({ name, value }) => [`${name}\n${value}`, { name, value }])).values(),
  ];
}
