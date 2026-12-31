import { defineConfig } from "@playwright/test";
// The browser workspace (npm run build:web first) over a made-up server on this machine (tests/e2e/fake-web-server.ts):
// no backend and no database. WEB_DIR names another build than the checked-in one, and WEB_SHOTS a folder for pictures of the looks.
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: ["web-workspace.spec.ts"],
  fullyParallel: true,
  workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : 4,
  timeout: 45_000,
  expect: { timeout: 6_000 },
  use: {
    headless: true,
    viewport: { width: 1280, height: 800 },
    actionTimeout: 8_000,
    navigationTimeout: 15_000,
  },
});
