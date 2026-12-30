/** The real pages, router and storage around a suite that is kept in the browser. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RouterProvider, createBrowserRouter } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, expect, vi } from "vitest";
import CurlPlayground from "@/components/features/curl/CurlPlayground";
import { parseCurl } from "@/lib/curl/parser";
import { emptySuite } from "@/lib/design/defaults";
import { keptSuites, readKept, writeKept } from "@/lib/design/keptSuites";
import { writeSuiteFile } from "@/lib/design/suiteFile";
import { itemFromEntry } from "@/lib/hooks/useWorkspace";
import { forgetAllLiveRequests } from "@/lib/utils/liveRequestStore";
import BatchEditorPage from "@/pages/BatchEditorPage";
import EditorPage from "@/pages/EditorPage";
import type { TestDesign } from "@/types/design";
import { field, fill, press } from "./harness";

export const PREFIX = "curlcraft_suite_";
export const TOKEN = "tok-1234567-live";
export const CREATE = `curl -X POST https://api.bank.io/accounts -H 'Authorization: Bearer ${TOKEN}' -H 'Content-Type: application/json' -d '{"country":"IN","room":"4417"}'`;
export const READ = `curl https://api.bank.io/accounts/1 -H 'Authorization: Bearer ${TOKEN}'`;

export const entry = (id: string, curl: string, design?: TestDesign) => ({
  id,
  originalCurl: curl,
  parsed: { ...parseCurl(curl), ...(design && { test_design: design }) },
});
export const two = (name = "Accounts") => ({
  items: [entry("a", CREATE), entry("b", READ)],
  failures: [],
  suite: emptySuite(name),
});
export const single = () => {
  const { parsed, originalCurl } = entry("a", CREATE);
  return { parsed, originalCurl };
};

let view: ReturnType<typeof render> | null = null;
/** The app at an address, as a tab has it: the history and the storage are the browser's own. */
export function openApp(path: string, state?: unknown) {
  if (state !== undefined) window.history.pushState({ usr: state, key: "k", idx: 0 }, "", path);
  const router = createBrowserRouter([
    { path: "/playground", element: <CurlPlayground /> },
    { path: "/batch-editor", element: <BatchEditorPage /> },
    { path: "/editor", element: <EditorPage /> },
  ]);
  view = render(
    <>
      <Toaster />
      <RouterProvider router={router} />
    </>
  );
  return router;
}
export const editor = () =>
  screen.findAllByRole("button", { name: /Original cURL Command/ }, { timeout: 15_000 });
export const closeApp = () => view!.unmount();
/** What a reload does: the page goes, and with it all it had in memory. */
export async function reload() {
  window.dispatchEvent(new Event("pagehide"));
  view!.unmount();
  forgetAllLiveRequests();
  const router = openApp(window.location.pathname);
  await screen.findByRole("toolbar", { name: "Suite" }, { timeout: 15_000 });
  return router;
}
export const stored = () =>
  Object.keys(localStorage)
    .filter((k) => k.startsWith(PREFIX))
    .map((k) => localStorage.getItem(k)!);
export const keepButton = () => screen.findByRole("button", { name: /^Keep in this browser$/ });
export const keptChip = () =>
  screen.findByRole("button", { name: /^Kept in this browser$/ }, { timeout: 15_000 });

/** Turns it on with the dialog under the suite's name. */
export async function keep() {
  fireEvent.click(await keepButton());
  const dialog = await screen.findByRole("dialog", undefined, { timeout: 15_000 });
  press("Keep it", dialog);
  await keptChip();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}
export const toastUndo = async (text: RegExp) =>
  within((await screen.findByText(text)).closest("li")!).getByRole("button", { name: "Undo" });
export const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
/** No room for a suite, and for all else there is. */
export const noRoom = () => {
  const set = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) {
    if (k.startsWith(PREFIX)) throw new DOMException("full", "QuotaExceededError");
    set.call(this, k, v);
  });
};
export const FULL = { name: "Not kept: no room left" };
export const settings = (target: string, className: string) => ({
  target,
  className,
  project: { groupId: `com.${className.toLowerCase()}`, artifactId: "a", version: "1" },
});
/** A suite kept on an earlier visit. */
export const keptBefore = (name: string, given: object | null = null) =>
  writeKept(null, {
    name,
    requests: 2,
    text: writeSuiteFile(two().items.map(itemFromEntry), emptySuite(name), given),
  })!;
export const textOf = (name: string) =>
  readKept(keptSuites().find((s) => s.name === name)!.id)!.text;
export const openFromList = async (name: string) => {
  fireEvent.click(await keptChip());
  press(`Open ${name}`, await screen.findByRole("dialog", undefined, { timeout: 15_000 }));
  await waitFor(() => expect(field("Suite name")).toHaveValue(name));
};
export const leave = async (router: ReturnType<typeof openApp>) => {
  await act(async () => {
    void router.navigate("/playground");
  });
  await wait(100);
  return window.location.pathname;
};
export const rename = (name: string) => fill(field("Suite name"), name);
export const names = () => keptSuites().map((s) => s.name);

export function setUp() {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    forgetAllLiveRequests();
  });
  afterEach(() => {
    view?.unmount();
    view = null;
    toast.dismiss();
    vi.restoreAllMocks();
  });
}
