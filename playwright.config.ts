import { defineConfig } from "@playwright/test";
import { E2E_ENV, PORT } from "./tests/e2e/env";

/** Runs against a production build with its own database, so build first: npm run build. */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  workers: 4,
  timeout: 60_000,
  expect: { timeout: 12_000 },
  reporter: [["list"]],
  use: { baseURL: E2E_ENV.APP_URL, actionTimeout: 12_000, viewport: { width: 1280, height: 900 }, screenshot: "only-on-failure" },
  webServer: { command: `npx tsx tests/e2e/prepare.ts && npx next start -p ${PORT}`, url: `${E2E_ENV.APP_URL}/login`, env: E2E_ENV, reuseExistingServer: false, timeout: 60_000 },
});
