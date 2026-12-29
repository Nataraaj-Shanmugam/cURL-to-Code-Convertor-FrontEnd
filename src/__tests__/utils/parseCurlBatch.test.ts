import { describe, it, expect, vi, afterEach } from 'vitest';

// Passes through to the real browser parser unless a test sets `override` to throw something odd.
const control = vi.hoisted(() => ({ override: null as null | (() => never) }));
vi.mock('@/lib/curl/parser', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/curl/parser')>();
  return {
    ...actual,
    parseCurl: (curl: string) => (control.override ? control.override() : actual.parseCurl(curl)),
  };
});

import { parseCurlBatch, parseCurlCommand } from '@/lib/utils/parseCurlBatch';

afterEach(() => {
  control.override = null;
});

describe('parseCurlCommand', () => {
  it('parses a command in the browser', () => {
    const out = parseCurlCommand('curl -X POST https://api.example.com/users -d \'{"a":1}\'');
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.parsed.method).toBe('POST');
      expect(out.parsed.base_url).toBe('https://api.example.com');
      expect(out.parsed.endpoint).toBe('/users');
    }
  });

  it("returns the parser's own message for a command that does not parse", () => {
    expect(parseCurlCommand('curl invalid-curl-garbage')).toEqual({ ok: false, message: 'No URL found in cURL command' });
    expect(parseCurlCommand('')).toEqual({ ok: false, message: 'The cURL command is empty' });
  });

  it('falls back to a generic message when the error carries none', () => {
    control.override = () => {
      throw new Error('');
    };
    expect(parseCurlCommand('curl x')).toEqual({ ok: false, message: 'Failed to parse cURL command' });
    control.override = () => {
      throw 'a string, not an Error';
    };
    expect(parseCurlCommand('curl x')).toEqual({ ok: false, message: 'Failed to parse cURL command' });
  });

  it('keeps unicode and very long input intact', () => {
    const value = 'é🔑'.repeat(20_000);
    const out = parseCurlCommand(`curl 'https://a.test/x' -H 'X-Note: ${value}'`);
    expect(out.ok).toBe(true);
    if (out.ok) expect(JSON.stringify(out.parsed)).toContain(value);
  });
});

describe('parseCurlBatch', () => {
  it('returns every command in input order', () => {
    const { items, failures } = parseCurlBatch(['curl https://a.com/a', 'curl https://a.com/b']);
    expect(failures).toEqual([]);
    expect(items.map((i) => i.parsed.endpoint)).toEqual(['/a', '/b']);
    expect(items.map((i) => i.originalCurl)).toEqual(['curl https://a.com/a', 'curl https://a.com/b']);
  });

  it('keeps successes and reports each failure with its index, command and message', () => {
    const { items, failures } = parseCurlBatch([
      'curl https://api.example.com/ok',
      'curl invalid-curl-garbage',
      'curl https://api.example.com/ok2',
      "curl 'https://a.com",
    ]);
    expect(items.map((i) => i.originalCurl)).toEqual(['curl https://api.example.com/ok', 'curl https://api.example.com/ok2']);
    expect(failures).toEqual([
      { index: 1, curl: 'curl invalid-curl-garbage', message: 'No URL found in cURL command' },
      { index: 3, curl: "curl 'https://a.com", message: expect.stringContaining('never closed') },
    ]);
  });

  it('handles a large batch', () => {
    const curls = Array.from({ length: 200 }, (_, i) => `curl https://a.com/${i}`);
    const { items, failures } = parseCurlBatch(curls);
    expect(failures).toEqual([]);
    expect(items).toHaveLength(200);
    expect(items[199]?.parsed.endpoint).toBe('/199');
  });

  it('returns empty results for no input', () => {
    expect(parseCurlBatch([])).toEqual({ items: [], failures: [] });
  });
});
