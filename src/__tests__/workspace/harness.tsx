import { isTargetId } from "@/lib/codegen/targets/info";
import { setTargetChoice } from "@/lib/codegen/targetChoice";
import { useDrafts } from "@/lib/hooks/useWorkspacePage";
/** The workspace on its own, with what it holds within reach of the test. */
import { useState } from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster, toast } from "sonner";
import { afterEach, vi } from "vitest";
import Workspace from "@/components/features/workspace/Workspace";
import { parseCurl } from "@/lib/curl/parser";
import { useWorkspace, type Workspace as State } from "@/lib/hooks/useWorkspace";
import type { ParsedCurl } from "@/types/curl";
import type { SuiteDesign, TestDesign } from "@/types/design";
import { renderWithProviders } from "../test-utils";

// Toasts live outside React and would show in the next test.
afterEach(() => {
  toast.dismiss();
});

export interface Given {
  id?: string;
  curl: string;
  design?: TestDesign;
  /** The request itself, when it is more than its command says. */
  parsed?: ParsedCurl;
}

export interface World {
  user: ReturnType<typeof userEvent.setup>;
  state: () => State;
  design: (id: string) => TestDesign;
  settings: () => Record<string, unknown> | null;
  saved: ReturnType<typeof vi.fn>;
}

export async function openWorkspace(
  given: Given[],
  suite?: SuiteDesign,
  options: { settings?: Record<string, unknown> } = {}
): Promise<World> {
  const chosen = options.settings?.target;
  if (isTargetId(chosen)) setTargetChoice(chosen);
  let state!: State;
  let settings: Record<string, unknown> | null = options.settings ?? null;
  const saved = vi.fn();
  function Host() {
    const workspace = useWorkspace({
      items: given.map(({ id, curl, design, parsed = parseCurl(curl) }) => {
        return {
          id,
          originalCurl: curl,
          parsed: design ? { ...parsed, test_design: design } : parsed,
        };
      }),
      suite,
    });
    const [now, setNow] = useState(settings);
    const { drafted, setDraft } = useDrafts(workspace.doc);
    state = workspace;
    settings = now;
    return (
      <Workspace
        workspace={workspace}
        settings={now}
        onSettings={setNow}
        loading={<p>Loading</p>}
        onBack={() => {}}
        onPendingChange={() => {}}
        drafted={drafted}
        onDraft={setDraft}
        onSaved={saved}
      />
    );
  }
  // Radix menus look at the pointer style of the page, which jsdom leaves at "none" after a dialog.
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  renderWithProviders(
    <>
      <Toaster />
      <Host />
    </>
  );
  await screen.findByRole("button", { name: /Original cURL Command/ }, { timeout: 15_000 });
  return {
    user,
    state: () => state,
    design: (id) => state.items.find((i) => i.id === id)?.parsed.test_design ?? {},
    settings: () => settings,
    saved,
  };
}

/** Types over what a field holds and leaves it. */
export function fill(field: HTMLElement, value: string) {
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}
export const choose = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });
export const press = (name: string | RegExp, inside?: HTMLElement) =>
  fireEvent.click((inside ? within(inside) : screen).getAllByRole("button", { name })[0]!);
export const tick = (name: string | RegExp, inside?: HTMLElement) =>
  fireEvent.click((inside ? within(inside) : screen).getByRole("checkbox", { name }));
export const field = (name: string | RegExp, inside?: HTMLElement) =>
  (inside ? within(inside) : screen).getByLabelText(name);

/** The visible editor's tab. */
export async function openTab(world: World, name: RegExp) {
  const tab = screen.getAllByRole("tab", { name })[0]!;
  await world.user.click(tab);
}

export async function openPanel(name: string): Promise<HTMLElement> {
  fireEvent.click(
    within(screen.getByRole("toolbar", { name: "Suite" })).getByRole("button", {
      name: new RegExp(`^${name}`),
    })
  );
  return screen.findByRole("dialog", undefined, { timeout: 15_000 });
}
export const closed = () =>
  waitFor(() => {
    if (screen.queryByRole("dialog")) throw new Error("still open");
  });
