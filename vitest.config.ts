import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // Next preserves JSX for its compiler. Vitest needs to transform it itself.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 20000,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
});
