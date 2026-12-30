/**
 * Suites the user asked to keep in this browser: each is the text of its file, so a secret is only ever the name of
 * its variable, behind one line that says what it is. Nothing is written here before the user says so.
 */
import { useSyncExternalStore } from "react";

/** A suite as a page knows it: `stamp` is the version it read or wrote last. */
export interface KeptHandle {
  id: string;
  stamp: string;
  /** The page has changes that are not in the browser's copy: there was no room, or no time. */
  ahead?: boolean;
  /** The visit to the page that knows it. */
  visit?: string;
}

export interface KeptSuite extends KeptHandle {
  name: string;
  requests: number;
  savedAt: number;
}

const PREFIX = "curlcraft_suite_";
const ANSWER = "curlcraft_keep_suites";

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export const isKeptHandle = (v: unknown): v is KeptHandle =>
  isPlain(v) && typeof v.id === "string" && typeof v.stamp === "string";

export const token = () =>
  Date.now().toString(36) +
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(36)).join("");

/** The browser's storage, or null where the page may not use it. */
function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Whether this browser lets the page keep anything: some private windows and settings don't. */
export function canKeep(): boolean {
  try {
    const probe = "curlcraft_probe";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

function headOf(id: string, raw: string): KeptSuite {
  try {
    const head: unknown = JSON.parse(raw.slice(0, raw.indexOf("\n")));
    if (isPlain(head) && typeof head.stamp === "string")
      return {
        id,
        stamp: head.stamp,
        name: typeof head.name === "string" ? head.name : "",
        requests: Number(head.requests) || 0,
        savedAt: Number(head.savedAt) || 0,
      };
  } catch {
    // Not written by this app, or cut off: it can still be deleted.
  }
  return { id, stamp: "", name: "A damaged copy", requests: 0, savedAt: 0 };
}

function raw(id: string): string | null {
  try {
    return store()?.getItem(PREFIX + id) ?? null;
  } catch {
    return null;
  }
}

// ── the list, for every place that shows it ──────────────────────────────────

const listeners = new Set<() => void>();
let list: readonly KeptSuite[] | null = null;

function changed(): void {
  list = null;
  listeners.forEach((l) => l());
}

function fromOtherTab(e: StorageEvent): void {
  // A null key: everything was cleared.
  if (e.key === null || e.key.startsWith(PREFIX)) changed();
}

function subscribe(listener: () => void): () => void {
  if (!listeners.size) {
    list = null;
    window.addEventListener("storage", fromOtherTab);
    // A page that was put aside by the browser heard nothing meanwhile.
    window.addEventListener("pageshow", changed);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    window.removeEventListener("storage", fromOtherTab);
    window.removeEventListener("pageshow", changed);
  };
}

/** The kept suites, the last changed first. */
export function keptSuites(): readonly KeptSuite[] {
  if (list) return list;
  const found: KeptSuite[] = [];
  try {
    const all = store();
    for (let i = 0; all && i < all.length; i++) {
      const key = all.key(i)!;
      if (!key.startsWith(PREFIX)) continue;
      const id = key.slice(PREFIX.length);
      found.push(headOf(id, all.getItem(key) ?? ""));
    }
  } catch {
    // Storage is blocked: nothing is kept.
  }
  return (list = found.sort((a, b) => b.savedAt - a.savedAt));
}

export const useKeptSuites = (): readonly KeptSuite[] =>
  useSyncExternalStore(subscribe, keptSuites, keptSuites);

// ── one suite ────────────────────────────────────────────────────────────────

/** The version that is in the browser now, or null when it was deleted. */
export function keptStamp(id: string): string | null {
  const text = raw(id);
  return text === null ? null : headOf(id, text).stamp;
}

export function readKept(id: string): { text: string; handle: KeptHandle } | null {
  const text = raw(id);
  if (text === null) return null;
  return {
    text: text.slice(text.indexOf("\n") + 1),
    handle: { id, stamp: headOf(id, text).stamp },
  };
}

/** Writes the suite under `id`, or a new one. Null when the browser has no room or keeps nothing. */
export function writeKept(
  id: string | null,
  suite: { name: string; requests: number; text: string }
): KeptHandle | null {
  const handle = { id: id ?? token(), stamp: token() };
  const { text, ...about } = suite;
  try {
    window.localStorage.setItem(
      PREFIX + handle.id,
      `${JSON.stringify({ ...about, savedAt: Date.now(), stamp: handle.stamp })}\n${text}`
    );
  } catch {
    return null;
  }
  changed();
  return handle;
}

/** Deletes suites; what comes back puts them there again, and says whether there was room for all. */
export function deleteKept(ids: readonly string[]): () => boolean {
  const before = ids.flatMap((id) => {
    const text = raw(id);
    return text === null ? [] : [[PREFIX + id, text] as const];
  });
  try {
    for (const [key] of before) store()?.removeItem(key);
  } catch {
    // Storage is blocked: there is nothing to delete.
  }
  changed();
  return () => {
    let all = true;
    try {
      for (const [key, text] of before) store()?.setItem(key, text);
    } catch {
      all = false;
    }
    changed();
    return all;
  };
}

// ── the question ─────────────────────────────────────────────────────────────

/** False once the user said "No thanks": the page doesn't ask again. */
export function mayAsk(): boolean {
  try {
    return window.localStorage.getItem(ANSWER) !== "no" && canKeep();
  } catch {
    return false;
  }
}

export function dontAskAgain(): void {
  try {
    window.localStorage.setItem(ANSWER, "no");
  } catch {
    // Asked again next time.
  }
}
