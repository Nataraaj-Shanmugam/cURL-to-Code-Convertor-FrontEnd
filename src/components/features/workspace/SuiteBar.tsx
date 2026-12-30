import { forwardRef, type ReactNode } from "react";
import {
  BookOpenCheck,
  Code,
  FileUp,
  GitCompare,
  HardDrive,
  Layers,
  ListChecks,
  MoreHorizontal,
  Plus,
  Redo2,
  Save,
  SlidersHorizontal,
  Undo2,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { KeptSuiteApi } from "@/lib/hooks/useKeptSuite";
import { plural } from "./counts";
import { useWorkspaceApi, type Panel } from "./WorkspaceContext";

interface SuiteBarProps {
  /** Things that keep the tests from running. */
  stops: number;
  onOpenFile: () => void;
  /** Several requests: the bar also undoes and generates for all of them. */
  suite: boolean;
  blocked: boolean;
  blockedNoteId?: string;
  /** Whether this browser keeps the suite. */
  kept?: Pick<KeptSuiteApi, "on" | "full">;
}

/** What belongs to the whole suite. With one request it is a slim strip over today's editor. */
const SuiteBar = forwardRef<HTMLDivElement, SuiteBarProps>(function SuiteBar(
  { stops, onOpenFile, suite, blocked, blockedNoteId, kept },
  ref
) {
  const { workspace, open } = useWorkspaceApi()!;
  const { items, canUndo, canRedo, undo, redo, setSuite } = workspace;
  const flows = workspace.suite.flows.length;
  const environments = workspace.suite.environments.length;

  const actions: Array<{
    label: string;
    icon: typeof Plus;
    run: () => void;
    count?: ReactNode;
    alert?: boolean;
    title: string;
  }> = [
    {
      label: "Environments",
      icon: SlidersHorizontal,
      run: () => open({ kind: "environments" }),
      count: environments > 1 ? environments : null,
      title: "Hosts and settings, one column per environment",
    },
    {
      label: "Flows",
      icon: Workflow,
      run: () => open({ kind: "flows" }),
      count: flows || null,
      title: "Pass a token or an ID from one answer to the next request",
    },
    {
      label: "API spec",
      icon: BookOpenCheck,
      run: () => open({ kind: "spec" }),
      title: "Attach an OpenAPI file: limits, statuses and what is covered",
    },
    {
      label: "Compare",
      icon: GitCompare,
      run: () => open({ kind: "compare" }),
      title: "Compare with a new version of the API",
    },
    {
      label: "Ready list",
      icon: ListChecks,
      run: () => open({ kind: "ready" }),
      count: stops || null,
      alert: stops > 0,
      title: "What is still needed before the tests run",
    },
  ];
  const panel = (next: Panel) => () => open(next);

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Suite"
      className={`flex shrink-0 flex-wrap items-center gap-2 rounded-lg border bg-card bg-gradient-to-r from-primary/10 via-card to-card p-1.5 ${
        suite ? "shadow-md md:sticky md:top-[4.5rem] md:z-20" : "shadow-sm"
      }`}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary shadow-inner">
        <Layers className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-[13.5rem] max-w-[16rem] flex-1">
        <Input
          key={workspace.suite.name}
          defaultValue={workspace.suite.name}
          placeholder="Name this suite"
          aria-label="Suite name"
          className="h-7 border-transparent bg-transparent px-1.5 text-sm font-semibold shadow-none placeholder:font-normal hover:border-input focus-visible:bg-background"
          onBlur={(e) => {
            const name = e.target.value.trim();
            setSuite((s) => (s.name === name ? s : { ...s, name }));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <div className="flex items-center gap-1 px-1.5 text-[11px] leading-4 text-muted-foreground">
          <span className="whitespace-nowrap">{plural(items.length, "request")}</span>
          {kept && (
            <button
              type="button"
              onClick={panel({ kind: "keep" })}
              title="Whether this browser keeps the suite between visits, and what else it keeps"
              className={`-my-0.5 inline-flex min-h-6 items-center gap-1 whitespace-nowrap rounded px-1 font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                kept.full
                  ? "text-amber-800 dark:text-amber-300"
                  : kept.on
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-primary"
              }`}
            >
              <HardDrive className="h-3 w-3" aria-hidden="true" />
              {kept.full
                ? "Not kept: no room left"
                : kept.on
                  ? "Kept in this browser"
                  : "Keep in this browser"}
            </button>
          )}
        </div>
      </div>
      {suite && (
        <div className="flex">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={undo}
            disabled={!canUndo}
            aria-label="Undo in the suite"
            title="Undo the last change to the suite"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={redo}
            disabled={!canRedo}
            aria-label="Redo in the suite"
            title="Redo"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5"
          onClick={panel({ kind: "add" })}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add request
        </Button>
        <div className="hidden items-center gap-1.5 xl:flex">
          {actions.map(({ label, icon: Icon, run, count, alert, title }) => (
            <Button
              key={label}
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5"
              onClick={run}
              title={title}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
              {count ? (
                <span
                  className={`rounded-full px-1.5 text-[11px] leading-4 ${
                    alert
                      ? "bg-amber-500/20 text-amber-900 dark:text-amber-200"
                      : "bg-secondary text-secondary-foreground"
                  }`}
                >
                  {count}
                </span>
              ) : null}
            </Button>
          ))}
          <Button size="sm" variant="ghost" className="h-8 gap-1.5" onClick={onOpenFile}>
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            Open
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 gap-1.5"
            onClick={panel({ kind: "save" })}
            title="Save the suite as a file, without its secrets"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Save file
          </Button>
        </div>
        <div className="xl:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="h-8 gap-1.5">
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                Suite
                {stops > 0 && (
                  <span className="rounded-full bg-amber-500/20 px-1.5 text-[11px] leading-4 text-amber-900 dark:text-amber-200">
                    {stops}
                  </span>
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {actions.map(({ label, icon: Icon, run, count }) => (
                <DropdownMenuItem key={label} onClick={run}>
                  <Icon className="mr-2 h-4 w-4" aria-hidden="true" />
                  {label}
                  {count ? (
                    <span className="ml-1 text-xs text-muted-foreground">({count})</span>
                  ) : null}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onClick={onOpenFile}>
                <FileUp className="mr-2 h-4 w-4" aria-hidden="true" />
                Open
              </DropdownMenuItem>
              <DropdownMenuItem onClick={panel({ kind: "save" })}>
                <Save className="mr-2 h-4 w-4" aria-hidden="true" />
                Save file
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {suite && (
          <Button
            size="sm"
            className="h-8 gap-1.5 shadow-md"
            onClick={panel({ kind: "generate" })}
            disabled={blocked}
            aria-describedby={blocked ? blockedNoteId : undefined}
          >
            <Code className="h-3.5 w-3.5" aria-hidden="true" />
            Generate All
          </Button>
        )}
      </div>
    </div>
  );
});

export default SuiteBar;
