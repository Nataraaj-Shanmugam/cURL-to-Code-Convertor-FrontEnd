import { useMemo, useState } from "react";
import { Eraser } from "lucide-react";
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
import { browserHeaders, removeHeaders } from "@/lib/curl/browserHeaders";
import { plural } from "./counts";
import { useWorkspaceApi } from "./WorkspaceContext";

/** Headers a browser adds and a test doesn't need, for the whole suite at once. */
export default function BrowserHeadersDialog({
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void;
}) {
  const { workspace, announce } = useWorkspaceApi()!;
  const { items, updateRequests } = workspace;
  const found = useMemo(() => {
    const out = new Map<string, { name: string; ticked: boolean; count: number }>();
    for (const { parsed } of items)
      for (const { name, ticked } of browserHeaders(parsed)) {
        const key = name.toLowerCase();
        const known = out.get(key);
        if (known) known.count++;
        else out.set(key, { name, ticked, count: 1 });
      }
    return [...out.values()];
  }, [items]);
  const [keep, setKeep] = useState<ReadonlySet<string>>(
    () => new Set(found.filter((h) => !h.ticked).map((h) => h.name))
  );
  const chosen = found.filter((h) => !keep.has(h.name));

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <Eraser className="h-5 w-5 text-primary" aria-hidden="true" />
            Remove browser headers
          </DialogTitle>
          <DialogDescription>
            Your browser added these when the request was copied. Origin and Referer are kept unless
            you tick them, because some APIs check them.
          </DialogDescription>
        </DialogHeader>
        <ul className="min-h-0 flex-1 divide-y overflow-y-auto rounded-lg border shadow-sm">
          {found.map((h) => (
            <li key={h.name}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent/30">
                <Checkbox
                  checked={!keep.has(h.name)}
                  onCheckedChange={(c) =>
                    setKeep((prev) => {
                      const next = new Set(prev);
                      if (c) next.delete(h.name);
                      else next.add(h.name);
                      return next;
                    })
                  }
                />
                <span className="flex-1 font-mono text-xs">{h.name}</span>
                <span className="text-xs text-muted-foreground">
                  in {plural(h.count, "request")}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <DialogFooter className="shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!chosen.length}
            onClick={() => {
              const names = new Set(chosen.map((h) => h.name));
              updateRequests((parsed) =>
                browserHeaders(parsed).length ? removeHeaders(parsed, names) : parsed
              );
              announce(`Removed ${plural(chosen.length, "browser header")}`);
              onOpenChange(false);
            }}
          >
            Remove {plural(chosen.length, "header")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
