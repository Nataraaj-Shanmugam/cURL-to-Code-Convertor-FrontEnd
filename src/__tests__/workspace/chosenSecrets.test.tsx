/** A value that only the user calls a secret is hidden wherever the page repeats it. */
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DiffViewDialog from "@/components/features/curl/DiffViewDialog";
import ExportJsonDialog from "@/components/features/curl/ExportJsonDialog";
import RequestPreviewDialog from "@/components/features/curl/RequestPreviewDialog";
import { parseCurl } from "@/lib/curl/parser";
import { emptySuite } from "@/lib/design/defaults";
import { chosenSecretValues, maskValues, safeRequest } from "@/lib/design/setValue";
import { namePathPart } from "@/lib/design/sources";
import { parseBodyData } from "@/lib/hooks/useEditorState";
import { useWorkspace } from "@/lib/hooks/useWorkspace";
import { redactEntries } from "@/lib/utils/batchStorage";
import { carryOver, EDITOR_STORAGE_KEY } from "@/lib/utils/editorStorage";
import { parseInput } from "@/lib/parsers/importUtils";
import type { TestDesign } from "@/types/design";
import { render } from "../test-utils";
import { openTab, openWorkspace } from "./harness";

const CURL = `curl "https://bank.example.com/users/88123/a?partner=P-77&x=1" -H "X-Tenant: acme-9" -b "theme=dk-5" -H "Content-Type: application/json" -d '{"pin":4321,"n":{"code":"QQ-1"}}'`;
const VALUES = ["88123", "P-77", "acme-9", "dk-5", "4321", "QQ-1"];
const sources: TestDesign["sources"] = Object.fromEntries(
  [
    ["query partner", "PARTNER"],
    ["path userId", "USER_ID"],
    ["header X-Tenant", "TENANT"],
    ["cookie theme", "THEME"],
    ["/pin", "PIN"],
    ["/n/code", "CODE"],
  ].map(([place, name]) => [place!, { kind: "secret" as const, name: name! }])
);
const named = namePathPart(parseBodyData(parseCurl(CURL)), 2, "userId");
const parsed = { ...named, test_design: { ...named.test_design, sources } };
const holds = (text: string) => VALUES.filter((v) => text.includes(v));
const pageText = () =>
  [
    document.body.textContent,
    ...[...document.querySelectorAll("textarea,input")].map((e) => (e as HTMLInputElement).value),
  ].join(" ");

describe("a value the user made a secret", () => {
  it("is out of the request that is shown, copied and saved, the whole address included", () => {
    expect(chosenSecretValues(parsed).sort()).toEqual([...VALUES].sort());
    expect(holds(JSON.stringify(safeRequest(parsed)))).toEqual([]);
    const [entry] = redactEntries([{ id: "a", originalCurl: CURL, parsed }]);
    expect(holds(JSON.stringify(entry))).toEqual([]);
    expect(entry!.parsed.url).toContain("x=1");
  });

  it("is taken out of a text as a whole word, in every way an address writes it", () => {
    expect(maskValues("?a=1&b=11&c=a%20b", ["1", "a b"], "*")).toBe("?a=*&b=11&c=*");
    expect(maskValues("as it is", [])).toBe("as it is");
  });

  it("is hidden in the preview, the export and the changes", () => {
    const { unmount } = render(
      <RequestPreviewDialog open onOpenChange={vi.fn()} parsedData={parsed} />
    );
    expect(holds(pageText())).toEqual([]);
    unmount();
    const exported = render(<ExportJsonDialog open onOpenChange={vi.fn()} parsedData={parsed} />);
    expect(holds(pageText())).toEqual([]);
    expect(
      screen.getByRole("button", { name: "Reveal value of query_params.partner" })
    ).toBeInTheDocument();
    exported.unmount();
    render(
      <DiffViewDialog
        open
        onOpenChange={vi.fn()}
        originalParsed={parsed}
        currentParsed={{ ...parsed, query_params: { x: "1" }, url: "https://bank.example.com/b" }}
        onRevert={vi.fn()}
      />
    );
    expect(holds(pageText())).toEqual([]);
  });

  it("is hidden in the editor, the original command included", async () => {
    const world = await openWorkspace([{ id: "a", curl: CURL, design: { sources } }]);
    const seen = holds(pageText()).filter((v) => v !== "88123"); // the path part has no name here
    expect(seen).toEqual([]);
    await world.user.click(screen.getByRole("button", { name: /Original cURL Command/ }));
    expect(holds(pageText()).filter((v) => v !== "88123")).toEqual([]);
    await openTab(world, /^Data cases/);
    expect(holds(pageText()).filter((v) => v !== "88123")).toEqual([]);
  });
});

