import { describe, it, expect } from 'vitest';
import { isInsecureCurl } from '@/lib/utils/insecureFlag';
import type { ParsedCurl } from '@/types/curl';

const base: ParsedCurl = { method: 'GET', base_url: 'https://a.com', endpoint: '/x' };

describe('isInsecureCurl', () => {
  it('E2E-10: reads the backend\'s nested ssl_config.basic.insecure', () => {
    expect(isInsecureCurl({ ...base, ssl_config: { basic: { insecure: true } } } as never)).toBe(true);
    expect(isInsecureCurl({ ...base, ssl_config: { basic: { insecure: false } } } as never)).toBe(false);
  });
  it('is false for a plain request', () => {
    expect(isInsecureCurl(base)).toBe(false);
    expect(isInsecureCurl(undefined)).toBe(false);
    expect(isInsecureCurl(null)).toBe(false);
  });

  it.each([
    ['ssl_config', { insecure: true }],
    ['flags', { insecure: true }],
    ['misc_flags', { insecure: true }],
    ['network_config', { insecure: true }],
    ['ssl_config', { k: true }],
    ['flags', { '--insecure': true }],
    ['flags', { '-k': true }],
    ['ssl_config', { skip_ssl_verification: true }],
    ['ssl_config', { verify: false }],
    ['ssl_config', { verify_ssl: false }],
  ])('detects -k in %s %j', (section, value) => {
    expect(isInsecureCurl({ ...base, [section]: value } as ParsedCurl)).toBe(true);
  });

  it('ignores flags that are present but false or empty', () => {
    expect(isInsecureCurl({ ...base, ssl_config: { insecure: false } })).toBe(false);
    expect(isInsecureCurl({ ...base, flags: { insecure: false, verbose: true } })).toBe(false);
    expect(isInsecureCurl({ ...base, ssl_config: {} })).toBe(false);
    expect(isInsecureCurl({ ...base, ssl_config: { verify: true } })).toBe(false);
  });

  it('ignores unrelated truthy flags and non-boolean values', () => {
    expect(isInsecureCurl({ ...base, flags: { verbose: true, compressed: true } })).toBe(false);
    expect(isInsecureCurl({ ...base, ssl_config: { insecure: 'true' } })).toBe(false);
    expect(isInsecureCurl({ ...base, ssl_config: { cacert: '/etc/ca.pem' } })).toBe(false);
  });
});
