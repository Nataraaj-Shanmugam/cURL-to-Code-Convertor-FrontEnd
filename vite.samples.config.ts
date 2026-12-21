// SAMPLES ONLY (not for merge): builds samples.html into a folder that can be hosted under any path.
import { defineConfig, mergeConfig } from "vite";
import base from "./vite.config";

export default mergeConfig(
  base,
  defineConfig({
    base: "./",
    build: { outDir: "/tmp/suites-samples", emptyOutDir: true, rollupOptions: { input: "samples.html" } },
  })
);
