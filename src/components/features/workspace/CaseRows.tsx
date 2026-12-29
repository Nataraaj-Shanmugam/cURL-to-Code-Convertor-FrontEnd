import { useEffect, useMemo, useRef, useState } from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { ParsedCurl } from "@/types/curl";
import type { CaseRow, CaseValue, Place } from "@/types/design";
import { showIn, type ExpandedCases } from "@/lib/design/cases";
import { cellValue, cells as readCells } from "@/lib/design/csv";
import { addRow, deleteRows, editRow, setCell } from "@/lib/design/editCases";
import { placePath, type PlaceInfo } from "@/lib/design/places";
import { readStatuses } from "./BulkActions";
import { infoOf, plural } from "./counts";
import ValueBox from "./ValueBox";

/** Rows drawn at a time; the rest come with "Show more". */
const PAGE = 60;

interface RowsProps {
  parsed: ParsedCurl;
  rows: ExpandedCases;
  onChange: (parsed: ParsedCurl) => void;
  announce: (text: string) => void;
}

const said = (value: CaseValue, info: PlaceInfo | undefined): string =>
  "absent" in value ? "not sent" : showIn(value, info?.type, !!info?.secret || !!info?.holds);

/** What a cell's text means when it is typed or pasted in the grid. */
function typed(text: string, info: PlaceInfo | undefined): CaseValue {
  const plain = text.trim();
  if (/^not sent$/i.test(plain)) return { absent: true };
  if (plain === "null" && info?.place.startsWith("/")) return { json: "null" };
  // Quotes say "this is text": as a cell shows the text "12" of a number field, or an empty one.
  if (/^"(?:[^"\\]|\\.)*"$/.test(plain)) {
    try {
      JSON.parse(plain);
      return { json: plain };
    } catch {
      // Not JSON's quotes: it is the text itself.
    }
  }
  return cellValue(plain, info);
}

/** The id of a row after it was edited: the first edit of a generated row makes a new, kept one. */
const keptId = (parsed: ParsedCurl, row: CaseRow): string | undefined => {
  const good = parsed.test_design?.cases?.pinned.filter((r) => r.group === "good") ?? [];
  return good.some((r) => r.id === row.id) ? row.id : good[good.length - 1]?.id;
};

/**
 * The rows that should work, as a grid: arrows move, Enter edits, Escape puts the old value back, and a block copied
 * from a spreadsheet can be pasted in. Editing a cell keeps the row as it is from then on.
 */
