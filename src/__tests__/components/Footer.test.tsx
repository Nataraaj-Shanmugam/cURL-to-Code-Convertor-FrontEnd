import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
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

describe('Developer and GitHub in the nav bar', () => {
  it('are two separate links, each opening in a new tab', () => {
    renderWithProviders(<NavBar />);
    const banner = screen.getByRole('banner');
    expect(screen.queryByRole('button', { name: 'Developer' })).toBeNull();
    const site = within(banner).getByRole('link', { name: /^Developer/ });
    const github = within(banner).getByRole('link', { name: /^GitHub/ });
    expect(site).toHaveAttribute('href', 'https://nataraaj-shanmugam.github.io/');
    expect(site).toHaveAccessibleName('Developer portfolio (opens in a new tab)');
    expect(github).toHaveAccessibleName('GitHub (opens in a new tab)');
    expect(github).toHaveAttribute('href', expect.stringMatching(/^https:\/\/github\.com\/Nataraaj-Shanmugam\//));
    for (const external of [github, site]) {
      expect(external).toHaveAttribute('target', '_blank');
      expect(external.getAttribute('rel')).toContain('noopener');
      expect(external).toHaveAccessibleName(expect.stringContaining('opens in a new tab'));
    }
  });

  it('are listed in the mobile menu too', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NavBar />);
    expect(screen.getAllByRole('link', { name: /^Developer/ })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Toggle menu' }));
    expect(screen.getAllByRole('link', { name: /^Developer/ })).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: /^GitHub/ })).toHaveLength(2);
  });
});
