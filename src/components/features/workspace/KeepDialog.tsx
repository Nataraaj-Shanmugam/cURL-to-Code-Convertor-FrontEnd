import { useState } from "react";
import { HardDrive } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { canKeep, type KeptHandle } from "@/lib/design/keptSuites";
import type { SuiteFileContent } from "@/lib/design/suiteFile";
import type { KeptSuiteApi } from "@/lib/hooks/useKeptSuite";
import { useBeforeSaving } from "./BeforeSaving";
import KeptSuites from "./KeptSuites";
import { useWorkspaceApi } from "./WorkspaceContext";

/** Keep the suite on screen in this browser or stop doing so, and what else is kept there. */
export default function KeepDialog({
  kept,
  onOpenChange,
  onOpenSuite,
}: {
  kept: KeptSuiteApi;
  onOpenChange: (open: boolean) => void;
  onOpenSuite: (file: SuiteFileContent, handle: KeptHandle) => void;
}) {
  const { workspace, open } = useWorkspaceApi()!;
  const { decided, fields } = useBeforeSaving(workspace.doc);
  const [possible] = useState(canKeep);
  const { on } = kept;

  const keep = async () => {
    const next = decided();
    if (next) workspace.change(() => next);
    if (!(await kept.start(next ?? workspace.doc))) return;
    toast.success("This suite is kept in this browser");
    onOpenChange(false);
  };
  const stop = () => {
    const undo = kept.stop();
    toast("The copy in this browser is deleted", {
      duration: 8000,
      action: { label: "Undo", onClick: undo },
    });
    onOpenChange(false);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <HardDrive className="h-5 w-5 text-primary" aria-hidden="true" />
            {on ? "Kept in this browser" : "Keep this suite in this browser?"}
          </DialogTitle>
          <DialogDescription>
            {on
              ? "Every change is kept, without the secrets. The Playground lists the suite when you come back."
              : "It is here when you come back, with every change you make from now on. It stays on this computer, and nothing is sent anywhere."}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-0.5 pr-1">
          {!possible && (
            <Alert variant="warning">
              This browser doesn&apos;t let the page keep anything, as in some private windows. Save
              the suite as a file instead.
            </Alert>
          )}
          {possible && !on && (
            <>
              {workspace.suite.newer && (
                <Alert variant="warning">
                  This suite was made by a newer version of the app. What this version can&apos;t
                  read isn&apos;t in the kept copy, so hold on to the file.
                </Alert>
              )}
              {fields()}
              <p className="text-xs text-muted-foreground">
                Whoever uses this browser on this computer can open it. Clearing the browser&apos;s
                data deletes it, so save important work as a file too.
              </p>
            </>
          )}
          <KeptSuites
            title="Kept in this browser"
            current={on ? kept.current()?.id : undefined}
            onOpen={(file, handle) => {
              onOpenChange(false);
              onOpenSuite(file, handle);
            }}
          />
        </div>
        <DialogFooter className="shrink-0">
          {on ? (
            <>
              <Button variant="outline" onClick={stop}>
                Stop and delete the copy
              </Button>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              {possible ? (
                <Button onClick={() => void keep()} className="gap-1.5">
                  <HardDrive className="h-4 w-4" aria-hidden="true" />
                  Keep it
                </Button>
              ) : (
                <Button onClick={() => open({ kind: "save" })}>Save file</Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