export function AcceptedRows({ parsed, rows, onChange, announce }: RowsProps) {
  const table = parsed.test_design!.cases!;
  const pinned = useMemo(
    () => new Set(table.pinned.filter((r) => r.group === "good").map((r) => r.id)),
    [table.pinned]
  );
  // Only what differs somewhere is worth a column.
  const columns = useMemo(() => {
    const seen = new Set<Place>();
    for (const f of table.fields) if (f.good.length) seen.add(f.place);
    for (const row of rows.accepted) for (const { place } of row.set) seen.add(place);
    return [...seen].map((place) => ({ place, info: infoOf(parsed, place) }));
  }, [table.fields, rows.accepted, parsed]);
  const [at, setAt] = useState({ row: 0, column: 0 });
  const [editing, setEditing] = useState<{ row: number; column: number } | null>(null);
  const editingNow = useRef(editing);
  editingNow.current = editing;
  const [limit, setLimit] = useState(PAGE);
  const gridRef = useRef<HTMLTableElement>(null);
  const shown = rows.accepted.slice(0, limit);
  const last = columns.length + 1;

  const focusCell = (row: number, column: number) => {
    const next = {
      row: Math.max(0, Math.min(shown.length - 1, row)),
      column: Math.max(0, Math.min(last, column)),
    };
    setAt(next);
    const cell = () =>
      gridRef.current?.querySelector<HTMLElement>(`[data-cell="${next.row}-${next.column}"]`);
    const now = cell();
    // A cell that is still being edited can take the focus only after its box is gone; one the user has started to
    // edit in the meantime keeps it.
    if (now && !now.querySelector("input")) now.focus();
    else requestAnimationFrame(() => !editingNow.current && cell()?.focus());
  };

  // An edited row is kept from then on and moves up to the other kept rows; the focus goes along with it.
  const follow = useRef<{ id: string; column: number } | null>(null);
  /** The edit ended with Enter, not with a click somewhere else. */
  const byKey = useRef(false);
  const saveRow = (next: ParsedCurl, row: CaseRow, column: number) => {
    const id = keptId(next, row);
    if (id !== undefined) follow.current = { id, column };
    onChange(next);
  };
  useEffect(() => {
    const wanted = follow.current;
    follow.current = null;
    const row = wanted ? rows.accepted.findIndex((r) => r.id === wanted.id) : -1;
    if (wanted && row >= 0) return focusCell(row, wanted.column);
    const here = document.activeElement?.closest<HTMLElement>("[data-cell]");
    if (!here || !gridRef.current?.contains(here)) return;
    const [r = 0, c = 0] = here.dataset.cell!.split("-").map(Number);
    setAt({ row: r, column: c });
    // Only when the rows change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.accepted]);

  const valueOf = (row: CaseRow, place: Place) => row.set.find((s) => s.place === place)?.value;
  const shownText = (row: CaseRow, column: number): string => {
    if (column === 0) return row.name;
    if (column === last) return row.expected?.join(", ") ?? "";
    const { place, info } = columns[column - 1]!;
    const value = valueOf(row, place);
    if (value) return said(value, info);
    return info && !info.secret && !info.holds
      ? said({ json: info.json }, info)
      : info
        ? "•••"
        : "not sent";
  };

  const write = (row: CaseRow, column: number, text: string, from: ParsedCurl): ParsedCurl => {
    if (column === 0) return editRow(from, "good", row, { name: text.trim() });
    if (column === last) {
      const expected = text.trim() ? readStatuses(text) : [];
      return typeof expected === "string" ? from : editRow(from, "good", row, { expected });
    }
    const { place, info } = columns[column - 1]!;
    const value = typed(text, info);
    const own = info && "json" in value && value.json === info.json;
    return editRow(from, "good", row, { set: setCell(row, place, own ? null : value) });
  };

  const paste = (text: string) => {
    const block = readCells(text.replace(/\r/g, "").replace(/\n$/, ""), "\t");
    let next = parsed;
    let count = 0;
    let first: string | undefined;
    block.forEach((line, i) => {
      const row = rows.accepted[at.row + i];
      const start = Math.max(1, at.column);
      if (!row) {
        const set = line.flatMap((cell, j) => {
          const column = columns[start - 1 + j];
          return column && cell !== ""
            ? [{ place: column.place, value: typed(cell, column.info) }]
            : [];
        });
        if (set.length) {
          next = addRow(next, "good", { name: "", set });
          count++;
        }
        return;
      }
      let set = row.set;
      line.forEach((cell, j) => {
        const column = columns[start - 1 + j];
        if (!column) return;
        const value = typed(cell, column.info);
        const own = column.info && "json" in value && value.json === column.info.json;
        set = setCell({ ...row, set }, column.place, own ? null : value);
      });
      next = editRow(next, "good", row, { set });
      if (!i) first = keptId(next, row);
      count++;
    });
    if (first) follow.current = { id: first, column: at.column };
    onChange(next);
    announce(`Pasted ${plural(count, "row")}`);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing) return;
    const { row, column } = at;
    const moves: Record<string, [number, number]> = {
      ArrowUp: [row - 1, column],
      ArrowDown: [row + 1, column],
      ArrowLeft: [row, column - 1],
      ArrowRight: [row, column + 1],
      Home: [e.ctrlKey ? 0 : row, 0],
      End: [e.ctrlKey ? shown.length - 1 : row, last],
    };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      focusCell(...move);
    } else if (e.key === "Enter" || e.key === "F2") {
      if ((e.target as HTMLElement).closest("button")) return;
      e.preventDefault();
      setEditing({ row, column });
    } else if (e.key === "Delete" && column > 0 && column < last) {
      e.preventDefault();
      const target = rows.accepted[row]!;
      const { place } = columns[column - 1]!;
      if (valueOf(target, place))
        saveRow(
          editRow(parsed, "good", target, { set: setCell(target, place, null) }),
          target,
          column
        );
    }
  };

  const cell = (row: CaseRow, r: number, column: number) => {
    const isHere = at.row === r && at.column === column;
    const inEdit = editing?.row === r && editing.column === column;
    const changed = column > 0 && column < last && !!valueOf(row, columns[column - 1]!.place);
    const text = shownText(row, column);
    const props = {
      "data-cell": `${r}-${column}`,
      tabIndex: isHere ? 0 : -1,
      onFocus: () => setAt({ row: r, column }),
      onDoubleClick: () => setEditing({ row: r, column }),
      className: `border-l px-2 py-1 text-left font-mono font-normal first:border-l-0 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-ring ${
        column > 0 && column < last && !changed ? "text-muted-foreground/70" : ""
      }`,
    };
    const inside = inEdit ? (
      <input
        autoFocus
        defaultValue={text === "•••" ? "" : text}
        aria-label={
          column === 0
            ? "Row name"
            : column === last
              ? "Expected status"
              : placePath(columns[column - 1]!.place)
        }
        className="w-full min-w-[6rem] rounded border border-input bg-background px-1 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-ring"
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.dataset.cancelled = "1";
            setEditing(null);
            focusCell(r, column);
          } else if (e.key === "Enter") {
            e.preventDefault();
            byKey.current = true;
            e.currentTarget.blur();
            if (!follow.current) focusCell(r, column);
          }
        }}
        onBlur={(e) => {
          if (e.target.dataset.cancelled) return;
          setEditing(null);
          const keep = byKey.current;
          byKey.current = false;
          if (e.target.value === text || (text === "•••" && !e.target.value)) return;
          const next = write(row, column, e.target.value, parsed);
          if (next === parsed) return;
          if (keep) saveRow(next, row, column);
          else onChange(next);
        }}
      />
    ) : (
      <span className="block max-w-[16rem] truncate">
        {text ||
          (column === last ? <span className="text-muted-foreground/60">as above</span> : "")}
      </span>
    );
    return column === 0 ? (
      <th key={column} scope="row" role="rowheader" {...props}>
        {inside}
      </th>
    ) : (
      <td key={column} role="gridcell" {...props}>
        {inside}
      </td>
    );
  };

  return (
    <div>
      <div className="overflow-x-auto rounded-lg border shadow-sm">
        <table
          ref={gridRef}
          role="grid"
          aria-label="Rows that should work"
          aria-rowcount={rows.accepted.length + 1}
          aria-colcount={columns.length + 3}
          className="w-full text-xs"
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            if (editing) return;
            const text = e.clipboardData.getData("text/plain");
            if (!text) return;
            e.preventDefault();
            paste(text);
          }}
        >
          <thead className="bg-muted text-left">
            <tr>
              <th scope="col" className="px-2 py-1.5 font-medium">
                Row
              </th>
              {columns.map(({ place }) => (
                <th key={place} scope="col" className="border-l px-2 py-1.5 font-mono font-medium">
                  {placePath(place)}
                </th>
              ))}
              <th scope="col" className="border-l px-2 py-1.5 font-medium">
                Status
              </th>
              <th scope="col" className="w-10">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row, r) => (
              <tr key={row.id} aria-rowindex={r + 2} className="border-t hover:bg-accent/20">
                {[0, ...columns.map((_, i) => i + 1), last].map((column) => cell(row, r, column))}
                <td className="border-l px-1 text-center">
                  <RowMenu
                    name={row.name}
                    pinned={pinned.has(row.id)}
                    onRename={() => setEditing({ row: r, column: 0 })}
                    onPin={() => onChange(editRow(parsed, "good", row, { name: row.name }))}
                    onDuplicate={() =>
                      onChange(addRow(parsed, "good", { ...row, name: `${row.name} (copy)` }))
                    }
                    onDelete={() => onChange(deleteRows(parsed, "good", [row]))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <More
        total={rows.accepted.length}
        shown={shown.length}
        onMore={() => setLimit((l) => l + PAGE)}
      />
    </div>
  );
}

