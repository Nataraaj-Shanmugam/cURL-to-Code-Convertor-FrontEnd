import { memo } from "react";
import { AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MethodBadge } from "@/components/ui/method-badge";
import {
  Plus,
  Trash2,
  FileText,
  Globe,
  List,
  Shield,
  Flag,
  Settings,
  Link2,
  Cookie,
} from "lucide-react";
import { useEditorContext } from "./EditorContext";
import EditableField from "./EditableField";
import { ROW_DELETE } from "./rowActions";
import { encodePath } from "@/lib/utils/fieldPath";
import { fieldLabel, usesPlainLabels } from "@/lib/utils/fieldLabels";
import { useSectionHeadingLevel } from "@/components/layout/PageHeading";

// Section styling config — static, never changes
const sectionStyles: Record<string, { icon: typeof Globe; borderColor: string }> = {
  request: { icon: Globe, borderColor: "border-l-primary" },
  headers: { icon: FileText, borderColor: "border-l-blue-500" },
  query_params: { icon: List, borderColor: "border-l-amber-500" },
  cookies: { icon: Cookie, borderColor: "border-l-orange-500" },
  auth: { icon: Shield, borderColor: "border-l-emerald-500" },
  auth_config: { icon: Shield, borderColor: "border-l-emerald-500" },
  flags: { icon: Flag, borderColor: "border-l-violet-500" },
  misc_flags: { icon: Flag, borderColor: "border-l-violet-400" },
  ssl_config: { icon: Shield, borderColor: "border-l-rose-500" },
  proxy_config: { icon: Globe, borderColor: "border-l-yellow-500" },
  network_config: { icon: Settings, borderColor: "border-l-teal-500" },
  transfer_config: { icon: Settings, borderColor: "border-l-sky-500" },
  protocol_config: { icon: Settings, borderColor: "border-l-lime-500" },
  output_config: { icon: FileText, borderColor: "border-l-fuchsia-500" },
  ftp_config: { icon: Globe, borderColor: "border-l-pink-500" },
  mail_config: { icon: FileText, borderColor: "border-l-red-500" },
  path_parameters: { icon: Link2, borderColor: "border-l-cyan-500" },
  context: { icon: Settings, borderColor: "border-l-slate-500" },
  data: { icon: FileText, borderColor: "border-l-indigo-500" },
};

interface Row {
  key: string;
  segments: string[];
  value: unknown;
}

const isGroup = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The rows of a keyed section. The parser nests some settings one level (`proxy_config.basic.proxy`); those
 * groups are opened so each setting is its own row instead of a block of JSON. `location` is curl's name for
 * the same switch as `follow_redirects`, so only one of them is shown.
 */
function sectionRows(
  sectionKey: string,
  data: Record<string, unknown>,
  isTopLevel: boolean
): Row[] {
  const rows: Row[] = [];
  const flatten = sectionKey.endsWith("_config");
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined) continue;
    if (flatten && isGroup(value)) {
      for (const [inner, v] of Object.entries(value)) {
        if (v === null || v === undefined || v === false || v === "") continue;
        rows.push({ key: inner, segments: [sectionKey, key, inner], value: v });
      }
      continue;
    }
    rows.push({ key, segments: isTopLevel ? [key] : [sectionKey, key], value });
  }
  if (rows.some((r) => r.key === "follow_redirects"))
    return rows.filter((r) => r.key !== "location");
  return rows;
}

interface SectionRendererProps {
  title: string;
  sectionKey: string;
  data: unknown;
  isTopLevel?: boolean;
  isFlagsSection?: boolean;
}

