import { useId, useMemo, useRef, useState, useEffect } from "react";
import { ArrowLeft, Copy, ExternalLink, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { StarRating } from "@/components/ui/star-rating";
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_DETAILS_MAX,
  FEEDBACK_DETAILS_MIN,
  RATING_LABELS,
  type FeedbackCategory,
} from "@/constants/feedback";
import { redactCurlString, redactText } from "@/lib/utils/redaction";
import { buildFeedbackIssue, feedbackIssueLink, feedbackIssueText } from "@/lib/feedback/issue";
import { copyToClipboard } from "@/lib/utils/notify";

export interface FeedbackFormProps {
  /** Called when the user opens the prefilled GitHub issue. */
  onSubmitted: () => void;
  /** Shows a Cancel button (the dialog); the page has none. */
  onCancel?: () => void;
  defaultCategory?: FeedbackCategory;
  curlCommand?: string;
  generatedCode?: string;
  /** Exact secret values from the request, scrubbed from the attached text in addition to pattern matching. */
  knownSecrets?: readonly string[];
}

/**
 * The feedback form, shared by the /feedback page and the dialog opened from the code result.
 * There is no back end: the form builds a GitHub issue, shows exactly what it will hold with secrets
 * redacted, and only then offers the link that opens it. Nothing leaves the page until the user
 * submits the issue on GitHub.
 */
