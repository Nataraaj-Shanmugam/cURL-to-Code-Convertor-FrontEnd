import { useMemo, useState } from "react";
import { Save } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { placePath } from "@/lib/design/places";
import { personalValues, replacePersonal, replacePersonalIn } from "@/lib/design/personal";
import { named, type WorkspaceDoc } from "@/lib/hooks/useWorkspace";
import { useTargetChoice } from "@/lib/codegen/targetChoice";
import { suiteSecrets } from "@/lib/design/settings";
import { writeSuiteFile } from "@/lib/design/suiteFile";
import { suiteFileName } from "@/lib/codegen/suite/fileName";
import { downloadTextFile } from "@/lib/utils/codeGeneration";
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
  const [name, setName] = useState(suite.name);
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set());
  const secrets = useMemo(() => suiteSecrets(items), [items]);
  const personal = useMemo(() => personalValues(items), [items]);
  const nameOf = (id: string) => items.find((i) => i.id === id)?.name ?? "";
  const key = (p: { item: string; value: string }) => `${p.item} ${p.value}`;

  const save = () => {
    const swap = personal.filter((p) => !keep.has(key(p)));
    const next = {
      items: items.map((item, i) => {
        const own = swap.filter((p) => p.item === item.id);
        return own.length
          ? named(
              {
                ...item,
                parsed: own.reduce((a, p) => replacePersonal(a, p.value, p.madeUp), item.parsed),
              },
              i
            )
          : item;
      }),
      suite: replacePersonalIn(
        suite.name === name.trim() ? suite : { ...suite, name: name.trim() },
        new Map(
          swap.flatMap((p) =>
            personal.some((q) => q.value === p.value && keep.has(key(q)))
              ? []
              : [[p.value, p.madeUp]]
          )
        )
      ),
    };
    const changed = swap.length > 0 || next.suite !== suite;
    if (changed) change(() => next);
    const file = suiteFileName(next.suite.name);
    downloadTextFile(
      newer ? file.replace(".curlcraft", "-copy.curlcraft") : file,
      writeSuiteFile(next.items, next.suite, settings && { ...settings, target })
    );
    onSaved(changed ? next : workspace.doc);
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
          <label className="block text-sm font-medium">
            Name
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Payments API"
              className="mt-1"
            />
            <span className="mt-1 block font-mono text-xs font-normal text-muted-foreground">
              {suiteFileName(name.trim())}
            </span>
          </label>
          {secrets.length > 0 && (
            <div>
              <p className="text-sm font-medium">Saved by name, never as a value</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {secrets.map((s) => (
                  <li
                    key={s.name}
                    className="rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-xs shadow-sm"
                  >
                    {s.name}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {personal.length > 0 && (
            <fieldset>
              <legend className="text-sm font-medium">
                These may be a real person&apos;s. Replace them?
              </legend>
              <ul className="mt-1.5 divide-y rounded-lg border shadow-sm">
                {personal.map((p) => (
                  <li key={key(p)}>
                    <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-xs hover:bg-accent/30">
                      <Checkbox
                        checked={!keep.has(key(p))}
                        onCheckedChange={(c) =>
                          setKeep((prev) => {
                            const next = new Set(prev);
                            if (c) next.delete(key(p));
                            else next.add(key(p));
                            return next;
                          })
                        }
                      />
                      <span className="min-w-0 flex-1 break-words">
                        <span className="font-mono">{p.value}</span> becomes{" "}
                        <span className="font-mono">{p.madeUp}</span>
                        <span className="block text-muted-foreground">
                          {p.kind}, {placePath(p.place)} in {nameOf(p.item)}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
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