function RowMenu({
  name,
  pinned,
  onRename,
  onPin,
  onDuplicate,
  onDelete,
}: {
  name: string;
  pinned: boolean;
  onRename: () => void;
  onPin: () => void;
  onDuplicate?: () => void;
  onDelete: () => void;
}) {
  // The menu hands the focus back when it closes; the name's box takes it only after that.
  const renames = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Actions for the row ${name}`}
          className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(e) => {
          if (!renames.current) return;
          renames.current = false;
          e.preventDefault();
          onRename();
        }}
      >
        <DropdownMenuItem onClick={() => (renames.current = true)}>Rename</DropdownMenuItem>
        <DropdownMenuItem disabled={pinned} onClick={onPin}>
          {pinned ? "Kept as it is" : "Keep as it is"}
        </DropdownMenuItem>
        {onDuplicate && <DropdownMenuItem onClick={onDuplicate}>Duplicate</DropdownMenuItem>}
        <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={onDelete}>
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function More({ total, shown, onMore }: { total: number; shown: number; onMore: () => void }) {
  if (total <= shown) return null;
  return (
    <Button variant="ghost" size="sm" className="mt-1 h-7 text-xs" onClick={onMore}>
      Show {Math.min(PAGE, total - shown)} more ({total - shown} not shown)
    </Button>
  );
}

/** The rows that should be rejected: each changes one thing, so a list is enough. */
export function RejectedRows({ parsed, rows, onChange, usual }: RowsProps & { usual: number[] }) {
  const [filter, setFilter] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const table = parsed.test_design!.cases!;
  const pinned = new Set(table.pinned.filter((r) => r.group === "bad").map((r) => r.id));
  const places = useMemo(
    () => [...new Set(rows.rejected.flatMap((r) => r.set.map((s) => s.place)))],
    [rows.rejected]
  );
  const listed = filter
    ? rows.rejected.filter((r) => r.set.some((s) => s.place === filter))
    : rows.rejected;
  const shown = listed.slice(0, limit);

  return (
    <div className="space-y-2">
      {places.length > 1 && (
        <label className="flex items-center gap-2 text-xs">
          Field
          <select
            value={places.includes(filter) ? filter : ""}
            onChange={(e) => setFilter(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs"
          >
            <option value="">All ({rows.rejected.length})</option>
            {places.map((place) => (
              <option key={place} value={place}>
                {placePath(place)}
              </option>
            ))}
          </select>
        </label>
      )}
      <ul
        className="divide-y rounded-lg border shadow-sm"
        aria-label="Rows that should be rejected"
      >
        {shown.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-center gap-2 px-2 py-1.5 text-xs hover:bg-accent/20"
          >
            <div className="min-w-[10rem] flex-1">
              {renaming === row.id ? (
                <Input
                  autoFocus
                  defaultValue={row.name}
                  aria-label={`New name for the row ${row.name}`}
                  className="h-7 font-mono text-xs"
                  onBlur={(e) => {
                    setRenaming(null);
                    if (e.target.value.trim() !== row.name)
                      onChange(editRow(parsed, "bad", row, { name: e.target.value.trim() }));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                />
              ) : (
                <span className="font-mono">{row.name}</span>
              )}
            </div>
            <Input
              key={`s${row.expected?.join()}`}
              defaultValue={row.expected?.join(", ") ?? ""}
              placeholder={usual.join(" or ")}
              aria-label={`Expected status of ${row.name}`}
              className="h-7 w-24 font-mono text-xs"
              onBlur={(e) => {
                const text = e.target.value;
                if (text === (row.expected?.join(", ") ?? "")) return;
                const expected = text.trim() ? readStatuses(text) : [];
                if (typeof expected === "string") e.target.value = row.expected?.join(", ") ?? "";
                else onChange(editRow(parsed, "bad", row, { expected }));
              }}
            />
            <Input
              key={`c${row.contains}`}
              defaultValue={row.contains ?? ""}
              placeholder="answer contains"
              aria-label={`Text the answer to ${row.name} must hold`}
              className="h-7 w-36 text-xs"
              onBlur={(e) => {
                if (e.target.value !== (row.contains ?? ""))
                  onChange(editRow(parsed, "bad", row, { contains: e.target.value }));
              }}
            />
            <RowMenu
              name={row.name}
              pinned={pinned.has(row.id)}
              onRename={() => setRenaming(row.id)}
              onPin={() => onChange(editRow(parsed, "bad", row, { name: row.name }))}
              onDelete={() => onChange(deleteRows(parsed, "bad", [row]))}
            />
          </li>
        ))}
      </ul>
      <More total={listed.length} shown={shown.length} onMore={() => setLimit((l) => l + PAGE)} />
    </div>
  );
}

/** A row written by hand: one or more places, each with a value. */
export function RowMaker({
  parsed,
  places,
  onAdd,
}: {
  parsed: ParsedCurl;
  places: readonly PlaceInfo[];
  onAdd: (group: "good" | "bad", set: CaseRow["set"]) => void;
}) {
  const [group, setGroup] = useState<"good" | "bad">("good");
  const [place, setPlace] = useState(places[0]?.place ?? "");
  const [set, setSet] = useState<CaseRow["set"]>([]);
  const info = infoOf(parsed, place);
  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-xs shadow-inner">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={group}
          onChange={(e) => setGroup(e.target.value as "good" | "bad")}
          aria-label="Kind of row"
          className="h-8 rounded-md border border-input bg-background px-2"
        >
          <option value="good">Should work</option>
          <option value="bad">Should be rejected</option>
        </select>
        <select
          value={place}
          onChange={(e) => setPlace(e.target.value)}
          aria-label="Field to change"
          className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono"
        >
          {places.map((p) => (
            <option key={p.place} value={p.place}>
              {placePath(p.place)}
            </option>
          ))}
        </select>
      </div>
      <ValueBox
        key={place}
        info={info}
        label={`Value of ${placePath(place)} in the new row`}
        button="Set"
        onAdd={(values) =>
          setSet((prev) => [...prev.filter((s) => s.place !== place), { place, value: values[0]! }])
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-muted-foreground">
          {set.length
            ? set
                .map((s) => `${placePath(s.place)}=${said(s.value, infoOf(parsed, s.place))}`)
                .join(", ")
            : "as in the request"}
        </p>
        <Button
          size="sm"
          className="h-8 gap-1 text-xs"
          disabled={!set.length}
          onClick={() => {
            onAdd(group, set);
            setSet([]);
          }}
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          Add row
        </Button>
      </div>
    </div>
  );
}
