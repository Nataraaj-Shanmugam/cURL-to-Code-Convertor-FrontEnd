/**
 * Feedback goes to a prefilled GitHub issue instead of a back end. Everything here builds the issue's
 * title and body from text that has already been redacted, and the link that opens it.
 */
import { version as APP_VERSION } from "../../../package.json";
import { FEEDBACK_CATEGORIES, RATING_LABELS, type FeedbackCategory } from "@/constants/feedback";

/** Where feedback issues are opened. The repository is public, so issues are public too. */
export const FEEDBACK_ISSUE_URL =
  "https://github.com/Nataraaj-Shanmugam/cURL-to-Code-Convertor-FrontEnd/issues/new";

/**
 * GitHub and browsers handle links of about 8,000 characters; past that GitHub can answer with an error
 * page. The link is cut to stay under this, and the full text stays available to copy.
 */
export const FEEDBACK_URL_MAX = 7500;

const TITLE_MAX = 70;
const CUT_NOTE = "\n… (cut to fit the GitHub link; the full text was copied from the app)";

export interface FeedbackIssueInput {
  category: FeedbackCategory;
  /** Already redacted. */
  details: string;
  rating?: number;
  /** Already redacted. */
  curlCommand?: string;
  /** Already redacted. */
  generatedCode?: string;
  /** Page path only, without the query or hash, which can hold user data. */
  path?: string;
  userAgent?: string;
}

export interface FeedbackIssue {
  title: string;
  body: string;
}

export interface FeedbackIssueLink {
  url: string;
  /** True when part of the body had to be cut to keep the link short enough. */
  truncated: boolean;
}

const categoryLabel = (category: FeedbackCategory) =>
  FEEDBACK_CATEGORIES.find((c) => c.value === category)?.label ?? "Feedback";

/** A Markdown code fence longer than any run of backticks inside the text, so the text cannot close it. */
function fence(text: string, lang: string): string {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length));
  const ticks = "`".repeat(Math.max(3, longest + 1));
  return `${ticks}${lang}\n${text}\n${ticks}`;
}

function titleFrom(category: FeedbackCategory, details: string): string {
  const firstLine = details.trim().split("\n")[0]!.trim().replace(/\s+/g, " ");
  const summary =
    firstLine.length > TITLE_MAX ? `${firstLine.slice(0, TITLE_MAX - 1).trimEnd()}…` : firstLine;
  return `[${categoryLabel(category)}] ${summary}`;
}

interface Parts {
  details: string;
  curlCommand: string;
  generatedCode: string;
}

function render(input: FeedbackIssueInput, parts: Parts): string {
  const sections: string[] = [`**Category:** ${categoryLabel(input.category)}`];
  if (input.rating && input.rating >= 1 && input.rating <= 5) {
    sections[0] += `\n**Rating:** ${input.rating} of 5 (${RATING_LABELS[input.rating]})`;
  }
  sections.push(`### Details\n\n${parts.details}`);
  if (parts.curlCommand) sections.push(`### cURL command\n\n${fence(parts.curlCommand, "bash")}`);
  if (parts.generatedCode) sections.push(`### Generated code\n\n${fence(parts.generatedCode, "")}`);
  const about = [`Curl Craft Assured ${APP_VERSION}`];
  if (input.path) about.push(`page ${input.path}`);
  if (input.userAgent) about.push(input.userAgent);
  sections.push(`---\n_Sent from ${about.join(" · ")}_`);
  return sections.join("\n\n");
}

const partsOf = (input: FeedbackIssueInput): Parts => ({
  details: input.details.trim(),
  curlCommand: input.curlCommand?.trim() ?? "",
  generatedCode: input.generatedCode?.trim() ?? "",
});

/** The full issue, for the preview and for copying. */
export function buildFeedbackIssue(input: FeedbackIssueInput): FeedbackIssue {
  return { title: titleFrom(input.category, input.details), body: render(input, partsOf(input)) };
}

function linkFor(title: string, body: string, base: string): string {
  return `${base}?${new URLSearchParams({ title, body }).toString()}`;
}

/**
 * The link that opens the prefilled issue. When it would be too long, the generated code is cut first,
 * then the cURL command, then the details, each with a note saying so.
 */
export function feedbackIssueLink(
  input: FeedbackIssueInput,
  max: number = FEEDBACK_URL_MAX,
  base: string = FEEDBACK_ISSUE_URL
): FeedbackIssueLink {
  const title = titleFrom(input.category, input.details);
  const parts = partsOf(input);
  let url = linkFor(title, render(input, parts), base);
  if (url.length <= max) return { url, truncated: false };

  for (const key of ["generatedCode", "curlCommand", "details"] as const) {
    const full = parts[key];
    if (!full) continue;
    // Keep the longest start of this part that fits (binary search on its length).
    let lo = 0;
    let hi = full.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const candidate = { ...parts, [key]: full.slice(0, mid) + CUT_NOTE };
      if (linkFor(title, render(input, candidate), base).length <= max) lo = mid;
      else hi = mid - 1;
    }
    parts[key] = lo === 0 ? CUT_NOTE.trim() : full.slice(0, lo) + CUT_NOTE;
    url = linkFor(title, render(input, parts), base);
    if (url.length <= max) return { url, truncated: true };
  }
  return { url, truncated: true };
}

/** The issue as plain text, for pasting into GitHub or anywhere else by hand. */
export const feedbackIssueText = ({ title, body }: FeedbackIssue): string => `${title}\n\n${body}`;
