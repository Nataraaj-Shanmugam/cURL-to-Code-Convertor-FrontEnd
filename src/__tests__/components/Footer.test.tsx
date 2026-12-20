import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Footer from '@/components/layout/Footer';
import NavBar from '@/components/layout/NavBar';
import { renderWithProviders } from '../test-utils';

describe('Footer', () => {
  it('holds only the centred copyright line, with no links', () => {
    renderWithProviders(<Footer />);
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent(`© ${new Date().getFullYear()} Curl Craft Assured`);
    expect(footer.querySelectorAll('a')).toHaveLength(0);
    expect(screen.queryByRole('navigation', { name: 'Footer' })).toBeNull();
    expect(footer.querySelector('p')).toHaveClass('text-center');
  });
});

describe('Developer menu in the nav bar', () => {
  it('opens to the portfolio and GitHub, each in a new tab, and closes on Escape', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NavBar />);
    const button = screen.getByRole('button', { name: 'Developer' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');

    const site = screen.getAllByRole('link', { name: /Portfolio/ })[0]!;
    const github = screen.getAllByRole('link', { name: /GitHub/ })[0]!;
    expect(site).toHaveAttribute('href', 'https://nataraaj-shanmugam.github.io/');
    expect(github).toHaveAttribute('href', expect.stringMatching(/^https:\/\/github\.com\/Nataraaj-Shanmugam\//));
    for (const external of [github, site]) {
      expect(external).toHaveAttribute('target', '_blank');
      expect(external.getAttribute('rel')).toContain('noopener');
      expect(external).toHaveAccessibleName(expect.stringContaining('opens in a new tab'));
    }

    await user.keyboard('{Escape}');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
  });

  it('closes on a click outside it', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <NavBar />
        <p>outside</p>
      </>
    );
    const button = screen.getByRole('button', { name: 'Developer' });
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByText('outside'));
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('lists the developer links in the mobile menu too', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NavBar />);
    await user.click(screen.getByRole('button', { name: 'Toggle menu' }));
    expect(screen.getAllByRole('link', { name: /Portfolio/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: /GitHub/ }).length).toBeGreaterThan(0);
  });
});
