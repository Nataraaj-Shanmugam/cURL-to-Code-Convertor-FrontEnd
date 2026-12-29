import { useEffect, useMemo, useRef, useState } from "react";
import { deriveMethodName } from "@/lib/hooks/useBatchEditor";
import BatchCodeGenerationDialog from "@/components/features/curl/BatchCodeGenerationDialog";
import CodeGenerationDialog from "@/components/features/curl/CodeGenerationDialog";
import {
  DEFAULT_SUITE_SETTINGS,
  included,
  isSuiteDesigned,
  methodNameOf,
  readSettings,
} from "@/lib/design/generateSettings";
import type { SuiteSettings } from "@/lib/codegen/suite";
import { uniqueName } from "@/lib/hooks/useBatchEditor";
import { setTargetChoice, useTargetChoice } from "@/lib/codegen/targetChoice";
import SetupChoice from "./SetupChoice";
import SuiteGenerateDialog from "./SuiteGenerateDialog";
import { useWorkspaceApi } from "./WorkspaceContext";

interface GenerateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The suite's saved choices; null when none were made. */
  settings: Record<string, unknown> | null;
  onSettings: (settings: Record<string, unknown>) => void;
  /** Only this request of the suite. */
  only?: string;
}

/**
 * Generate, for one request or the whole suite. "Everything in one file" for requests with nothing designed around
 * them is the code the app has always written, with its own settings; anything else is a suite's project.
 */
export default function GenerateDialog({
  open,
  onOpenChange,
  settings: saved,
  onSettings,
  only,
}: GenerateDialogProps) {
  const { workspace } = useWorkspaceApi()!;
  const { items: all } = workspace;
  const alone = only !== undefined || all.length === 1;
  // One request out of many keeps its own choices, so the suite's stay as they were.
  const partial = only !== undefined && all.length > 1;
  // One language for the whole app: the live code shows the same.
  const target = useTargetChoice();
  const [own, setSettings] = useState<SuiteSettings>(() => {
    const base = {
      ...DEFAULT_SUITE_SETTINGS,
      setup: alone ? ("single" as const) : DEFAULT_SUITE_SETTINGS.setup,
    };
    const read = readSettings(saved, base);
    return partial ? { ...read, setup: "single" } : read;
  });
  const settings = useMemo<SuiteSettings>(() => ({ ...own, target }), [own, target]);
  const update = (patch: Partial<SuiteSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    if (!partial) onSettings(next as unknown as Record<string, unknown>);
    if (patch.target) setTargetChoice(patch.target);
  };

  const items = useMemo(
    () => (only === undefined ? included(all) : all.filter((i) => i.id === only)),
    [all, only]
  );
  const suite = useMemo(
    () => (partial ? { ...workspace.suite, flows: [] } : workspace.suite),
    [workspace.suite, partial]
  );
  const classic = settings.setup === "single" && items.length > 0 && !isSuiteDesigned(items, suite);

  // Changing the setup can swap one dialog for the other, so where focus goes back to is kept here.
  const opener = useRef<Element | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) opener.current = document.activeElement;
  wasOpen.current = open;
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => {
      if (document.activeElement === document.body && opener.current instanceof HTMLElement)
        opener.current.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [open]);

  const lead = <SetupChoice value={settings.setup} onChange={(setup) => update({ setup })} />;
  const names = useMemo(() => {
    const taken = new Set<string>();
    return Object.fromEntries(
      items.map((item, i) => {
        const name = uniqueName(methodNameOf(item.parsed, i), taken);
        taken.add(name);
        return [item.id, name];
      })
    );
  }, [items]);

  if (classic && alone) {
    const { parsed } = items[0]!;
    const { name, status } = parsed.test_design ?? {};
    return (
      <CodeGenerationDialog
        key={`${name} ${status}`}
        open={open}
        onOpenChange={onOpenChange}
        parsedData={parsed}
        lead={lead}
        initial={{
          ...(name && methodNameOf(parsed, 0) !== deriveMethodName(parsed, 0)
            ? { methodName: methodNameOf(parsed, 0) }
            : {}),
          ...(status?.length ? { statusCode: String(status[0]) } : {}),
        }}
      />
    );
  }
  if (classic)
    return (
      <BatchCodeGenerationDialog
        open={open}
        onOpenChange={onOpenChange}
        items={items}
        names={names}
        lead={lead}
      />
    );
  return (
    <SuiteGenerateDialog
      open={open}
      onOpenChange={onOpenChange}
      items={items}
      suite={suite}
      settings={settings}
      onSettings={update}
      lead={lead}
    />
  );
}