function SectionRenderer({
  title,
  sectionKey,
  data,
  isTopLevel = false,
  isFlagsSection = false,
}: SectionRendererProps) {
  const { hasActiveFlags, getActiveFlags, handleAddEntry, requestConfirm, deleteSingle } =
    useEditorContext();
  const sectionLevel = useSectionHeadingLevel();
  const plainLabels = usesPlainLabels(sectionKey);

  const isEmpty =
    !data || (Array.isArray(data) ? data.length === 0 : Object.keys(data as object).length === 0);
  const isFlagType = isFlagsSection || sectionKey === "ssl_config";
  const hasNoFlags =
    isFlagType &&
    (!data || (!hasActiveFlags(data) && Object.keys((data as object) || {}).length === 0));

  const style = sectionStyles[sectionKey] || {
    icon: FileText,
    borderColor: "border-l-muted-foreground",
  };
  const SectionIcon = style.icon;
  const entryCount = isEmpty
    ? 0
    : Array.isArray(data)
      ? data.length
      : isFlagsSection
        ? Object.keys(data as object).length
        : sectionRows(sectionKey, data as Record<string, unknown>, isTopLevel).length;
  const flagRows: Row[] = !isFlagType
    ? []
    : isFlagsSection
      ? getActiveFlags(data).map((flag) => ({ key: flag, segments: [sectionKey, flag], value: true }))
      : sectionRows(sectionKey, (data as Record<string, unknown>) || {}, false).filter((r) => r.value);
  const switches = flagRows.filter((r) => r.value === true);
  const settings = flagRows.filter((r) => r.value !== true);
  const method =
    sectionKey === "request" ? (data as { method?: unknown } | null)?.method : undefined;

  return (
    <AccordionItem value={sectionKey} className={`border-l-2 ${style.borderColor} pl-2`}>
      <AccordionTrigger
        headingLevel={sectionLevel}
        actions={
          isTopLevel ? undefined : (
            <>
              {/* Top-level groups (Request Details, Client Context) are not keys of the request,
                  so they offer neither Add Entry nor Delete Section. */}
              <button
                type="button"
                className="h-7 px-3 inline-flex items-center justify-center rounded-md text-xs font-medium hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => handleAddEntry(sectionKey)}
                aria-label={`${isFlagType ? "Add Flag" : "Add Entry"} to ${title}`}
              >
                <Plus className="h-3 w-3 mr-1" aria-hidden="true" />
                {isFlagType ? "Add Flag" : "Add Entry"}
              </button>
              <button
                type="button"
                className={`h-7 w-7 inline-flex items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${ROW_DELETE}`}
                onClick={() => requestConfirm({ type: "deleteSection", key: sectionKey })}
                aria-label={`Delete Section ${title}`}
                title="Delete section"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
              </button>
            </>
          )
        }
      >
        <span className="flex items-center gap-2">
          <SectionIcon className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
          {title}
          {/* Decorative count: kept out of the trigger's accessible name (QU-3). */}
          <Badge
            variant="secondary"
            aria-hidden="true"
            aria-label={`${entryCount} ${entryCount === 1 ? "entry" : "entries"}`}
          >
            {entryCount}
          </Badge>
          {typeof method === "string" && method && <MethodBadge method={method} />}
        </span>
      </AccordionTrigger>
      <AccordionContent>
        {isFlagType ? (
          hasNoFlags ? (
            <p className="text-sm text-muted-foreground italic">No flags set.</p>
          ) : (
            <div className="space-y-2">
              {switches.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {switches.map(({ key: flag, segments }) => (
                    <div
                      key={segments.join(".")}
                      className="flex items-center gap-2 px-3 py-1.5 bg-accent text-accent-foreground rounded-full text-sm"
                    >
                      <span className="w-2 h-2 rounded-full bg-primary" aria-hidden="true" />
                      <span className={isFlagsSection ? "font-mono" : undefined}>
                        {isFlagsSection ? flag : fieldLabel(flag)}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        className={`h-4 w-4 ml-1 ${ROW_DELETE}`}
                        onClick={() => deleteSingle(segments)}
                        aria-label={`Delete flag ${isFlagsSection ? flag : fieldLabel(flag)}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              {/* A certificate or key file has a value: a row like any other, so it can be read and typed again
                  after a reload that left it out. */}
              {settings.map(({ key, segments, value }) => (
                <EditableField
                  key={encodePath(segments)}
                  label={fieldLabel(key)}
                  name={key}
                  value={value}
                  path={encodePath(segments)}
                />
              ))}
            </div>
          )
        ) : isEmpty ? (
          <p className="text-sm text-muted-foreground italic">No entries yet.</p>
        ) : (
          <div className="space-y-1">
            {Array.isArray(data)
              ? (data as unknown[]).map((item, idx) => (
                  <EditableField
                    key={idx}
                    label={`Item ${idx}`}
                    value={item}
                    path={encodePath([sectionKey, String(idx)])}
                  />
                ))
              : sectionRows(sectionKey, data as Record<string, unknown>, isTopLevel).map(
                  ({ key, segments, value }) => {
                    const fieldPath = encodePath(segments);
                    return (
                      <EditableField
                        key={fieldPath}
                        label={plainLabels ? fieldLabel(key) : key}
                        name={key}
                        value={value}
                        path={fieldPath}
                      />
                    );
                  }
                )}
          </div>
        )}
      </AccordionContent>
    </AccordionItem>
  );
}

export default memo(SectionRenderer);

// Re-export sectionStyles so ParsedCurlEditor can use it if needed
export { sectionStyles };
