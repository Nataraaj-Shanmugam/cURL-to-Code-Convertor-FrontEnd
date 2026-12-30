import { createContext, useContext } from "react";
import type { Workspace } from "@/lib/hooks/useWorkspace";
import type { ReadyLine } from "@/lib/design/ready";
import type { Place } from "@/types/design";

/** The parts of the suite that open over the page. */
export type Panel =
  | { kind: "add" }
  | { kind: "environments" }
  | { kind: "flows"; flow?: string; make?: string[] }
  | { kind: "compare" }
  | { kind: "spec" }
  | { kind: "ready" }
  | { kind: "save" }
  | { kind: "keep" }
  | { kind: "headers" }
  /** `among`: only these requests are ticked to take the same source. */
  | { kind: "source"; item: string; place: Place; among?: readonly string[] }
  | { kind: "generate" };

export type EditorTab = "request" | "cases" | "checks";

export interface WorkspaceApi {
  workspace: Workspace;
  open: (panel: Panel) => void;
  /** Shows the place a line of the ready list is about. */
  goTo: (at: NonNullable<ReadyLine["at"]>) => void;
  /** Tells screen readers what an action did. */
  announce: (text: string) => void;
}

export const WorkspaceContext = createContext<WorkspaceApi | null>(null);

/** The suite around an editor, or null where an editor stands alone. */
export const useWorkspaceApi = (): WorkspaceApi | null => useContext(WorkspaceContext);
