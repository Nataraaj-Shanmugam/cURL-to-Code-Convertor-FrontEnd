/**
 * React Router 7 publishes no "production" export condition: bundlers resolve its development build,
 * which keeps dev-only warnings and checks and adds about 10 KB gzip to the first-load bundle.
 * For builds only, point `react-router` and `react-router/dom` at the production files the package
 * ships. Dev server and Vitest keep the development build and its warnings.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";

export function routerProductionAliases(dir: string): { find: RegExp; replacement: string }[] {
  const prod = join(dir, "dist", "production");
  return [
    { find: /^react-router$/, replacement: join(prod, "index.mjs") },
    { find: /^react-router\/dom$/, replacement: join(prod, "dom-export.mjs") },
  ];
}

export function routerProduction(): Plugin {
  return {
    name: "curlcraft:react-router-production",
    config(_config, { command }) {
      if (command !== "build") return;
      const require = createRequire(import.meta.url);
      const dir = dirname(require.resolve("react-router/package.json"));
      return { resolve: { alias: routerProductionAliases(dir) } };
    },
  };
}
