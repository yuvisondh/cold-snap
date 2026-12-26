import { defineConfig } from "vitest/config";
import { apiFunctions } from "./web/src/transit/devServer";

export default defineConfig({
  plugins: [apiFunctions()],
  root: "web",
  // Several people test on one small machine at the same time.
  test: { maxWorkers: 3, testTimeout: 20_000 },
  // Per checkout, so parallel work never shares a cache.
  cacheDir: "../.vite",
  // Campus data lives next to the site, not inside it.
  server: { fs: { allow: [".."] } },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    target: "es2024",
    chunkSizeWarningLimit: 4000,
    rolldownOptions: { input: ["index.html", "speed-test/index.html"].map((page) => `${import.meta.dirname}/web/${page}`) },
  },
});
