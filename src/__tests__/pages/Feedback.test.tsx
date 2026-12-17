import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Feedback from '@/pages/Feedback';
import { renderWithProviders } from '../test-utils';

const DETAILS = 'Please add a way to import HAR files too.';

const issueBody = () =>
  new URL(screen.getByRole('link', { name: /Open GitHub issue/i }).getAttribute('href')!).searchParams.get('body') ?? '';

describe('Feedback page (/feedback)', () => {
  it('is reachable on its own, with one h1 and the form fields', () => {
    renderWithProviders(<Feedback />, { routerProps: { initialEntries: ['/feedback'] } });
    expect(screen.getByRole('heading', { level: 1, name: 'Feedback' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: /Category/ })).toBeInTheDocument();
    expect(screen.getByLabelText(/Details/)).toBeInTheDocument();
    // Nothing to attach when it is not opened from a parse error.
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('builds the issue from the form, then thanks the user once GitHub is opened', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Feedback />, { routerProps: { initialEntries: ['/feedback'] } });
    await user.click(screen.getByRole('radio', { name: 'Feature request' }));
    await user.type(screen.getByLabelText(/Details/), DETAILS);
    await user.click(screen.getByRole('button', { name: /Review feedback/i }));

    expect(issueBody()).toContain('**Category:** Feature request');
    expect(issueBody()).toContain(DETAILS);
    expect(issueBody()).toContain(`page ${window.location.pathname}`);

    const link = screen.getByRole('link', { name: /Open GitHub issue/i });
    link.addEventListener('click', (e) => e.preventDefault());
    await user.click(link);
    expect(await screen.findByText('Thank you! GitHub opened in a new tab.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Send more feedback/i }));
    expect(screen.getByLabelText(/Details/)).toHaveValue('');
  });

  it('opened from "Report this cURL": a bug is preselected and the command can be attached, redacted', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Feedback />, {
      routerProps: {
        initialEntries: [
          { pathname: '/feedback', state: { category: 'bug', curlCommand: "curl https://x.test -H 'Authorization: Bearer tok-12345678'" } },
        ],
      },
    });
    expect(screen.getByRole('radio', { name: 'Functionality bug' })).toBeChecked();
    const attach = screen.getByRole('checkbox', { name: /Include my cURL command/i });
    expect(attach).not.toBeChecked();

    await user.click(attach);
    await user.type(screen.getByLabelText(/Details/), 'Parsing this command fails for me.');
    await user.click(screen.getByRole('button', { name: /Review feedback/i }));
    expect(issueBody()).toContain('### cURL command');
    expect(issueBody()).toContain('curl https://x.test');
    expect(issueBody()).not.toContain('tok-12345678');
  });

  it('ignores an unknown category in the route state', () => {
    renderWithProviders(<Feedback />, {
      routerProps: { initialEntries: [{ pathname: '/feedback', state: { category: 'nonsense' } }] },
    });
    expect(screen.queryAllByRole('radio', { checked: true })).toHaveLength(0);
  });
});
