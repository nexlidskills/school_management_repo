import { defineConfig } from "vitest/config";

/** End-to-end tests: a real browser signs in as each role and uses Termly. Run with `npm run e2e`. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["e2e/**/*.e2e.ts"],
    globalSetup: ["e2e/setup.ts"],
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 90000,
    hookTimeout: 400000,
    reporters: ["default", ["json", { outputFile: "e2e-results/results.json" }]],
  },
});
