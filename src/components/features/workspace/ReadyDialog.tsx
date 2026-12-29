import { useMemo } from "react";
import { ListChecks } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  COMMANDS,
  DEFAULT_SUITE_SETTINGS,
  included,
  readSettings,
} from "@/lib/design/generateSettings";
import { readyList, readySummary } from "@/lib/design/ready";
import { suiteSecrets, suiteSettings } from "@/lib/design/settings";
import { loadCodegenChoices } from "@/lib/utils/codegenChoices";
import ReadyLines from "./ReadyLines";
import { useWorkspaceApi } from "./WorkspaceContext";

/** What is still needed before the tests run, without generating them. */
export default function ReadyDialog({
  onOpenChange,
  settings,
}: {
  onOpenChange: (open: boolean) => void;
  settings: Record<string, unknown> | null;
}) {
  const { workspace, goTo } = useWorkspaceApi()!;
  const { items, suite } = workspace;
  const { target } = readSettings(settings, {
    ...DEFAULT_SUITE_SETTINGS,
    target: loadCodegenChoices().target,
  });
  const { lines, needs } = useMemo(() => {
    const list = included(items);
    const names = [
      ...suiteSecrets(list).map((s) => s.name),
      ...suiteSettings(list, suite).flatMap((s) => (s.value === null ? [s.name] : [])),
    ];
    return {
      lines: readyList(list, suite, { needs: names, warnings: [], left: [] }),
      needs: names.length,
    };
  }, [items, suite]);
  const stops = lines.some((l) => l.kind === "stops");

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] max-w-2xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <ListChecks className="h-5 w-5 text-primary" aria-hidden="true" />
            Ready list
          </DialogTitle>
          <DialogDescription>
            What the tests still need. Choose a line to go to the place it is about.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          <Alert variant={stops ? "warning" : "success"}>
            {readySummary(lines, needs, COMMANDS[target])}
          </Alert>
          <ReadyLines lines={lines} onGo={goTo} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
