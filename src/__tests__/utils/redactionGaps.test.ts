import { describe, expect, it } from 'vitest';
import {
  REDACTED_PLACEHOLDER as R,
  isSecretCookie,
  isSecretName,
  listSecretFields,
  redactCurlString,
  redactHeaderValue,
  redactParsedCurl,
  redactUrlString,
} from '@/lib/utils/redaction';
import type { ParsedCurl } from '@/types/curl';

const parsed = (extra: Partial<ParsedCurl>): ParsedCurl => ({ method: 'GET', base_url: 'https://x.test', endpoint: '/', ...extra });

describe('redaction gaps (B2)', () => {
  const tail = (n: number) => 'x1Y2z3'.repeat(8).slice(0, n);
  it('masks an unquoted -d password=... and --data form pairs', () => {
    expect(redactCurlString('curl https://x.test -d password=hunter2')).toBe(`curl https://x.test -d password=${R}`);
    expect(redactCurlString('curl https://x.test --data user=bob&token=abc123')).toBe(`curl https://x.test --data user=bob&token=${R}`);
    expect(redactCurlString('curl https://x.test --data=password=hunter2')).toBe(`curl https://x.test --data=password=${R}`);
    // Nothing secret: the command is returned untouched.
    expect(redactCurlString('curl https://x.test -d name=bob')).toBe('curl https://x.test -d name=bob');
    expect(redactCurlString('curl https://x.test -d @body.json')).toBe('curl https://x.test -d @body.json');
  });

  // Built at run time so that no key-shaped literal sits in the source (push protection scans for them).
  it.each([
    ['Stripe live key', ['sk', 'live', tail(24)].join('_')],
    ['Stripe test key', ['sk', 'test', tail(24)].join('_')],
    ['GitHub token', ['ghp', tail(36)].join('_')],
    ['GitHub fine-grained token', ['github', 'pat', tail(30)].join('_')],
    ['AWS access key id', 'AKIA' + 'Q'.repeat(16)],
    ['Slack bot token', ['xoxb', tail(12), tail(12)].join('-')],
    ['GitLab token', ['glpat', tail(20)].join('-')],
    ['Google API key', 'AIza' + tail(35)],
    ['sk- key', ['sk', 'proj', tail(32)].join('-')],
  ])('masks a %s under a neutral header name', (_name, token) => {
    expect(redactHeaderValue('X-Custom', token)).toBe(R);
    expect(redactCurlString(`curl https://x.test -H 'X-Custom: ${token}'`)).toBe(`curl https://x.test -H 'X-Custom: ${R}'`);
    expect(redactParsedCurl(parsed({ data: { note: token } })).data).toEqual({ note: R });
  });

  it('masks the secret path of Slack and Discord webhook URLs', () => {
    const slack = ['https://hooks.slack.com', 'services', 'T0', 'B0', tail(8)].join('/');
    expect(redactUrlString(slack)).toBe(`https://hooks.slack.com/${R}`);
    expect(redactUrlString('https://discord.com/api/webhooks/123/abcDEF')).toBe(`https://discord.com/api/webhooks/${R}`);
    expect(redactUrlString('https://example.com/services/a')).toBe('https://example.com/services/a');
  });

  it('masks a URL password that contains @', () => {
    expect(redactUrlString('https://bob:p@ss@host.test/x')).toBe(`https://${R}@host.test/x`);
    expect(redactUrlString('https://host.test/users/a@b.test')).toBe('https://host.test/users/a@b.test');
  });
});

describe('over-masking (B9)', () => {
  it('keeps setting-like cookie values visible', () => {
    expect(isSecretCookie('theme', 'dark')).toBe(false);
    expect(isSecretCookie('lang', 'en-US')).toBe(false);
    expect(isSecretCookie('consent', 'yes')).toBe(false);
    expect(isSecretCookie('count', 3)).toBe(false);
    expect(isSecretCookie('theme', 'darkmode')).toBe(false);
    expect(isSecretCookie('note', 'two words here')).toBe(false);
  });

  it('masks session cookies and opaque values', () => {
    expect(isSecretCookie('sid', 'x')).toBe(true);
    expect(isSecretCookie('PHPSESSID', 'x')).toBe(true);
    expect(isSecretCookie('connect.sid', 'x')).toBe(true);
    expect(isSecretCookie('prefs', 'a8f3k2m9q1')).toBe(true);
    expect(isSecretCookie('prefs', '"0123456789abcdefgh"')).toBe(true);
    expect(isSecretCookie('prefs', { a: 1 })).toBe(true);
    // One unbroken run of 10 or more characters, letters only or digits only, is an id too.
    expect(isSecretCookie('remember', 'abcdefghijklm')).toBe(true);
    expect(isSecretCookie('uid', '123456789012')).toBe(true);
    expect(isSecretCookie('uid', 123456789012)).toBe(true);
    expect(isSecretCookie('prefs', null)).toBe(false);
  });

  it('does not block generation for a request whose only cookie is a setting', () => {
    expect(listSecretFields(parsed({ headers: { Cookie: 'theme=dark' }, cookies: { theme: 'dark' } }))).toEqual([]);
  });

  it('does not treat author, keyword or monkey as secret names, but still masks author_token', () => {
    expect(isSecretName('authorName')).toBe(false);
    expect(isSecretName('keyword')).toBe(false);
    expect(isSecretName('monkey')).toBe(false);
    expect(isSecretName('author_token')).toBe(true);
    expect(isSecretName('keyboard-api-key')).toBe(true);
    expect(isSecretName('authorization')).toBe(true);
  });
});
