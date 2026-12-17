import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { createRequire } from "node:module";
import { routerProduction, routerProductionAliases } from "../../../scripts/routerProduction";

const dir = dirname(createRequire(import.meta.url).resolve("react-router/package.json"));

describe("routerProduction", () => {
  it("points react-router and react-router/dom at production files that exist", () => {
    const aliases = routerProductionAliases(dir);
    expect(aliases.map((a) => a.find.test("react-router"))).toEqual([true, false]);
    expect(aliases.map((a) => a.find.test("react-router/dom"))).toEqual([false, true]);
    expect(aliases.some((a) => a.find.test("react-router-dom"))).toBe(false);
    for (const a of aliases) {
      expect(a.replacement).toContain("production");
      expect(existsSync(a.replacement)).toBe(true);
    }
  });

  it("aliases only for builds, so dev and tests keep the development warnings", () => {
    const plugin = routerProduction();
    const config = plugin.config as (c: object, env: { command: string; mode: string }) => unknown;
    expect(config({}, { command: "serve", mode: "development" })).toBeUndefined();
    const built = config({}, { command: "build", mode: "production" }) as {
      resolve: { alias: { replacement: string }[] };
    };
    expect(built.resolve.alias).toHaveLength(2);
  });
});
