/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { cspMeta } from './scripts/cspMeta';
import { routerProduction } from './scripts/routerProduction';

export default defineConfig({
  plugins: [react(), cspMeta(), routerProduction()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  // The batch worker loads a language's generator only when a batch uses it, which needs an ES module worker.
  worker: { format: 'es' },
  server: {
    port: 5173,
    open: true,
  },
  test: {
    globals: true,
    environment: 'jsdom',
    // Many tests render the whole editor in jsdom; under v8 coverage on a shared CI runner some take
    // 4-5 s and the 5 s default made the gate flaky (timeouts, not failures). Speed is covered by
    // perf:check, so these only need room to finish.
    testTimeout: 15_000,
    setupFiles: ['./src/__tests__/setup.ts'],
    css: true,
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        // Test code, fixtures, mocks and setup are not product code.
        'src/__tests__/**',
        // main.tsx only calls createRoot(...).render() against the real DOM root and mounts the
        // router; it has no logic, and its behaviour is covered by the e2e suite (Playwright).
        'src/main.tsx',
        // Type declarations only: they compile to nothing, so there is nothing to execute.
        'src/types/**',
        'src/**/*.d.ts',
      ],
      reporter: ['text-summary', 'json-summary', 'lcov'],
      // CI gate: `npm run test:coverage` fails when any metric drops below 90%.
      thresholds: { statements: 90, branches: 90, functions: 90, lines: 90 },
    },
  },
});