import { Save } from "lucide-react";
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
import type { WorkspaceDoc } from "@/lib/hooks/useWorkspace";
import { useTargetChoice } from "@/lib/codegen/targetChoice";
import { writeSuiteFile } from "@/lib/design/suiteFile";
import { suiteFileName } from "@/lib/codegen/suite/fileName";
import { downloadTextFile } from "@/lib/utils/codeGeneration";
import { useBeforeSaving } from "./BeforeSaving";
import { useWorkspaceApi } from "./WorkspaceContext";

/** The suite as one file that can stand beside the tests in Git. */
export default function SaveSuiteDialog({
  onOpenChange,
  settings,
  newer,
  onSaved,
}: {
  onOpenChange: (open: boolean) => void;
  settings: Record<string, unknown> | null;
  /** The suite came from a newer version of the app, whose file must not be written over. */
  newer: boolean;
  /** The suite as it is in the file. */
  onSaved: (doc: WorkspaceDoc) => void;
}) {
  const { workspace } = useWorkspaceApi()!;
  const { items, suite, change } = workspace;
  const target = useTargetChoice();
  const { name, decided, fields } = useBeforeSaving(workspace.doc);

  const save = () => {
    const changed = decided();
    const next = changed ?? { items, suite };
    if (changed) change(() => changed);
    const file = suiteFileName(next.suite.name);
    downloadTextFile(
      newer ? file.replace(".curlcraft", "-copy.curlcraft") : file,
      writeSuiteFile(next.items, next.suite, settings && { ...settings, target })
    );
    onSaved(changed ?? workspace.doc);
    toast.success(`Saved ${file}`);
    onOpenChange(false);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <Save className="h-5 w-5 text-primary" aria-hidden="true" />
            Save the suite as a file
          </DialogTitle>
          <DialogDescription>
            Requests, cases, checks, flows, environments and Generate settings in one file. Open it
            here again, or drop it on the page.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {newer && (
            <Alert variant="warning">
              This suite was made by a newer version of the app. It is saved as a copy, so nothing
              this version can&apos;t read is lost.
            </Alert>
          )}
          {fields(suiteFileName(name))}
        </div>
        <DialogFooter className="shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} className="gap-1.5">
            <Save className="h-4 w-4" aria-hidden="true" />
            Save file
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
