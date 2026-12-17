import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FeedbackDialog from '@/components/features/feedback/FeedbackDialog';
import { render } from '../test-utils';

const DETAILS = 'The export button does nothing when I click it.';

function renderDialog(props: Partial<React.ComponentProps<typeof FeedbackDialog>> = {}) {
  return render(<FeedbackDialog open={true} onOpenChange={vi.fn()} {...props} />);
}

/** Fills the two required fields the way a user would. */
async function fillRequired(user: ReturnType<typeof userEvent.setup>, details = DETAILS) {
  await user.click(screen.getByRole('radio', { name: 'Functionality bug' }));
  await user.type(screen.getByLabelText(/Details/), details);
}

const review = () => screen.getByRole('button', { name: /Review feedback/i });
const issueLink = () => screen.getByRole('link', { name: /Open GitHub issue/i });

/** The title and body the GitHub link would prefill. */
function sentIssue() {
  const url = new URL(issueLink().getAttribute('href')!);
  return { url, title: url.searchParams.get('title') ?? '', body: url.searchParams.get('body') ?? '' };
}

describe('FeedbackDialog', () => {
  describe('rendering', () => {
    it('renders the dialog title', () => {
      renderDialog();
      expect(screen.getByText('How was your experience?')).toBeInTheDocument();
    });

    it('renders 5 star rating buttons in a radio group', () => {
      renderDialog();
      const group = screen.getByRole('radiogroup', { name: /Rating/ });
      expect(within(group).getAllByRole('radio')).toHaveLength(5);
    });

    it('star buttons have descriptive aria-labels', () => {
      renderDialog();
      expect(screen.getByRole('radio', { name: /Poor.*1 out of 5/i })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Excellent.*5 out of 5/i })).toBeInTheDocument();
    });

    it('has aria-live region for rating label', () => {
      renderDialog();
      expect(document.querySelector('[aria-live="polite"]')).toBeInTheDocument();
    });

    it('offers the category and details fields, and no email (issues are public)', () => {
      renderDialog();
      const categories = within(screen.getByRole('radiogroup', { name: /Category/ }));
      for (const label of ['UI/UX issue', 'Functionality bug', 'Performance issue', 'Feature request', 'Documentation', 'Other']) {
        expect(categories.getByRole('radio', { name: label })).toBeInTheDocument();
      }
      expect(screen.getByLabelText(/Details/)).toBeRequired();
      expect(screen.queryByLabelText(/Email/i)).not.toBeInTheDocument();
      expect(screen.getByText(/becomes a public GitHub issue/i)).toBeInTheDocument();
    });

    it('does not lock Review behind the rating: only category and details are required', () => {
      renderDialog();
      expect(review()).toBeEnabled();
    });
  });

  describe('validation', () => {
    it('asks for a category first, and shows no preview', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.click(review());
      expect(await screen.findByRole('alert')).toHaveTextContent('Please select a feedback category');
      expect(screen.queryByRole('link', { name: /Open GitHub issue/i })).not.toBeInTheDocument();
    });

    it('asks for details, then for at least 10 characters', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('radio', { name: 'Feature request' }));
      await user.click(review());
      expect(await screen.findByRole('alert')).toHaveTextContent('Please provide feedback details');
      await user.type(screen.getByLabelText(/Details/), 'too short');
      await user.click(review());
      expect(await screen.findByRole('alert')).toHaveTextContent('Please provide at least 10 characters of feedback');
      await user.type(screen.getByLabelText(/Details/), ' but now long enough');
      await user.click(review());
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('review step', () => {
    it('shows the issue before anything is sent, and the link opens it in a new tab on GitHub', async () => {
      const user = userEvent.setup();
      renderDialog();
      await fillRequired(user);
      await user.click(review());

      expect(screen.getByRole('heading', { name: 'Check what will be sent' })).toHaveFocus();
      const preview = screen.getByRole('region', { name: 'Feedback preview' });
      expect(preview.textContent).toContain('[Functionality bug] The export button does nothing');
      expect(preview.textContent).toContain(DETAILS);

      const { url, title, body } = sentIssue();
      expect(url.origin + url.pathname).toBe('https://github.com/Nataraaj-Shanmugam/cURL-to-Code-Convertor-FrontEnd/issues/new');
      expect(title).toBe(`[Functionality bug] ${DETAILS}`);
      expect(body).toContain('**Category:** Functionality bug');
      expect(body).not.toContain('**Rating:**');
      expect(preview.textContent).toContain(body.split('\n')[0]!);
      expect(issueLink()).toHaveAttribute('target', '_blank');
      expect(issueLink()).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('includes the rating when given', async () => {
      const user = userEvent.setup();
      renderDialog();
      await fillRequired(user);
      await user.click(screen.getByRole('radio', { name: /Great.*4 out of 5/i }));
      await user.click(review());
      expect(sentIssue().body).toContain('**Rating:** 4 of 5 (Great)');
    });

    it('redacts secrets typed into the details', async () => {
      const token = ['ghp', 'A'.repeat(36)].join('_');
      const user = userEvent.setup();
      renderDialog();
      await fillRequired(user, `It fails with my token ${token} in the header.`);
      await user.click(review());
      expect(sentIssue().body).not.toContain(token);
      expect(screen.getByRole('region', { name: 'Feedback preview' }).textContent).not.toContain(token);
    });

    it('goes back to the form with everything kept', async () => {
      const user = userEvent.setup();
      renderDialog();
      await fillRequired(user);
      await user.click(review());
      await user.click(screen.getByRole('button', { name: /Back to edit/i }));
      expect(screen.getByLabelText(/Details/)).toHaveValue(DETAILS);
      expect(screen.getByRole('radio', { name: 'Functionality bug' })).toBeChecked();
    });

    it('copies the full text', async () => {
      const user = userEvent.setup();
      const writeText = vi.spyOn(navigator.clipboard, 'writeText');
      renderDialog();
      await fillRequired(user);
      await user.click(review());
      await user.click(screen.getByRole('button', { name: /Copy text/i }));
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`[Functionality bug] ${DETAILS}\n\n**Category:**`));
    });

    it('warns when the link had to be cut, while the preview keeps everything', async () => {
      const user = userEvent.setup();
      const code = 'x'.repeat(12000);
      renderDialog({ generatedCode: code });
      await user.click(screen.getByRole('checkbox', { name: /Include my generated code/i }));
      await fillRequired(user);
      await user.click(review());
      expect(screen.getByText(/too long for a GitHub link/i)).toBeInTheDocument();
      expect(issueLink().getAttribute('href')!.length).toBeLessThanOrEqual(7500);
      expect(screen.getByRole('region', { name: 'Feedback preview' }).textContent).toContain(code);
    });
  });

  describe('attaching the request (opt-in)', () => {
    const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.SECRET-PAYLOAD.sig';
    const curl = `curl https://api.test/x?api_key=KEY-123456 -H 'Authorization: Bearer ${TOKEN}' -u admin:hunter22`;
    const code = `given().header("Authorization", "Bearer ${TOKEN}").queryParam("api_key", "KEY-123456").get("/x")`;

    it('offers an unchecked checkbox when a cURL or code is available', () => {
      renderDialog({ curlCommand: curl, generatedCode: code });
      const box = screen.getByRole('checkbox', { name: /Include my cURL command and generated code/i });
      expect(box).not.toBeChecked();
      expect(screen.getByText(/replaced before you see the preview/i)).toBeInTheDocument();
    });

    it('labels the checkbox for what there is to attach', () => {
      const { unmount } = renderDialog({ curlCommand: curl });
      expect(screen.getByRole('checkbox', { name: /^Include my cURL command/i })).toBeInTheDocument();
      unmount();
      renderDialog({ generatedCode: code });
      expect(screen.getByRole('checkbox', { name: /Include my generated code/i })).toBeInTheDocument();
    });

    it('does not show the checkbox when there is nothing to attach', () => {
      renderDialog();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });

    it('leaves the request out by default', async () => {
      const user = userEvent.setup();
      renderDialog({ curlCommand: curl, generatedCode: code });
      await fillRequired(user);
      await user.click(review());
      const { body } = sentIssue();
      expect(body).not.toContain('### cURL command');
      expect(body).not.toContain('### Generated code');
      expect(body).not.toContain(TOKEN);
    });

    it('attaches the redacted cURL and code once opted in, in the preview and the link alike', async () => {
      const user = userEvent.setup();
      renderDialog({ curlCommand: curl, generatedCode: code, knownSecrets: [TOKEN] });
      await user.click(screen.getByRole('checkbox', { name: /Include my cURL command/i }));
      await fillRequired(user);
      await user.click(review());

      const { body } = sentIssue();
      const preview = screen.getByRole('region', { name: 'Feedback preview' }).textContent ?? '';
      for (const text of [body, preview]) {
        for (const secret of [TOKEN, 'KEY-123456', 'hunter22', 'admin:']) expect(text).not.toContain(secret);
        expect(text).toContain('Authorization: Bearer [REDACTED]');
        expect(text).toContain('.queryParam("api_key", "[REDACTED]")');
        expect(text).toContain('.get("/x")');
      }
    });

    it('resets the opt-in when the dialog is closed', async () => {
      const user = userEvent.setup();
      const props = { curlCommand: curl, onOpenChange: vi.fn() };
      const { rerender } = render(<FeedbackDialog open={true} {...props} />);
      await user.click(screen.getByRole('checkbox', { name: /Include my cURL command/i }));
      await user.click(screen.getByRole('button', { name: /Cancel/i }));
      rerender(<FeedbackDialog open={false} {...props} />);
      rerender(<FeedbackDialog open={true} {...props} />);
      expect(screen.getByRole('checkbox', { name: /Include my cURL command/i })).not.toBeChecked();
    });
  });

  describe('star rating interaction', () => {
    it('shows rating label after clicking a star', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('radio', { name: /Excellent.*5 out of 5/i }));
      expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe('Excellent');
    });
  });

  describe('opening the issue', () => {
    it('thanks the user and says the issue still has to be submitted on GitHub', async () => {
      const user = userEvent.setup();
      const onOpenChange = vi.fn();
      renderDialog({ onOpenChange });
      await fillRequired(user);
      await user.click(review());
      issueLink().addEventListener('click', (e) => e.preventDefault());
      await user.click(issueLink());
      expect(await screen.findByText('Thank you!')).toBeInTheDocument();
      expect(screen.getByText(/Submit the issue there/i)).toBeInTheDocument();
      // The footer button, not the dialog's corner X (both are named Close).
      await user.click(screen.getAllByRole('button', { name: 'Close' }).find((b) => b.textContent === 'Close')!);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  describe('dialog close', () => {
    it('calls onOpenChange(false) when Cancel is clicked', async () => {
      const onOpenChange = vi.fn();
      const user = userEvent.setup();
      render(<FeedbackDialog open={true} onOpenChange={onOpenChange} />);
      await user.click(screen.getByRole('button', { name: /Cancel/i }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('resets form state on close', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('radio', { name: /Excellent.*5 out of 5/i }));
      await user.type(screen.getByLabelText(/Details/), 'something I typed');
      await user.click(screen.getByRole('button', { name: /Cancel/i }));
      expect(screen.getByRole('radio', { name: /Excellent.*5 out of 5/i })).not.toBeChecked();
      expect(screen.getByLabelText(/Details/)).toHaveValue('');
    });
  });
});