describe("the request's own editor", () => {
  it.each([
    ["a form", "-d 'ref=made-up-1&b=1'", "form ref"],
    ["XML", "-H 'Content-Type: application/xml' -d '<a><b>made-up-1</b></a>'", "xml /a/b"],
  ])(
    "hides a chosen secret in %s, and shows no inner data of the suite",
    async (_, rest, place) => {
      const parsed = namePathPart(
        parseBodyData(parseCurl(`curl https://a.io/t/made-up-4 ${rest}`)),
        2,
        "tenant"
      );
      const design = {
        ...parsed.test_design,
        sources: {
          [place]: { kind: "secret" as const, name: "REF" },
          "path tenant": { kind: "secret" as const, name: "TENANT" },
        },
        checks: [{ id: "c", kind: "contains" as const, text: "ok" }],
      };
      await openWorkspace([
        {
          id: "a",
          curl: `curl https://a.io/t/made-up-4 ${rest}`,
          parsed: { ...parsed, test_design: design },
        },
      ]);
      await waitFor(() => expect(document.body.textContent).toContain("Request Details"));
      const open = [...document.querySelectorAll("input:not([type=password]),textarea")].map(
        (e) => (e as HTMLInputElement).value
      );
      expect(document.body.textContent + open.join()).not.toMatch(/made-up/);
      expect(document.body.textContent).not.toMatch(/test.design/i);
    }
  );
});

describe("undo from a message", () => {
  const start = () =>
    renderHook(() =>
      useWorkspace({
        items: ["a", "b", "c"].map((id) => ({
          id,
          originalCurl: "",
          parsed: parseCurl(`curl https://a.io/${id}`),
        })),
        suite: {
          ...emptySuite("s"),
          flows: [
            {
              id: "f",
              name: "f",
              steps: ["a", "b"].map((item) => ({ id: item, item, kind: "step" as const })),
              links: [],
            },
          ],
        },
      })
    ).result;

  it("brings the removed request back, and keeps what was done since", () => {
    const it = start();
    const before = it.current.doc;
    act(() => it.current.remove(new Set(["b"])));
    act(() => it.current.rename("c", "Third"));
    act(() => it.current.bringBack(new Set(["b"]), before));
    expect(it.current.items.map((i) => i.name)).toEqual(["GET /a", "GET /b", "Third"]);
    expect(it.current.selectedId).toBe("b");
    expect(it.current.suite.flows[0]!.steps).toHaveLength(2);
    // It is a step of its own, and pressing it twice does nothing.
    const doc = it.current.doc;
    act(() => it.current.bringBack(new Set(["b"]), before));
    expect(it.current.doc).toBe(doc);
    act(() => it.current.undo());
    expect(it.current.items).toHaveLength(2);
  });

  it("is a plain undo when nothing was done since", () => {
    const it = start();
    const before = it.current.doc;
    act(() => it.current.remove(new Set(["a"])));
    act(() => it.current.bringBack(new Set(["a"]), before));
    expect(it.current.doc).toBe(before);
    expect(it.current.canUndo).toBe(false);
    act(() => it.current.redo());
    expect(it.current.items.map((i) => i.id)).toEqual(["b", "c"]);
  });

  it("goes back to before a file was opened, and redo walks forward again", () => {
    const it = start();
    const before = it.current.doc;
    act(() => it.current.open({ items: [before.items[2]!], suite: emptySuite("other") }));
    act(() => it.current.rename("c", "Third"));
    const after = it.current.doc;
    act(() => it.current.undoTo(before));
    expect(it.current.doc).toBe(before);
    act(() => it.current.redo());
    act(() => it.current.redo());
    expect(it.current.doc).toBe(after);
    act(() => it.current.undoTo({ ...before }));
    expect(it.current.doc).toBe(after);
  });
});

it("an import that is not JSON says on which line", async () => {
  expect((await parseInput('{\n  "a": 1,\n  "b": ,\n}')).error).toMatch(
    /^Invalid JSON: [^]* \(line 3\)$/
  );
});

it("what an old version kept is carried over without its secrets", () => {
  sessionStorage.clear();
  carryOver(
    JSON.stringify({ parsed: parseCurl(`curl https://a.io -H 'Authorization: Bearer made-up-1'`) }),
    Date.now()
  );
  expect(sessionStorage.getItem(EDITOR_STORAGE_KEY)).toContain("a.io");
  expect(sessionStorage.getItem(EDITOR_STORAGE_KEY)).not.toContain("made-up-1");
  sessionStorage.clear();
  carryOver("{", 1);
  expect(sessionStorage.getItem(EDITOR_STORAGE_KEY)).toBeNull();
});
