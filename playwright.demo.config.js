import { defineConfig } from "@playwright/test";
import base from "./playwright.config.js";

// The full presentation starts from an empty store, independent of other E2E purchases.
export default defineConfig({
  ...base, testIgnore: [], testMatch: "**/progress-demo.spec.js", timeout: 120000,
  outputDir: "test-results-demo",
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-demo-report" }]]
});
