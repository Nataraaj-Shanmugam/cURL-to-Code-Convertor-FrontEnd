import { useMemo, useState } from "react";
import { GitCompare } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { CHIP_COLORS } from "@/constants/curl";
import { itemFromEntry } from "@/lib/hooks/useWorkspace";
import {
  applyComparison,
  compareRequest,
  compareSuites,
  describeField,
  type Comparison,
  type Incoming,
  type RequestChange,
} from "@/lib/design/compare";
import { placePath } from "@/lib/design/places";
import { plural } from "./counts";
import PasteOrFile from "./PasteOrFile";
import { readVersion } from "./readFile";
import { useWorkspaceApi } from "./WorkspaceContext";

const LABELS: Record<RequestChange["kind"], [string, string]> = {
  changed: ["Changed", CHIP_COLORS.warning],
  added: ["New", CHIP_COLORS.success],
  gone: ["Gone", CHIP_COLORS.danger],
  doubt: ["Which one?", CHIP_COLORS.info],
  values: ["Only sample values", CHIP_COLORS.info],
  same: ["Same", CHIP_COLORS.info],
};

/** What a new version of the API changes in this suite, and which of it to take over. */
export default function CompareDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const { workspace } = useWorkspaceApi()!;
  const { items, change } = workspace;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [incoming, setIncoming] = useState<Incoming[] | null>(null);
  /** Requests that fit more than one new one, with the user's pick (its position, or -1 for none). */
  const [picked, setPicked] = useState<ReadonlyMap<string, number>>(new Map());
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [notRenamed, setNotRenamed] = useState<ReadonlySet<string>>(new Set());

  const comparison = useMemo<Comparison | null>(() => {
    if (!incoming) return null;
    const found = compareSuites(items, incoming);
    return {
      ...found,
      changes: found.changes.map((c): RequestChange => {
        if (c.kind !== "doubt") return c;
        const index = picked.get(c.item);
        if (index === undefined) return c;
        const item = items.find((i) => i.id === c.item)!;
        return index < 0
          ? { kind: "gone", item: c.item, name: c.name }
          : compareRequest(item, incoming[index]!.parsed);
      }),
    };
  }, [incoming, items, picked]);

  const read = async (text: string) => {
    setBusy(true);
    setProblem("");
    try {
      const result = await readVersion(text);
      if ("problem" in result) setProblem(result.problem);
      else {
        setIncoming(
          result.entries.map((entry, i) => {
            const item = itemFromEntry(entry, i);
            return { name: item.name, parsed: item.parsed, originalCurl: entry.originalCurl };
          })
        );
        setPicked(new Map());
        setNotRenamed(new Set());
        setOff(new Set());
      }
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "This could not be read.");
    } finally {
      setBusy(false);
    }
  };

  const keyOf = (c: RequestChange, i: number) => ("item" in c ? c.item : `new ${i}`);
  // Sample values alone are no change of the API, so they start unticked: there `off` means "ticked".
  const isOn = (c: RequestChange, i: number) =>
    c.kind === "values"
      ? off.has(keyOf(c, i))
      : c.kind !== "same" && c.kind !== "doubt" && !off.has(keyOf(c, i));
  const real = comparison?.changes.filter((c) => c.kind !== "same" && c.kind !== "values") ?? [];
  const chosen = comparison?.changes.filter(isOn).length ?? 0;

  const apply = () => {
    const c = comparison!;
    const update = new Map<string, ReadonlySet<string>>();
    const add = new Set<number>();
    const remove = new Set<string>();
    c.changes.forEach((one, i) => {
      if (!isOn(one, i)) return;
      if (one.kind === "added") add.add(i);
      else if (one.kind === "gone") remove.add(one.item);
      else if (one.kind === "changed" || one.kind === "values")
        update.set(
          one.item,
          new Set(
            one.fields.flatMap((f) =>
              f.kind === "gone" && f.renamedTo && !notRenamed.has(`${one.item} ${f.place}`)
                ? [f.place]
                : []
            )
          )
        );
    });
    change((doc) => applyComparison(doc.items, doc.suite, c, { update, add, remove }));
    toast.success(`${plural(chosen, "change")} taken over`, {
      action: { label: "Undo", onClick: workspace.undo },
    });
    onOpenChange(false);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-3xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <GitCompare className="h-5 w-5 text-primary" aria-hidden="true" />
            Compare with a new version
          </DialogTitle>
          <DialogDescription>
            Give the new cURL commands, collection or spec, and see which requests, cases and checks
            they touch.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {!comparison ? (
            <PasteOrFile
              label="New version"
              placeholder="Paste the new cURL commands, a Postman collection, an OpenAPI file or a saved suite"
              button="Compare"
              accept=".json,.yaml,.yml,.har,.txt"
              busy={busy}
              problem={problem}
              onRead={(text) => void read(text)}
            />
          ) : (
            <>
              {comparison.different && (
                <Alert variant="warning">
                  This looks like a different API: none of its requests match the ones here.
                </Alert>
              )}
              {!comparison.different && !real.length && (
                <Alert variant="success">
                  No real change: the requests and their fields are the same.
                </Alert>
              )}
              {comparison.version && (
                <Alert>
                  Every address moves from <code>/{comparison.version.from}</code> to{" "}
                  <code>/{comparison.version.to}</code>. That is one change, taken over with the
                  requests below.
                </Alert>
              )}
              <ul className="divide-y rounded-lg border shadow-sm" aria-label="Changes">
                {comparison.changes.map((c, i) => {
                  if (c.kind === "same") return null;
                  const [label, color] = LABELS[c.kind];
                  const key = keyOf(c, i);
                  return (
                    <li key={key} className="space-y-1.5 px-3 py-2 text-sm">
                      <div className="flex items-center gap-2">
                        {c.kind !== "doubt" && (
                          <Checkbox
                            checked={isOn(c, i)}
                            aria-label={`${label}: ${c.name}`}
                            onCheckedChange={() =>
                              setOff((prev) => {
                                const next = new Set(prev);
                                if (next.has(key)) next.delete(key);
                                else next.add(key);
                                return next;
                              })
                            }
                          />
                        )}
                        <Badge className={`${color} shrink-0`}>{label}</Badge>
                        <span className="truncate font-medium">{c.name}</span>
                      </div>
                      {c.kind === "gone" && (
                        <p className="pl-6 text-xs text-muted-foreground">
                          Set aside: it stays in the list with its cases, and out of the code.
                        </p>
                      )}
                      {c.kind === "doubt" && (
                        <label className="flex flex-wrap items-center gap-2 pl-1 text-xs">
                          Several new requests fit. It is now
                          <select
                            className="h-8 rounded-md border border-input bg-background px-2"
                            value=""
                            onChange={(e) => {
                              const index = Number(e.target.value);
                              setPicked((prev) => new Map(prev).set(c.item, index));
                            }}
                          >
                            <option value="">Pick one</option>
                            {c.options.map((o) => (
                              <option key={o.index} value={o.index}>
                                {o.name}
                              </option>
                            ))}
                            <option value={-1}>None of them</option>
                          </select>
                        </label>
                      )}
                      {(c.kind === "changed" || c.kind === "values") && (
                        <ul className="space-y-1 pl-6 text-xs text-muted-foreground">
                          {c.kind === "changed" && c.path && <li>The address is now {c.path}</li>}
                          {c.fields.map((f) => (
                            <li
                              key={f.kind === "body" ? "body" : `${f.kind}${f.place}`}
                              className="flex flex-wrap items-center gap-2"
                            >
                              {f.kind === "gone" && f.renamedTo ? (
                                <label className="flex cursor-pointer items-center gap-2">
                                  <Checkbox
                                    checked={!notRenamed.has(`${c.item} ${f.place}`)}
                                    onCheckedChange={() =>
                                      setNotRenamed((prev) => {
                                        const next = new Set(prev);
                                        const at = `${c.item} ${f.place}`;
                                        if (next.has(at)) next.delete(at);
                                        else next.add(at);
                                        return next;
                                      })
                                    }
                                  />
                                  {placePath(f.place)} was renamed to {placePath(f.renamedTo)}: move{" "}
                                  {plural(f.cases, "case value")} and {plural(f.checks, "check")}
                                </label>
                              ) : (
                                describeField(f)
                              )}
                              {f.kind === "new" && f.required && (
                                <span>
                                  (adds the case &quot;{placePath(f.place)} not sent&quot;)
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
        {comparison && (
          <DialogFooter className="shrink-0 sm:justify-between">
            <Button variant="outline" onClick={() => setIncoming(null)}>
              Compare with another
            </Button>
            <Button onClick={apply} disabled={!chosen}>
              Take over {plural(chosen, "change")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
