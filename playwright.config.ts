import { defineConfig, devices } from "@playwright/test";

/**
 * Demo-mode smoke: boots the app with fake data and no database, visits every
 * public route in both themes, and fails on any console error or failed
 * request. Screenshots land in test-results/ as CI artefacts.
 *
 * Run locally with `npm run test:e2e` after `npx playwright install chromium`
 * (a one-time browser download). E2E_BASE_URL points the same suite at a
 * local production server or Worker preview backed by a seeded test database.
 */
const PORT = 3111;
const BASE = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 1,
  workers: 2,
  // Tests share no state, so both workers also split the long list of routes in smoke.spec.ts.
  fullyParallel: true,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: BASE,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: `./node_modules/.bin/next dev --webpack -p ${PORT}`,
    env: {
      DEMO_MODE: "1",
      AUTH_SECRET: "ci-only-secret-that-is-long-enough-0123456789",
      INVITE_CODE: "demo123",
      APP_URL: BASE,
      APPLE_ENABLED: "1",
      WHOOP_CLIENT_ID: "e2e-whoop-client",
      WHOOP_CLIENT_SECRET: "e2e-whoop-secret",
      DATABASE_URL: "",
      SUPABASE_URL: "",
      SUPABASE_ANON_KEY: "",
      ELIGIBLE_DOMAIN: "",
      NEXT_DEV_WRANGLER_ENV: "",
    },
    url: BASE,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
