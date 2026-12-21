/**
 * Build-time narrowing of the Content-Security-Policy for production deployments (SEC-9).
 *
 * vercel.json's CSP header is shared by every deployment of the project, including previews, which
 * load the Vercel preview toolbar from https://vercel.live. So the header stays broad.
 *
 * A production build adds a <meta http-equiv="Content-Security-Policy"> to index.html. A browser
 * enforces every policy it is given (header AND meta), so this narrows, never widens. The app has no
 * back end (parsing, generation and the batch worker all run in the page), so:
 *  - connect-src: 'self' only, so an injected script cannot send data to any other host;
 *  - script-src: 'self' (no vercel.live in production; the batch worker is a same-origin script).
 * Preview deployments (VERCEL_ENV=preview), dev, Vitest and the perf mode are untouched.
 */
import type { Plugin } from 'vite';

/** Modes whose output is deployed. */
export const DEPLOYED_MODES: readonly string[] = ['production', 'preprod'];

export const PRODUCTION_CSP = "connect-src 'self'; script-src 'self'";

/** The meta policy for a build, or null when this build must not carry one. */
export function productionCspMeta(command: string, mode: string, vercelEnv: string | undefined): string | null {
  if (command !== 'build' || !DEPLOYED_MODES.includes(mode)) return null;
  // Preview deployments keep the header policy as is (Vercel toolbar).
  if (vercelEnv && vercelEnv !== 'production') return null;
  return PRODUCTION_CSP;
}

export function cspMeta(): Plugin {
  let policy: string | null = null;
  return {
    name: 'curlcraft:csp-meta',
    configResolved(config) {
      policy = productionCspMeta(config.command, config.mode, process.env.VERCEL_ENV);
    },
    transformIndexHtml() {
      if (!policy) return [];
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }];
    },
  };
}
