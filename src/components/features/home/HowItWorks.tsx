import type { CSSProperties, ReactNode } from "react";
import { Check, ChevronRight, Copy, Download, Eye, Settings } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { MethodBadge } from "@/components/ui/method-badge";

/**
 * How It Works: one real request carried through the four steps, so each step shows the thing the user will
 * actually see (the cURL, the parsed request, the options, the generated test, shortened) instead of an icon. Calm on
 * purpose: the hero already animates the flow, so this section is the readable, scannable explanation, with
 * nothing hidden behind a carousel or a hover. Four across from xl, 2 x 2 at md, stacked on phones.
 *
 * Each step's title and line are real text; the small window under it is a picture of that step, named for
 * screen readers by its label instead of having its code read out character by character.
 */

// 11px on phones and in the four-across row, where a pane is about 200px wide; 12px in between.
const CODE =
  "font-mono text-[11px] leading-[1.15rem] sm:text-xs sm:leading-5 xl:text-[11px] xl:leading-[1.15rem]";

function Pane({ title, label, children }: { title: string; label: string; children: ReactNode }) {
  return (
    <div
      role="img"
      aria-label={label}
      className="overflow-hidden rounded-lg border border-border bg-background"
    >
      <div className="flex items-center gap-1.5 border-b border-border bg-muted/50 px-3 py-1.5">
        <span className="h-2 w-2 rounded-full bg-border" />
        <span className="h-2 w-2 rounded-full bg-border" />
        <span className="h-2 w-2 rounded-full bg-border" />
        <span className="ml-1.5 truncate font-mono text-[11px] text-muted-foreground">{title}</span>
      </div>
      <div className="h-40 px-3 py-2.5">{children}</div>
    </div>
  );
}

function PasteArtefact() {
  return (
    <Pane
      title="Terminal"
      label="Example: a cURL command that posts a JSON body to the users endpoint"
    >
      <pre className={`${CODE} whitespace-pre text-foreground`}>
        <span className="text-primary">curl</span>
        {` -X POST \\\n  https://shop.test/users \\\n  `}
        <span className="text-muted-foreground">--json</span>
        {` '{"name":"John"}'`}
      </pre>
    </Pane>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2 border-b border-border/60 py-1 last:border-0">
      <span className="w-12 shrink-0 text-[11px] text-muted-foreground">{k}</span>
      <span className={`${CODE} min-w-0 break-words text-foreground`}>{children}</span>
    </div>
  );
}

function ReviewArtefact() {
  return (
    <Pane
      title="Request"
      label="Example: the same request split into method, address, headers and body"
    >
      <div className="mb-1.5 flex items-center gap-2">
        <MethodBadge method="POST" />
        <span className={`${CODE} text-foreground`}>/users</span>
      </div>
      <Row k="Host">shop.test</Row>
      <Row k="Headers">Content-Type, Accept</Row>
      <Row k="Body">{'{ "name": "John" }'}</Row>
    </Pane>
  );
}

function ConfigureArtefact() {
  const languages = ["REST Assured", "Playwright TS", "pytest"];
  return (
    <Pane
      title="Options"
      label="Example: REST Assured chosen, class name CreateUserTest, status check on"
    >
      <div className="flex flex-wrap gap-1.5">
        {languages.map((name, i) => (
          <span
            key={name}
            className={`rounded-full border px-2 py-0.5 text-[11px] ${
              i === 0
                ? "border-primary bg-primary font-medium text-primary-foreground"
                : "border-border text-muted-foreground"
            }`}
          >
            {name}
          </span>
        ))}
      </div>
      <div className="mt-3 text-[11px] text-muted-foreground">Class name</div>
      <div className={`${CODE} mt-1 rounded border border-border px-2 py-0.5 text-foreground`}>
        CreateUserTest
      </div>
      <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-foreground">
        <span className="flex h-3.5 w-3.5 items-center justify-center rounded-sm bg-primary text-primary-foreground">
          <Check aria-hidden="true" className="h-2.5 w-2.5" />
        </span>
        Check status is 201
      </div>
    </Pane>
  );
}

function ExportArtefact() {
  return (
    <Pane
      title="CreateUserTest.java"
      label="Example: the generated REST Assured test that posts the body and expects status 201"
    >
      <pre className={`${CODE} whitespace-pre text-foreground`}>
        <span className="text-primary">given</span>
        {"()\n  .body(requestBody)\n."}
        <span className="text-primary">when</span>
        {'()\n  .post("/users")\n.'}
        <span className="text-primary">then</span>
        {"()\n  .statusCode(201);"}
      </pre>
    </Pane>
  );
}

export interface HowItWorksStep {
  icon: LucideIcon;
  text: string;
  detail: string;
}

/** The four steps, in order, each with its picture. Exported so the page and the tests share one list. */
export const HOW_IT_WORKS_STEPS: readonly (HowItWorksStep & { picture: () => ReactNode })[] = [
  {
    icon: Copy,
    text: "Paste your cURL command",
    detail: "From Postman, Chrome DevTools, or any source",
    picture: PasteArtefact,
  },
  {
    icon: Eye,
    text: "Review & Edit",
    detail: "Modify any part of the request visually",
    picture: ReviewArtefact,
  },
  {
    icon: Settings,
    text: "Configure Generation",
    detail: "Set class names, assertions, and options",
    picture: ConfigureArtefact,
  },
  {
    icon: Download,
    text: "Export Code",
    detail: "Copy or download the tests, POJOs and build files",
    picture: ExportArtefact,
  },
];

export default function HowItWorks({ labelledBy }: { labelledBy: string }) {
  return (
    <ol
      role="list"
      aria-labelledby={labelledBy}
      className="reveal-stagger mx-auto grid max-w-6xl gap-6 md:grid-cols-2 xl:grid-cols-4"
    >
      {HOW_IT_WORKS_STEPS.map((step, index) => {
        const Icon = step.icon;
        const Picture = step.picture;
        return (
          <li
            key={step.text}
            className="relative flex flex-col rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5"
            style={{ "--i": index } as CSSProperties}
          >
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                data-testid="step-number"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-xs font-semibold text-primary"
              >
                {index + 1}
              </span>
              <Icon aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            </div>
            <h3 className="mt-3 text-sm font-semibold">{step.text}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{step.detail}</p>
            {/* Pushed to the bottom so the four pictures line up even when a line wraps differently. */}
            <div className="mt-auto pt-4">
              <Picture />
            </div>
            {index < HOW_IT_WORKS_STEPS.length - 1 && (
              <ChevronRight
                aria-hidden="true"
                className="absolute -right-5 top-[1.6rem] hidden h-4 w-4 text-primary/50 xl:block"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
