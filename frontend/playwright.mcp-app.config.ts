import { defineConfig } from "@playwright/test";
// Mock host only; no backend, database or persistent browser QA environment.
// Specs are parallel by default: each test owns its page and fakes. The CPU-throttled perf spec
// runs alone in the "perf" project after everything else. PW_WORKERS=1 gives a sequential run.
// The integration run (PW_SET=integrate, see tools/check-all.sh --integrate) runs the smoke set below and the specs that
// the change itself adds or edits (PW_EXTRA_SPECS, a comma-separated list of file names that tools/select-checks.py makes):
// one or two specs per room, the approval flows, the accessibility scan and the cross-room navigation. The unit tests
// (Vitest related) cover the views that a change touches; this run shows that the bundle that ships still opens, navigates and
// approves. The full run (nightly, before a push or a release) runs every spec: the layout and appearance measurements
// (heights, icons, one screen per room, the meta line, the desktop split, the styles of each room) and the CPU-throttled
// perf project too.
const SMOKE = [
  "work-mcp-app.spec.ts",
  "work-mcp-app-board-contacts.spec.ts",
  "journal-mcp-app.spec.ts",
  "shopping-mcp-app.spec.ts",
  "control-mcp-app.spec.ts",
  "communications-approval-mcp-app.spec.ts",
  "start-home-mcp-app.spec.ts",
  "automations-mcp-app.spec.ts",
  "suggestions-mcp-app.spec.ts",
  "app-navigation-mcp-app.spec.ts",
  "a11y-axe-mcp-app.spec.ts",
  "host-context-mcp-app.spec.ts",
  "ui-language-mcp-app.spec.ts",
  "review-cards-mcp-app.spec.ts",
  "photos-mcp-app.spec.ts",
  "agenda-move-all-mcp-app.spec.ts",
];
const integrate = process.env.PW_SET === "integrate";
const extra = (process.env.PW_EXTRA_SPECS ?? "").split(",").filter(Boolean);

const SPECS = [
  "shopping-mcp-app.spec.ts",
  "shopping-narrow-mcp-app.spec.ts",
  "work-mcp-app.spec.ts",
  "work-mcp-app-board-contacts.spec.ts",
  "work-mcp-app-narrow.spec.ts",
  "journal-mcp-app.spec.ts",
  "ui-language-mcp-app.spec.ts",
  "host-context-mcp-app.spec.ts",
  "perf-mcp-app.spec.ts",
  "a11y-mobile-mcp-app.spec.ts",
  "a11y-axe-mcp-app.spec.ts",
  "control-mcp-app.spec.ts",
  "communications-mcp-app.spec.ts",
  "communications-sources-mcp-app.spec.ts",
  "communications-approval-mcp-app.spec.ts",
  "library-mcp-app.spec.ts",
  "priorities-mcp-app.spec.ts",
  "one-screen-mcp-app.spec.ts",
  "app-navigation-mcp-app.spec.ts",
  "app-navigation-control-mcp-app.spec.ts",
  "app-navigation-inline-mcp-app.spec.ts",
  "app-navigation-reads-mcp-app.spec.ts",
  "app-navigation-record-link-mcp-app.spec.ts",
  "meta-line-mcp-app.spec.ts",
  "journal-styles-mcp-app.spec.ts",
  "ui-family-styles-mcp-app.spec.ts",
  "work-hit-targets-mcp-app.spec.ts",
  "layout-mcp-app.spec.ts",
  "work-shell-styles-mcp-app.spec.ts",
  "work-detail-styles-mcp-app.spec.ts",
  "work-lists-styles-mcp-app.spec.ts",
  "ui-kit-styles-mcp-app.spec.ts",
  "room-rows-styles-mcp-app.spec.ts",
  "tags-mcp-app.spec.ts",
  "agenda-move-all-mcp-app.spec.ts",
  "shopping-styles-mcp-app.spec.ts",
  "agenda-styles-mcp-app.spec.ts",
  "board-styles-mcp-app.spec.ts",
  "suggestions-mcp-app.spec.ts",
  "automations-mcp-app.spec.ts",
  "start-home-mcp-app.spec.ts",
  "next-step-mcp-app.spec.ts",
  "awaiting-styles-mcp-app.spec.ts",
  "work-inline-styles-mcp-app.spec.ts",
  "work-ai-mark-mcp-app.spec.ts",
  "control-ai-usage-mcp-app.spec.ts",
  "work-ai-run-mcp-app.spec.ts",
  "contact-edit-layout-mcp-app.spec.ts",
  "menu-popover-mcp-app.spec.ts",
  "desktop-head-mcp-app.spec.ts",
  "desktop-split-mcp-app.spec.ts",
  "review-cards-mcp-app.spec.ts",
  "photos-mcp-app.spec.ts",
  "nav-icons-mcp-app.spec.ts",
  "review-walk-mcp-app.spec.ts",
];

const unknown = SMOKE.filter((name) => !SPECS.includes(name));
if (unknown.length > 0)
  throw new Error(`SMOKE names specs that SPECS lacks: ${unknown.join(", ")}`);

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: integrate
    ? SPECS.filter((name) => SMOKE.includes(name) || extra.includes(name))
    : SPECS,
  fullyParallel: true,
  workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : 6,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    headless: true,
    viewport: { width: 390, height: 844 },
    actionTimeout: 8_000,
    navigationTimeout: 15_000,
  },
  projects: [
    { name: "main", testIgnore: /perf-mcp-app/ },
    // One retry: the perf worker starts cold after "main"; a real regression fails both attempts. The integration run
    // leaves the CPU-throttled perf measurements to the full run.
    ...(integrate
      ? []
      : [
          {
            name: "perf",
            testMatch: /perf-mcp-app/,
            dependencies: ["main"],
            retries: 1,
          },
        ]),
  ],
});
