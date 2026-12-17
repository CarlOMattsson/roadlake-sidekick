import path from "node:path";

import react from "@vitejs/plugin-react";
import { defineConfig, mergeConfig } from "vitest/config";

import baseConfig from "./vite.config";
import { PREACT_COMPAT_ALIASES } from "./vite.mcp-app-alias";

/**
 * A small sample of the MCP App view tests (one or two per app, the interaction-heavy ones) against Preact's compat
 * layer, with the same aliases as the shipped bundle (vite.mcp-app.config.ts). It shows that the Preact build works;
 * the Playwright tests run every view in the real bundle, so the whole suite is not run a second time here. Add a file
 * when a Preact-only fault (native events, batched updates) has shown that a view needs it.
 * Run: `npm run test:mcp-app:preact`; `npm run check` runs it too.
 */
const PREACT_SAMPLE = [
  "tests/features/shopping-app/shopping-card.test.tsx",
  "tests/features/shopping-app/shopping-groups-undo.test.tsx",
  "tests/features/library-app/library-room.test.tsx",
  "tests/features/work-app/work-app-changes.test.tsx",
  "tests/features/work-app/board/board-summary.test.tsx",
  "tests/features/work-app/tasks/task-place.test.tsx",
  "tests/features/journal-app/journal-day-strip.test.tsx",
  "tests/features/control-app/control-trash.test.tsx",
  "tests/features/start-app/priorities-card.test.tsx",
  "tests/features/communications-app/communications-sources.test.tsx",
  "tests/features/mcp-apps/mcp-sidekick-shell.test.tsx",
];

export default mergeConfig(
  baseConfig,
  defineConfig({
    plugins: [react()],
    resolve: {
      alias: [
        { find: "@", replacement: path.resolve(import.meta.dirname, "src") },
        {
          find: "@tests",
          replacement: path.resolve(import.meta.dirname, "tests"),
        },
        // Testing Library's React package would render with React, so the Preact run uses a thin stand-in.
        {
          find: /^@testing-library\/react$/,
          replacement: path.resolve(
            import.meta.dirname,
            "tests/preact/testing-library-react.ts",
          ),
        },
        ...PREACT_COMPAT_ALIASES,
        // Vitest compiles JSX for development; the production bundle only needs the jsx-runtime alias above.
        { find: /^react\/jsx-dev-runtime$/, replacement: "preact/jsx-runtime" },
      ],
    },
    test: {
      include: PREACT_SAMPLE,
      // Added to the base config's setup file: it makes Preact's after-paint effects safe at jsdom teardown.
      setupFiles: ["./tests/preact/setup.ts"],
      // Merged with the base config's excludes. The mobile shell renders with real React (vite.mobile.config.ts),
      // so Preact says nothing about its tests.
      exclude: ["tests/mobile/**"],
    },
  }),
);
