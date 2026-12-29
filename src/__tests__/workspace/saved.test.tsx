import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { parseCurl } from "@/lib/curl/parser";
import { emptySuite } from "@/lib/design/defaults";
import { useWorkspace, type WorkspaceDoc } from "@/lib/hooks/useWorkspace";
import { field, fill, openPanel, openWorkspace, press } from "./harness";

describe("one step", () => {
  it("saves under a new name and counts as saved", async () => {
    const page = await openWorkspace(
      [
        { id: "a", curl: "curl http://a.example.com/x" },
        { id: "b", curl: "curl http://a.example.com/y" },
      ],
      emptySuite("")
    );
    const dialog = await openPanel("Save file");
    fill(field(/^Name/, dialog), "Orders");
    press("Save file", dialog);
    const marked = page.saved.mock.calls[0]![0] as WorkspaceDoc;
    expect(marked.suite.name).toBe("Orders");
    expect(marked).toBe(page.state().doc);
  }, 60000);

  it("takes back an import together with its environment", () => {
    const { result } = renderHook(() => useWorkspace({ items: [], suite: emptySuite("s") }));
    const curl = "curl http://a.example.com/x";
    const environments = [{ name: "qa", values: { BASE_URL: "http://qa.example.com" } }];
    act(() =>
      result.current.add(
        [{ id: "a", originalCurl: curl, parsed: parseCurl(curl) }],
        [],
        (suite) => ({
          ...suite,
          environments,
        })
      )
    );
    expect(result.current.suite.environments).toEqual(environments);
    act(() => result.current.undo());
    expect(result.current.items).toEqual([]);
    expect(result.current.suite).toEqual(emptySuite("s"));
  });
});
