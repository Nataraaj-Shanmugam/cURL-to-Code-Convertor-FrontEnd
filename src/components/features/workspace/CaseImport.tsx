import { useMemo, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import type { ParsedCurl } from "@/types/curl";
import { matchColumns, readTable, withRows, type ColumnUse } from "@/lib/design/csv";
import { tableOf, withTable } from "@/lib/design/editCases";
import { settingName } from "@/lib/design/importDesign";
import { placePath } from "@/lib/design/places";
import { missingPlaces, placesOf, plural, statusOf } from "./counts";

interface CaseImportProps {
  parsed: ParsedCurl;
  onImport: (parsed: ParsedCurl, rows: number) => void;
}

/** A CSV or JSON file, or cells copied from a spreadsheet, as rows of the table. Read once, here. */
export default function CaseImport({ parsed, onImport }: CaseImportProps) {
  const [text, setText] = useState("");
  const [uses, setUses] = useState<ColumnUse[]>([]);
  const [blankIsEmpty, setBlankIsEmpty] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const places = useMemo(
    () => [...placesOf(parsed), ...missingPlaces(parsed)].filter((p) => p.place !== ""),
    [parsed]
  );
  const read = useMemo(() => (text.trim() ? readTable(text) : null), [text]);
  const data = read && "rows" in read ? read : null;

  const load = (next: string) => {
    setText(next);
    const table = next.trim() ? readTable(next) : null;
    if (!table || !("rows" in table)) return setUses([]);
    // A Postman data file fills the variables of the request it came with.
    const variables = new Map(
      table.columns.flatMap((column) => {
        const name = settingName(column);
        const found = Object.entries(parsed.test_design?.sources ?? {}).find(
          ([, s]) => "name" in s && s.name === name
        );
        return found ? [[column, found[0]] as const] : [];
      })
    );
    setUses(matchColumns(table.columns, places, variables));
  };
  const used = uses.filter((u) => u.kind === "field").length;
  const blanks =
    data && !data.json
      ? data.rows.reduce(
          (n, row) => n + uses.filter((u, i) => u.kind === "field" && row[i] == null).length,
          0
        )
      : 0;
  const valueOf = (use: ColumnUse | undefined) =>
    use?.kind === "field" ? `field ${use.place}` : (use?.kind ?? "none");

  return (
    <section
      aria-label="Rows from a file"
      className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          A CSV or JSON file, or cells copied from a spreadsheet. The first row names the fields.
        </p>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 text-xs"
          onClick={() => fileRef.current?.click()}
        >
          <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
          Choose file
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,.txt,.json"
          aria-label="Choose a data file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void file.text().then(load);
          }}
        />
      </div>
      <Textarea
        value={text}
        onChange={(e) => load(e.target.value)}
        aria-label="Rows"
        spellCheck={false}
        placeholder={"name,country,expected\nIndia,IN,201\nunknown country,XX,400"}
        className="min-h-[96px] font-mono text-xs"
      />
      {read && "problem" in read && (
        <p role="alert" className="text-xs text-destructive">
          {read.problem}
        </p>
      )}
      {data && (
        <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {data.columns.map((column, i) => (
              <label key={i} className="flex items-center gap-2 text-xs">
                <span className="w-24 shrink-0 truncate font-mono" title={column}>
                  {column || `column ${i + 1}`}
                </span>
                <select
                  className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-1.5"
                  value={valueOf(uses[i])}
                  onChange={(e) => {
                    const value = e.target.value;
                    const next: ColumnUse = value.startsWith("field ")
                      ? { kind: "field", place: value.slice(6) }
                      : ({ kind: value } as ColumnUse);
                    setUses((prev) => prev.map((u, j) => (j === i ? next : u)));
                  }}
                >
                  <option value="none">Not used</option>
                  <option value="name">Name of the row</option>
                  <option value="status">Expected status</option>
                  {places.map((p) => (
                    <option key={p.place} value={`field ${p.place}`}>
                      {placePath(p.place)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {blanks > 0 && (
            <label className="flex cursor-pointer items-start gap-2 text-xs">
              <Checkbox
                checked={blankIsEmpty}
                onCheckedChange={(on) => setBlankIsEmpty(on === true)}
                className="mt-0.5"
              />
              <span>
                Send an empty text for an empty cell.{" "}
                <span className="text-muted-foreground">
                  {plural(blanks, "cell")} hold nothing: without this, they send what the request
                  has. Write (not sent) in a cell to leave the field out.
                </span>
              </span>
            </label>
          )}
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {plural(data.rows.length, "row")}. A row with the name of one already here replaces
              it.
            </p>
            <Button
              size="sm"
              disabled={!used}
              onClick={() =>
                onImport(
                  withTable(
                    parsed,
                    withRows(tableOf(parsed), data, uses, places, statusOf(parsed), blankIsEmpty)
                  ),
                  data.rows.length
                )
              }
            >
              Use these rows
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
