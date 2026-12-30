import { useMemo, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { personalValues, replacePersonal, replacePersonalIn } from "@/lib/design/personal";
import { placePath } from "@/lib/design/places";
import { suiteSecrets } from "@/lib/design/settings";
import { named, type WorkspaceDoc } from "@/lib/hooks/useWorkspace";

/** What the user decides before a suite leaves the page, for a file or for this browser: its name and whose data it holds. */
export function useBeforeSaving({ items, suite }: WorkspaceDoc) {
  const [name, setName] = useState(suite.name);
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set());
  const secrets = useMemo(() => suiteSecrets(items), [items]);
  const personal = useMemo(() => personalValues(items), [items]);
  const key = (p: { item: string; value: string }) => `${p.item} ${p.value}`;

  /** The suite as it will be saved, or null when nothing in it changes. */
  const decided = (): WorkspaceDoc | null => {
    const swap = personal.filter((p) => !keep.has(key(p)));
    if (!swap.length && suite.name === name.trim()) return null;
    return {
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
  };

  const fields = (note?: string) => (
    <>
      <label className="block text-sm font-medium">
        Name
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Payments API"
          className="mt-1"
        />
        {note && (
          <span className="mt-1 block font-mono text-xs font-normal text-muted-foreground">
            {note}
          </span>
        )}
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
                      {p.kind}, {placePath(p.place)} in{" "}
                      {items.find((i) => i.id === p.item)?.name ?? ""}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
    </>
  );
  return { name: name.trim(), decided, fields };
}
