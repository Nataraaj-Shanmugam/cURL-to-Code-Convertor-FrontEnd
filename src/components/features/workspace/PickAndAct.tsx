import { useId, useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * A list to pick from and a button that acts on the pick. A closed list changes with every arrow key in some browsers,
 * so acting on the change would take the first entry before the user has seen the second.
 */
export default function PickAndAct({
  label,
  hideLabel,
  options,
  placeholder,
  action,
  className = "",
  autoFocus,
  onPick,
}: {
  label: string;
  hideLabel?: boolean;
  options: ReadonlyArray<{ value: string; text: string }>;
  placeholder: string;
  action: string;
  className?: string;
  autoFocus?: boolean;
  onPick: (value: string) => void;
}) {
  const id = useId();
  const [value, setValue] = useState("");
  const known = options.some((o) => o.value === value) ? value : "";
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
      <label htmlFor={id} className={hideLabel ? "sr-only" : undefined}>
        {label}
      </label>
      <select
        id={id}
        autoFocus={autoFocus}
        className={`h-8 min-w-0 rounded-md border border-input bg-background px-2 text-xs ${className}`}
        value={known}
        onChange={(e) => setValue(e.target.value)}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.text}
          </option>
        ))}
      </select>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-8 px-2.5 text-xs"
        disabled={!known}
        onClick={() => {
          onPick(known);
          setValue("");
        }}
      >
        {action}
      </Button>
    </span>
  );
}
