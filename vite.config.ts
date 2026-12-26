import { defineConfig } from "vitest/config";

export default defineConfig({
  root: "web",
  // Campus data lives next to the site, not inside it.
  server: { fs: { allow: [".."] } },
  build: { outDir: "../dist", emptyOutDir: true, target: "es2024", chunkSizeWarningLimit: 1500 },
});