export default function FeedbackForm({
  onSubmitted,
  onCancel,
  defaultCategory,
  curlCommand,
  generatedCode,
  knownSecrets,
}: FeedbackFormProps) {
  const uid = useId();
  const [rating, setRating] = useState(0);
  const [category, setCategory] = useState<FeedbackCategory | "">(defaultCategory ?? "");
  const [details, setDetails] = useState("");
  const [error, setError] = useState("");
  const [step, setStep] = useState<"write" | "review">("write");
  // Attaching the request is opt-in, and whatever is attached has its secrets redacted.
  const [attachRequest, setAttachRequest] = useState(false);
  const canAttach = Boolean(curlCommand || generatedCode);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);

  const trimmedDetails = details.trim();
  const clearError = () => error && setError("");

  // Built only for the review step: redaction and the link are too costly to redo on every keystroke.
  const issueInput = useMemo(() => {
    if (step !== "review" || !category) return null;
    return {
      category,
      details: redactText(trimmedDetails, { knownSecrets }),
      rating: rating || undefined,
      curlCommand:
        attachRequest && curlCommand ? redactCurlString(curlCommand, { knownSecrets }) : undefined,
      generatedCode:
        attachRequest && generatedCode ? redactText(generatedCode, { knownSecrets }) : undefined,
      path: window.location.pathname,
      userAgent: navigator.userAgent,
    };
  }, [
    step,
    category,
    trimmedDetails,
    knownSecrets,
    rating,
    attachRequest,
    curlCommand,
    generatedCode,
  ]);

  const issue = useMemo(() => (issueInput ? buildFeedbackIssue(issueInput) : null), [issueInput]);
  const link = useMemo(() => (issueInput ? feedbackIssueLink(issueInput) : null), [issueInput]);

  useEffect(() => {
    if (step === "review") reviewHeadingRef.current?.focus();
  }, [step]);

  // Deferred so the link stays in the page until the browser has followed it; showing the thank-you
  // state at once would remove the link during its own click.
  const handleOpened = () => {
    window.setTimeout(onSubmitted, 0);
  };

  const handleReview = (event: React.FormEvent) => {
    event.preventDefault();
    if (!category) return setError("Please select a feedback category");
    if (!trimmedDetails) return setError("Please provide feedback details");
    if (trimmedDetails.length < FEEDBACK_DETAILS_MIN) {
      return setError(`Please provide at least ${FEEDBACK_DETAILS_MIN} characters of feedback`);
    }
    setError("");
    setStep("review");
  };

  if (issue && link) {
    return (
      <div className="space-y-4">
        <div className="space-y-1">
          <h3
            ref={reviewHeadingRef}
            tabIndex={-1}
            className="text-base font-semibold focus:outline-none"
          >
            Check what will be sent
          </h3>
          <p className="text-sm text-muted-foreground">
            This is the GitHub issue your feedback becomes, with tokens, keys, passwords and cookies
            already replaced. GitHub issues are public. Nothing is sent until you submit the issue
            on GitHub, which needs a GitHub account.
          </p>
        </div>
        <pre
          tabIndex={0}
          role="region"
          aria-label="Feedback preview"
          className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/50 p-3 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {feedbackIssueText(issue)}
        </pre>
        {link.truncated && (
          <Alert variant="warning">
            <span>
              This is too long for a GitHub link, so the end is cut in the issue. To send all of it,
              copy the text and paste it over the issue on GitHub.
            </span>
          </Alert>
        )}
        <div className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            className="gap-2"
            onClick={() => setStep("write")}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to edit
          </Button>
          <Button
            type="button"
            variant="outline"
            className="gap-2"
            onClick={() => void copyToClipboard(feedbackIssueText(issue), "Feedback")}
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            Copy text
          </Button>
          <Button asChild className="gap-2">
            <a href={link.url} target="_blank" rel="noopener noreferrer" onClick={handleOpened}>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Open GitHub issue
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          </Button>
        </div>
      </div>
    );
  }

  const categoryLabelId = `${uid}-category-label`;
  const errorId = `${uid}-error`;

  return (
    <form onSubmit={handleReview} noValidate className="space-y-5">
      {error && (
        <Alert variant="destructive" id={errorId}>
          <span>{error}</span>
        </Alert>
      )}

      {/* Rating (optional) */}
      <div className="flex flex-col items-center gap-2">
        <StarRating
          value={rating}
          onChange={(next) => {
            setRating(next);
            clearError();
          }}
          labels={RATING_LABELS}
          aria-label="Rating (optional)"
        />
        <span aria-live="polite" className="text-xs text-muted-foreground min-h-[1em]">
          {rating > 0 ? RATING_LABELS[rating] : ""}
        </span>
      </div>

      {/* Category */}
      <div className="space-y-2">
        <p id={categoryLabelId} className="text-sm font-medium text-foreground">
          Category{" "}
          <span className="text-destructive" aria-hidden="true">
            *
          </span>
          <span className="sr-only">(required)</span>
        </p>
        <RadioGroup
          value={category}
          onValueChange={(next) => {
            setCategory(next as FeedbackCategory);
            clearError();
          }}
          aria-labelledby={categoryLabelId}
          aria-required="true"
          className="grid-cols-1 sm:grid-cols-2"
        >
          {FEEDBACK_CATEGORIES.map(({ value, label }) => (
            <label
              key={value}
              className="flex min-h-[28px] cursor-pointer items-center gap-2 text-sm"
            >
              <RadioGroupItem value={value} aria-label={label} />
              {label}
            </label>
          ))}
        </RadioGroup>
      </div>

      {/* Details */}
      <div className="space-y-2">
        <label htmlFor={`${uid}-details`} className="text-sm font-medium">
          Details{" "}
          <span className="text-destructive" aria-hidden="true">
            *
          </span>
          <span className="sr-only">(required)</span>
        </label>
        <Textarea
          id={`${uid}-details`}
          value={details}
          onChange={(e) => {
            setDetails(e.target.value);
            clearError();
          }}
          placeholder="Tell us what happened or what you would like. For a bug, include the steps to reproduce it."
          maxLength={FEEDBACK_DETAILS_MAX}
          className="min-h-[120px] resize-y"
          rows={5}
          required
          aria-describedby={`${uid}-details-hint`}
          aria-invalid={error && trimmedDetails.length < FEEDBACK_DETAILS_MIN ? true : undefined}
        />
        <div
          id={`${uid}-details-hint`}
          className="flex justify-between text-xs text-muted-foreground"
        >
          <span>Minimum {FEEDBACK_DETAILS_MIN} characters</span>
          <span>
            {details.length} / {FEEDBACK_DETAILS_MAX}
          </span>
        </div>
      </div>

      {/* Opt-in attachment */}
      {canAttach && (
        <div className="space-y-2 rounded-md border border-border bg-muted/50 p-3">
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              id={`${uid}-attach`}
              checked={attachRequest}
              onCheckedChange={(checked) => setAttachRequest(checked === true)}
              className="mt-0.5"
            />
            <span>
              {curlCommand && generatedCode
                ? "Include my cURL command and generated code"
                : generatedCode
                  ? "Include my generated code"
                  : "Include my cURL command"}
              <span className="block text-xs text-muted-foreground">
                Off by default. Secrets (tokens, API keys, passwords, cookies) are replaced before
                you see the preview.
              </span>
            </span>
          </label>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Your feedback becomes a public GitHub issue. You will see exactly what it holds before
        anything leaves this page.
      </p>

      {/* Actions */}
      <div className="flex flex-col gap-2 pt-2 border-t sm:flex-row sm:justify-end">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" className="gap-2">
          <Eye className="w-4 h-4" aria-hidden="true" />
          Review feedback
        </Button>
      </div>
    </form>
  );
}
