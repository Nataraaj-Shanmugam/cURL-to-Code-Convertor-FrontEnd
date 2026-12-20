import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ExternalLink, Github, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { GITHUB_URL, PORTFOLIO_URL } from "@/constants/links";

export const DEVELOPER_LINKS = [
  { href: PORTFOLIO_URL, label: "Portfolio", icon: UserRound },
  { href: GITHUB_URL, label: "GitHub", icon: Github },
] as const;

/**
 * "Developer" in the nav bar: a small disclosure with the developer's portfolio and the source on
 * GitHub, both opening in a new tab. Closes on Escape (focus back on the button), on a click
 * outside, or when a link is chosen. A plain disclosure, not an ARIA menu, so Tab moves through
 * the links as usual.
 */
export default function DeveloperMenu({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className={cn("relative", className)}
      onBlur={(e) => {
        // Tabbing out of the open list closes it.
        if (open && !rootRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 py-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
      >
        Developer
        <ChevronDown
          className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </button>
      {open && (
        <ul
          id={listId}
          className="absolute right-0 top-full z-40 mt-3 w-48 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg animate-fade-up"
        >
          {DEVELOPER_LINKS.map(({ href, label, icon: Icon }) => (
            <li key={label}>
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:bg-accent"
              >
                <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                <span className="flex-1">{label}</span>
                <ExternalLink className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
