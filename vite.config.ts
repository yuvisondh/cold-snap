import { defineConfig } from "vitest/config";

export default defineConfig({
  root: "web",
  // Per checkout, so parallel work never shares a cache.
  cacheDir: "../.vite",
  // Campus data lives next to the site, not inside it.
  server: { fs: { allow: [".."] } },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    target: "es2024",
    chunkSizeWarningLimit: 4000,
    rolldownOptions: { input: { app: "web/index.html", speedTest: "web/speed-test/index.html" } },
  },
});
