import { useEffect, useRef, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Layers, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Workspace } from "@/lib/hooks/useWorkspace";

/** What stands on the page when the last request was removed, or none was given. */
export default function EmptySuite({
  workspace,
  banner,
}: {
  workspace: Workspace;
  banner?: ReactNode;
}) {
  const navigate = useNavigate();
  const { canUndo } = workspace;
  const heading = useRef<HTMLHeadingElement>(null);
  // The list that had the focus is gone.
  useEffect(() => {
    if (canUndo) heading.current?.focus();
  }, [canUndo]);
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4">
      {banner && <div className="w-full max-w-2xl">{banner}</div>}
      <Layers className="h-16 w-16 text-muted-foreground" aria-hidden="true" />
      <h2 ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">
        No Requests
      </h2>
      <p className="text-sm text-muted-foreground">
        Import multiple cURL commands to use the Batch Editor.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {canUndo && (
          <Button variant="outline" onClick={workspace.undo} className="gap-2">
            <Undo2 className="h-4 w-4" aria-hidden="true" />
            Bring them back
          </Button>
        )}
        <Button onClick={() => navigate("/playground")} className="gap-2">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Go to Playground
        </Button>
      </div>
    </div>
  );
}
