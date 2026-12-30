import "@testing-library/jest-dom/vitest";

import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeEach } from "vitest";

import { forgetHeadForms } from "../src/features/communications-app/head-forms";
import { resetDraftsForTest } from "../src/features/journal-app/draft-store";
import { resetKeptTextsForTest } from "../src/features/mcp-apps/kept-text";
import { resetUncertainWritesForTest } from "../src/features/mcp-apps/uncertain-writes";

/*
 * `findBy*` and `waitFor` have their own budget, independent of Vitest's `testTimeout`, and it defaults to one
 * second. A test that renders a whole room and then waits for a tool call to resolve is waiting on real microtask
 * and timer scheduling, which on a loaded machine takes longer than a second while the test as a whole is still
 * nowhere near its own timeout. Five seconds covers that: the slowest whole test in a full run takes about nine
 * seconds on a busy machine, so no single query comes near it. A selector that never matches still fails with the
 * same "unable to find role" message, only sooner than it would at fifteen seconds.
 */
configure({ asyncUtilTimeout: 5_000 });

/* jsdom lacks the observers the primitives rely on. */
if (!("ResizeObserver" in globalThis)) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
/**
 * Component tests run in the reduced-motion branch by default: they assert what
 * the interface says, not how it moves, and the reduced branch is the one that
 * must always keep every control and value present. The motion branch has its
 * own test that overrides this.
 *
 * It replaces jsdom's own `matchMedia`, which answers for a desktop with a mouse: the default under test is the
 * phone, so every other query answers false.
 */
if (typeof window !== "undefined") {
  window.matchMedia = (query: string) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  });
}

// Writes whose answer never came live in module memory; a test reads about them without the pause a phone waits.
beforeEach(() => resetUncertainWritesForTest());

/**
 * The router is a module singleton, so a tree left mounted by an earlier test would
 * keep re-rendering on the next navigation and duplicate every landmark.
 */
afterEach(() => {
  cleanup();
  localStorage.clear();
  // The journal's unsaved drafts live in module memory for the page's lifetime; each test starts without one.
  resetDraftsForTest();
  // Writes whose answer never came and an AI plan's review live there too, with the phone stores they were handed.
  resetKeptTextsForTest();
  resetUncertainWritesForTest();
  forgetHeadForms();
});

/**
 * React schedules the passive effects of the last unmount with the scheduler's setImmediate. When the file ends before that
 * callback has run (a busy machine), it runs after Vitest has torn the jsdom window down and fails the whole run with
 * "window is not defined" from a test file that passed. One macrotask lets it run while the window is still there.
 */
afterAll(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
