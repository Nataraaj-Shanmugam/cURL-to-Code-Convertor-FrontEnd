import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Copy,
  EyeOff,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { MethodBadge } from "@/components/ui/method-badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { deriveItemPath, isItemEdited } from "@/lib/hooks/useBatchEditor";
import type { BatchItem } from "@/types/batch";
import { caseCount, plural } from "./counts";
import { useWorkspaceApi } from "./WorkspaceContext";

/** Every row is this tall, so a long list can draw only the ones in view. */
const ROW = 44;
const DRAW_ALL = 60;
const EXTRA = 8;

interface RequestListProps {
  ticked: ReadonlySet<string>;
  onTick: (id: string, range: boolean) => void;
  onRemove: (id: string) => void;
  /** Requests with something still to fill in. */
  incomplete: ReadonlySet<string>;
  /** On a small screen the list stands under the picker, and only when it is asked for. */
  unfolded: boolean;
}

export default function RequestList({
  ticked,
  onTick,
  onRemove,
  incomplete,
  unfolded,
}: RequestListProps) {
  const { workspace, announce } = useWorkspaceApi()!;
  const { items, suite, selectedId, select, move, duplicate, rename, updateRequests } = workspace;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const boxRef = useRef<HTMLUListElement>(null);
  /** The menu hands the focus back when it closes; the name's box takes it only after that. */
  const renameNext = useRef(false);
  const [view, setView] = useState({ top: 0, height: 800 });
  const drawAll = items.length <= DRAW_ALL;

  useEffect(() => {
    const box = boxRef.current;
    if (drawAll || !box) return;
    const read = () => setView({ top: box.scrollTop, height: box.clientHeight || 800 });
    read();
    box.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    return () => {
      box.removeEventListener("scroll", read);
      window.removeEventListener("resize", read);
    };
  }, [drawAll]);

  // The chosen request stays in view when it is picked elsewhere (undo, the ready list, a new request).
  useEffect(() => {
    const box = boxRef.current;
    const at = items.findIndex((i) => i.id === selectedId);
    if (!box || at < 0) return;
    const top = at * ROW;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (box.clientHeight && top + ROW > box.scrollTop + box.clientHeight)
      box.scrollTop = top + ROW - box.clientHeight;
    // Only when the choice changes, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const from = drawAll ? 0 : Math.max(0, Math.floor(view.top / ROW) - EXTRA);
  const to = drawAll ? items.length : Math.ceil((view.top + view.height) / ROW) + EXTRA;
  const shown = useMemo(() => items.slice(from, to), [items, from, to]);

  const moveBy = (item: BatchItem, by: number) => {
    const at = items.findIndex((i) => i.id === item.id) + by;
    if (at < 0 || at >= items.length) return;
    move(item.id, at);
    announce(`${item.name} is now number ${at + 1} of ${items.length}`);
  };

  return (
    <ul
      ref={boxRef}
      id="request-list"
      className={`${unfolded ? "flex max-h-[45vh] border-t shadow-inner" : "hidden"} min-h-0 flex-1 flex-col overflow-y-auto py-1 md:flex md:max-h-none md:border-t-0 md:shadow-none`}
      aria-label="Requests"
    >
      {from > 0 && <li aria-hidden="true" className="shrink-0" style={{ height: from * ROW }} />}
      {shown.map((item, n) => {
        const index = from + n;
        const selected = item.id === selectedId;
        const edited = isItemEdited(item);
        const design = item.parsed.test_design;
        const cases = caseCount(item.parsed, suite);
        const checks = design?.checks?.length ?? 0;
        const off = design?.off === true;
        const todo = incomplete.has(item.id);
        const title = design?.name?.trim() || deriveItemPath(item.parsed, index);
        const about = [
          cases > 0 && plural(cases, "case"),
          checks > 0 && plural(checks, "check"),
          edited && "edited",
          todo && "something is still to fill in",
          off && "left out of the code",
        ].filter(Boolean);
        return (
          <li
            key={item.id}
            draggable={renaming !== item.id}
            aria-setsize={items.length}
            aria-posinset={index + 1}
            onDragStart={(e) => {
              setDragged(item.id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", item.name);
            }}
            onDragOver={(e) => {
              if (!dragged) return;
              e.preventDefault();
              setOver(index);
            }}
            onDrop={(e) => {
              if (!dragged) return;
              e.preventDefault();
              move(dragged, index);
              setDragged(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragged(null);
              setOver(null);
            }}
            style={{ height: ROW - 4 }}
            className={`group relative mx-1 my-0.5 flex shrink-0 items-center gap-1 rounded-md pr-1 transition-shadow ${
              selected
                ? "border border-primary/30 bg-primary/10 shadow-sm"
                : "border border-transparent hover:bg-muted/60"
            } ${dragged === item.id ? "opacity-40" : ""} ${off ? "opacity-60" : ""} ${
              over === index && dragged && dragged !== item.id ? "ring-2 ring-primary/50" : ""
            }`}
          >
            <span className="relative flex h-full w-6 shrink-0 items-center justify-center">
              <GripVertical
                aria-hidden="true"
                className="h-3.5 w-3.5 cursor-grab text-muted-foreground/50 group-focus-within:opacity-0 group-hover:opacity-0"
                style={ticked.size ? { opacity: 0 } : undefined}
              />
              <Checkbox
                checked={ticked.has(item.id)}
                onClick={(e) => onTick(item.id, e.shiftKey)}
                aria-label={`Select ${item.name}`}
                className={`absolute ${
                  ticked.size
                    ? ""
                    : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                }`}
              />
            </span>
            {renaming === item.id ? (
              <Input
                autoFocus
                defaultValue={design?.name ?? title}
                aria-label={`New name for ${item.name}`}
                className="h-8 flex-1 text-xs"
                onFocus={(e) => e.target.select()}
                onBlur={(e) => {
                  if (e.target.value.trim() !== title) rename(item.id, e.target.value);
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    e.currentTarget.value = title;
                    setRenaming(null);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => select(item.id)}
                onDoubleClick={() => setRenaming(item.id)}
                onKeyDown={(e) => {
                  if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                    e.preventDefault();
                    moveBy(item, e.key === "ArrowUp" ? -1 : 1);
                  } else if (e.key === "F2") setRenaming(item.id);
                }}
                aria-current={selected ? "true" : undefined}
                aria-describedby={about.length ? `${item.id}-about` : undefined}
                title={item.name}
                className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <MethodBadge method={item.parsed.method || "GET"} className="shrink-0" />{" "}
                <span className={`flex-1 truncate text-xs ${off ? "line-through" : ""}`}>
                  {title}
                </span>
                {todo && (
                  <AlertCircle
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                  />
                )}
                {cases > 0 && (
                  <span aria-hidden="true" title={plural(cases, "case")} className={COUNT}>
                    {cases}
                  </span>
                )}
                {checks > 0 && (
                  <span aria-hidden="true" title={plural(checks, "check")} className={COUNT}>
                    ✓{checks}
                  </span>
                )}
                {edited && (
                  <span
                    aria-hidden="true"
                    title="Edited"
                    data-testid="edited-dot"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                  />
                )}
              </button>
            )}
            {about.length > 0 && (
              <span id={`${item.id}-about`} className="sr-only">
                {sentence(about.join(", "))}
              </span>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Actions for ${item.name}`}
                  className="inline-flex h-7 w-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-opacity hover:bg-accent hover:text-accent-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100 data-[state=open]:opacity-100 md:opacity-0 [@media(hover:none)]:opacity-100"
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                onCloseAutoFocus={(e) => {
                  if (!renameNext.current) return;
                  renameNext.current = false;
                  e.preventDefault();
                  setRenaming(item.id);
                }}
              >
                <DropdownMenuItem onClick={() => (renameNext.current = true)}>
                  <Pencil className="mr-2 h-4 w-4" aria-hidden="true" />
                  Rename
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => duplicate(item.id)}>
                  <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
                  Duplicate
                </DropdownMenuItem>
                <DropdownMenuItem disabled={index === 0} onClick={() => moveBy(item, -1)}>
                  <ArrowUp className="mr-2 h-4 w-4" aria-hidden="true" />
                  Move up
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={index === items.length - 1}
                  onClick={() => moveBy(item, 1)}
                >
                  <ArrowDown className="mr-2 h-4 w-4" aria-hidden="true" />
                  Move down
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    updateRequests(
                      (parsed) => {
                        const { off: _off, ...rest } = parsed.test_design ?? {};
                        return { ...parsed, test_design: off ? rest : { ...rest, off: true } };
                      },
                      new Set([item.id])
                    )
                  }
                >
                  <EyeOff className="mr-2 h-4 w-4" aria-hidden="true" />
                  {off ? "Use it in the code again" : "Leave out of the code"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={() => onRemove(item.id)}
                >
                  <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        );
      })}
      {to < items.length && (
        <li aria-hidden="true" className="shrink-0" style={{ height: (items.length - to) * ROW }} />
      )}
    </ul>
  );
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const COUNT =
  "shrink-0 rounded bg-background/80 px-1 font-mono text-[10px] leading-4 text-muted-foreground shadow-sm";
