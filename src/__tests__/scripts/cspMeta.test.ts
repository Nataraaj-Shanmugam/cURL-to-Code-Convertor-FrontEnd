import { describe, it, expect } from 'vitest';
import type { ResolvedConfig } from 'vite';
import { cspMeta, PRODUCTION_CSP, productionCspMeta } from '../../../scripts/cspMeta';

describe('cspMeta (SEC-9)', () => {
  it('limits connect-src and script-src to the site itself in a production build (no back end)', () => {
    expect(PRODUCTION_CSP).toBe("connect-src 'self'; script-src 'self'");
    expect(productionCspMeta('build', 'production', undefined)).toBe(PRODUCTION_CSP);
    expect(productionCspMeta('build', 'production', 'production')).toBe(PRODUCTION_CSP);
    expect(productionCspMeta('build', 'preprod', undefined)).toBe(PRODUCTION_CSP);
  });

  it('leaves previews (Vercel toolbar), dev and perf builds alone', () => {
    expect(productionCspMeta('build', 'production', 'preview')).toBeNull();
    expect(productionCspMeta('serve', 'production', undefined)).toBeNull();
    expect(productionCspMeta('build', 'perf', undefined)).toBeNull();
  });

  it('injects the policy as the first tag of <head>', () => {
    const plugin = cspMeta();
    const saved = process.env.VERCEL_ENV;
    delete process.env.VERCEL_ENV;
    try {
      (plugin.configResolved as (c: ResolvedConfig) => void)({ command: 'build', mode: 'production' } as unknown as ResolvedConfig);
      expect((plugin.transformIndexHtml as () => unknown)()).toEqual([
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: PRODUCTION_CSP }, injectTo: 'head-prepend' },
      ]);
      (plugin.configResolved as (c: ResolvedConfig) => void)({ command: 'serve', mode: 'development' } as unknown as ResolvedConfig);
      expect((plugin.transformIndexHtml as () => unknown)()).toEqual([]);
    } finally {
      if (saved !== undefined) process.env.VERCEL_ENV = saved;
    }
  });
});
