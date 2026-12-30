import { FolderOpen, Layers, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { deleteKept, readKept, useKeptSuites, type KeptHandle } from "@/lib/design/keptSuites";
import type { SuiteFileContent } from "@/lib/design/suiteFile";

const when = (at: number): string =>
  new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const requests = (n: number) => `${n} ${n === 1 ? "request" : "requests"}`;

/** Says that a copy is deleted, with a way back for a moment. */
export function deleted(what: string, undo: () => boolean): void {
  toast(what, {
    duration: 8000,
    action: {
      label: "Undo",
      onClick: () => {
        if (!undo()) toast.error("This browser has no room left, so it could not be brought back.");
      },
    },
  });
}

const remove = (ids: readonly string[], what: string) => deleted(what, deleteKept(ids));

/** The suites kept in this browser: open one, or delete it. Nothing where none is kept. */
export default function KeptSuites({
  title,
  current,
  onOpen,
}: {
  title: string;
  /** The one on screen. */
  current?: string;
  /** Without a handle a suite of a newer version of the app, whose copy must not be written over. */
  onOpen: (file: SuiteFileContent, handle?: KeptHandle) => void;
}) {
  const list = useKeptSuites();
  if (!list.length) return null;

  const open = async (id: string) => {
    const { readSuiteFile } = await import("@/lib/design/suiteFile");
    const kept = readKept(id);
    if (!kept) {
      toast.error("This suite was deleted in another tab.");
      return;
    }
    const file = readSuiteFile(kept.text);
    if ("content" in file) onOpen(file.content, file.content.newer ? undefined : kept.handle);
    else toast.error(file.problem);
  };

  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
        {list.length > 1 && (
          <button
            type="button"
            onClick={() =>
              remove(
                list.map((s) => s.id),
                `Deleted ${list.length} suites from this browser`
              )
            }
            className="rounded px-1.5 py-1 text-xs text-muted-foreground underline-offset-4 hover:text-destructive hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Delete all
          </button>
        )}
      </div>
      <ul className="grid max-h-72 gap-2 overflow-y-auto p-0.5 sm:grid-cols-2">
        {list.map(({ id, name, requests: n, savedAt, stamp }) => {
          const title = name || "Unnamed suite";
          return (
            <li
              key={id}
              className="flex items-center gap-2.5 rounded-lg border bg-gradient-to-br from-primary/10 via-card to-card p-2.5 shadow-sm transition-shadow hover:shadow-md"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary shadow-inner">
                <Layers className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold" title={title}>
                  {title}
                </p>
                <p className="truncate text-[11px] leading-4 text-muted-foreground">
                  {stamp ? `${requests(n)}, ${when(savedAt)}` : "It can't be opened"}
                </p>
              </div>
              {id === current ? (
                <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                  On screen
                </span>
              ) : (
                stamp && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 shrink-0 gap-1.5"
                    onClick={() => void open(id)}
                    aria-label={`Open ${title}`}
                  >
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    Open
                  </Button>
                )
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                onClick={() => remove([id], `Deleted ${title} from this browser`)}
                aria-label={`Delete ${title} from this browser`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
