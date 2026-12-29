import { useId, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CaseValue } from "@/types/design";
import { readTyped, typedAs, type TypedAs } from "@/lib/design/editCases";
import { cells } from "@/lib/design/csv";
import type { PlaceInfo } from "@/lib/design/places";

const NAMES: Record<TypedAs, string> = {
  text: "Text",
  number: "Number",
  json: "Other JSON",
  absent: "Not sent",
  long: "Long text",
  variable: "A variable",
  file: "A file",
};

const HINTS: Record<TypedAs, string> = {
  text: "abc",
  number: "10.50",
  json: 'true, null, ["a"]',
  absent: "",
  long: "How many characters",
  variable: "OTHER_USER_TOKEN",
  file: "files/other.pdf",
};

/** The types that make sense for a place: outside a JSON body everything is text. */
export function typesFor(info: PlaceInfo | undefined): TypedAs[] {
  if (info?.type === "file") return ["file", "absent"];
  const base: TypedAs[] =
    info && !info.place.startsWith("/") ? ["text", "long"] : ["text", "number", "json", "long"];
  return [...base, ...(info?.alwaysSent ? [] : (["absent"] as const)), "variable"];
}

interface ValueBoxProps {
  info: PlaceInfo | undefined;
  /** What the box is for, read out before the field: "Value that should work for country". */
  label: string;
  button?: string;
  onAdd: (values: CaseValue[]) => void;
}

/** A value with its type beside it, so "123" and 123 are never mixed up. A pasted column adds every cell. */
export default function ValueBox({ info, label, button = "Add", onAdd }: ValueBoxProps) {
  const [as, setAs] = useState<TypedAs>(() => typedAs(info));
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const problemId = useId();

  const add = (texts: string[]) => {
    const values: CaseValue[] = [];
    for (const one of texts) {
      const read = readTyped(one, as, info);
      if ("problem" in read) return setProblem(read.problem);
      values.push(read.value);
    }
    onAdd(values);
    setText("");
    setProblem("");
  };

  return (
    <div className="space-y-1">
      <form
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          add([text]);
        }}
      >
        <select
          value={as}
          onChange={(e) => {
            setAs(e.target.value as TypedAs);
            setProblem("");
          }}
          aria-label={`Type: ${label}`}
          className="h-8 w-[6.5rem] shrink-0 rounded-md border border-input bg-background px-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
        >
          {typesFor(info).map((t) => (
            <option key={t} value={t}>
              {NAMES[t]}
            </option>
          ))}
        </select>
        <Input
          value={text}
          disabled={as === "absent"}
          onChange={(e) => {
            setText(e.target.value);
            setProblem("");
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData
              .getData("text/plain")
              .replace(/\r/g, "")
              .replace(/\n$/, "");
            if (!/[\n\t]/.test(pasted) || as === "json") return;
            e.preventDefault();
            add(
              cells(pasted, "\t")
                .flat()
                .filter((c) => c !== "")
            );
          }}
          aria-label={label}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? problemId : undefined}
          placeholder={HINTS[as]}
          className="h-8 min-w-0 flex-1 font-mono text-xs"
        />
        <Button type="submit" variant="outline" size="sm" className="h-8 gap-1 px-2 text-xs">
          <Plus className="h-3 w-3" aria-hidden="true" />
          {button}
        </Button>
      </form>
      {problem && (
        <p id={problemId} role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
