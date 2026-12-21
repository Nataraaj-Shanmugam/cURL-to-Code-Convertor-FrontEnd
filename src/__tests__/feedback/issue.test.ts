import { describe, it, expect } from 'vitest';
import pkg from '../../../package.json';
import {
  FEEDBACK_ISSUE_URL,
  FEEDBACK_URL_MAX,
  buildFeedbackIssue,
  feedbackIssueLink,
  feedbackIssueText,
  type FeedbackIssueInput,
} from '@/lib/feedback/issue';
import type { FeedbackCategory } from '@/constants/feedback';

const base: FeedbackIssueInput = { category: 'bug', details: 'The parser drops my second header.' };
const params = (url: string) => new URL(url).searchParams;

describe('buildFeedbackIssue', () => {
  it('titles the issue with the category and the first line of the details', () => {
    const { title } = buildFeedbackIssue({ ...base, details: '  First   line here\nsecond line' });
    expect(title).toBe('[Functionality bug] First line here');
  });

  it('shortens a long first line', () => {
    const { title } = buildFeedbackIssue({ ...base, details: 'word '.repeat(40) });
    expect(title.length).toBeLessThanOrEqual('[Functionality bug] '.length + 70);
    expect(title.endsWith('…')).toBe(true);
  });

  it('falls back to a plain label for an unknown category', () => {
    expect(buildFeedbackIssue({ ...base, category: 'nope' as FeedbackCategory }).title).toMatch(/^\[Feedback\] /);
  });

  it('writes category, rating, details, attachments and where it came from', () => {
    const { body } = buildFeedbackIssue({
      ...base,
      rating: 5,
      curlCommand: 'curl https://x.test',
      generatedCode: 'given().get("/x");',
      path: '/playground',
      userAgent: 'TestAgent/1.0',
    });
    expect(body).toContain('**Category:** Functionality bug\n**Rating:** 5 of 5 (Excellent)');
    expect(body).toContain('### Details\n\nThe parser drops my second header.');
    expect(body).toContain('### cURL command\n\n```bash\ncurl https://x.test\n```');
    expect(body).toContain('### Generated code\n\n```\ngiven().get("/x");\n```');
    expect(body).toContain(`_Sent from Curl Craft Assured ${pkg.version} · page /playground · TestAgent/1.0_`);
  });

  it('leaves out an out-of-range rating and the empty parts', () => {
    const { body } = buildFeedbackIssue({ ...base, rating: 9, curlCommand: '  ', generatedCode: '' });
    expect(body).not.toContain('Rating');
    expect(body).not.toContain('### cURL command');
    expect(body).not.toContain('### Generated code');
    expect(body).toContain(`_Sent from Curl Craft Assured ${pkg.version}_`);
  });

  it('uses a fence longer than any backticks inside the attachment', () => {
    const { body } = buildFeedbackIssue({ ...base, generatedCode: 'a ```` b' });
    expect(body).toContain('`````\na ```` b\n`````');
  });

  it('gives title, blank line, body as plain text', () => {
    const issue = buildFeedbackIssue(base);
    expect(feedbackIssueText(issue)).toBe(`${issue.title}\n\n${issue.body}`);
  });
});

describe('feedbackIssueLink', () => {
  it('prefills title and body on the new-issue page', () => {
    const { url, truncated } = feedbackIssueLink(base);
    expect(url.startsWith(`${FEEDBACK_ISSUE_URL}?`)).toBe(true);
    expect(params(url).get('title')).toBe(buildFeedbackIssue(base).title);
    expect(params(url).get('body')).toBe(buildFeedbackIssue(base).body);
    expect(truncated).toBe(false);
  });

  it('cuts the generated code first, keeping the cURL command and details whole', () => {
    const input = { ...base, curlCommand: 'curl https://x.test', generatedCode: 'y'.repeat(20000) };
    const { url, truncated } = feedbackIssueLink(input);
    expect(truncated).toBe(true);
    expect(url.length).toBeLessThanOrEqual(FEEDBACK_URL_MAX);
    const body = params(url).get('body')!;
    expect(body).toContain('curl https://x.test');
    expect(body).toContain(base.details);
    expect(body).toContain('… (cut to fit the GitHub link');
    // As much code as fits is kept.
    expect(body.match(/y{10,}/)![0].length).toBeGreaterThan(1000);
  });

  it('cuts the cURL command next, and the details last', () => {
    const curlCut = feedbackIssueLink({ ...base, curlCommand: 'c'.repeat(20000) }, 3000);
    expect(curlCut.url.length).toBeLessThanOrEqual(3000);
    expect(params(curlCut.url).get('body')).toContain(base.details);

    const detailsCut = feedbackIssueLink({ ...base, details: 'd'.repeat(20000), generatedCode: 'g'.repeat(500) }, 3000);
    expect(detailsCut.truncated).toBe(true);
    expect(detailsCut.url.length).toBeLessThanOrEqual(3000);
    const body = params(detailsCut.url).get('body')!;
    expect(body).toMatch(/### Generated code\n\n```\n… \(cut to fit/);
    expect(body).toMatch(/d+\n… \(cut to fit/);
  });

  it('still returns a link, marked cut, when nothing can make it short enough', () => {
    const { url, truncated } = feedbackIssueLink({ ...base, generatedCode: 'z'.repeat(50) }, 100, 'https://example.test/new');
    expect(truncated).toBe(true);
    expect(url.startsWith('https://example.test/new?')).toBe(true);
  });
});
