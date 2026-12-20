import { Fragment, memo, useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MASK } from "@/lib/utils/redaction";

/** What a screen reader announces in place of a mask (instead of "bullet bullet bullet ..."). */
export const MASK_SR_LABEL = "hidden value";

/**
 * Renders text that may contain MASK: each mask is drawn as bullets hidden from assistive tech, with
 * a visually hidden "hidden value" read in its place.
 */
export function MaskedString({ text }: { text: string }) {
  if (!text.includes(MASK)) return <>{text}</>;
  const parts = text.split(MASK);
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 && (
            <>
              <span aria-hidden="true">{MASK}</span>
              <span className="sr-only">{MASK_SR_LABEL}</span>
            </>
          )}
        </Fragment>
      ))}
    </>
  );
}

interface RevealToggleProps {
  /** What is being revealed, e.g. "Authorization" -> "Reveal value of Authorization". */
  label: string;
  revealed: boolean;
  onToggle: () => void;
  /** Why the value is hidden ("the name looks like a secret"), added to the tooltip. */
  reason?: string;
  className?: string;
  /** Id of the element whose text this toggle reveals. */
  controls?: string;
}

/** Eye button for a masked secret. The label stays fixed; `aria-pressed` carries the state. */
export function RevealToggle({
  label,
  revealed,
  onToggle,
  reason,
  className,
  controls,
}: RevealToggleProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn("h-7 w-7 shrink-0 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10", className)}
      aria-label={`Reveal value of ${label}`}
      aria-pressed={revealed}
      aria-controls={controls}
      title={
        revealed
          ? `Hide value of ${label}`
          : `Reveal value of ${label}${reason ? ` (hidden because ${reason})` : ""}`
      }
      onClick={onToggle}
    >
      {revealed ? (
        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
      )}
    </Button>
  );
}

interface MaskedTextProps {
  label: string;
  /** The real text. Only rendered while revealed. */
  text: string;
  /** What to show while hidden. When equal to `text` there is nothing to hide and no toggle is drawn. */
  maskedText: string;
  as?: "pre" | "span";
  className?: string;
  /** For a block that can scroll: makes it a named, keyboard-focusable region so it can be scrolled without a mouse. */
  scrollable?: boolean;
}

/** A block of text with secrets masked and one reveal toggle for the whole block. */
function MaskedTextImpl({
  label,
  text,
  maskedText,
  as = "pre",
  className,
  scrollable = false,
}: MaskedTextProps) {
  const [revealed, setRevealed] = useState(false);
  const id = useId();
  const hasSecret = maskedText !== text;
  const Tag = as;
  return (
    <div className="flex items-start gap-2">
      <Tag
        id={id}
        className={cn(
          "flex-1 min-w-0",
          scrollable && "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className
        )}
        {...(scrollable ? { tabIndex: 0, role: "region", "aria-label": label } : {})}
      >
        {hasSecret && !revealed ? <MaskedString text={maskedText} /> : text}
      </Tag>
      {hasSecret && (
        <RevealToggle
          label={label}
          revealed={revealed}
          onToggle={() => setRevealed((r) => !r)}
          controls={id}
        />
      )}
    </div>
  );
}

export const MaskedText = memo(MaskedTextImpl);
