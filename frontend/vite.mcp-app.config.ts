import path from "node:path";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { PREACT_COMPAT_ALIASES } from "./vite.mcp-app-alias";
import { MCP_APP_BANNER } from "./vite.license-banner";

// One self-contained resource for the whole Sidekick app: no CDN, external asset or connect permission.
// All four resources (work, journal, shopping, control) serve this file; the router in the bundle
// picks the room. Build it with `vite build --config vite.mcp-app.config.ts --mode sidekick`.
const apps = {
  sidekick: {
    title: "Sidekick",
    entry: "src/features/mcp-apps/sidekick-entry.tsx",
    libName: "Sidekick",
  },
};
// Our own guard rail for the finished HTML (gzip -9), not a host limit. Load time is guarded by perf-mcp-app.spec.ts.
// 2026-11-13: 200 KiB to 210 KiB for the night's Journal, Work, Shopping and Control fixes (measured 204 889).
// 2026-11-16: 210 KiB to 220 KiB for the AI plan and result review in Work (measured 218 368).
// 2026-11-18: 220 KiB to 235 KiB for the live-browser user test fixes in all four apps (measured 225 366 after Contacts and Shopping).
// 2026-11-18: 235 KiB to 245 KiB for the owner-approved Q1–Q4 (repeat rules, week view, quick shopping changes, clickable inline names; measured 235 672).
// 2026-11-20: 245 KiB to 255 KiB for the desktop layer (popover menus, room head, list beside detail; measured 253 910).
// 2026-11-20: 255 KiB to 270 KiB for the desktop Journal and Control (month rail, reading pane, Control's table; measured 263 695).
// 2026-11-23: 270 KiB to 275 KiB for the room strip that follows the frame (glyphs on a phone, also in the placeholder; measured 277 578).
// 2026-11-23: 275 KiB to 285 KiB for the Start room's suggestion inbox and the decision family it is the first to draw
// (DecisionCard, ApproveGroup, TrustNote, QuoteBlock; measured 290 693 bytes, 283.9 KiB).
// 2026-11-23: 285 KiB to 291 KiB for the Start room's automations (list, detail with its runs, the approval and its
// separate confirmation of applying without a click; measured 297 815 bytes, 290.8 KiB).
// 2026-11-23: 291 KiB to 296 KiB for the Start room's home view on get_start (the day's blocks, the ready
// conversations' cards with their skip and Ångra, the inbox beside it in a wide frame; measured 302 251 bytes, 295.2 KiB).
// 2026-11-23: 296 KiB kept for the Start home's ring on today's tasks (it reuses Row, StatusGlyph and the receipt bar;
// measured 302 927 bytes, 295.8 KiB, 177 bytes under the budget).
// 2026-11-23: 296 KiB to 300 KiB for the owner-decision tickets in the bridge (issue #53).
// 2026-11-24: 300 KiB to 304 KiB for journal photos in the day view (issue #42; measured 310 277 bytes).
// 2026-11-29: 304 KiB to 308 KiB for Control's Connections view (the list, its permissions in plain words and the
// revoke question, in both languages; measured 314 502 bytes, 307.1 KiB).
// 2026-12-01: 308 KiB to 310 KiB for the shopping batch card's put-back rows and its possible-match question, and the
// repeat preview's time of day (measured 315 961 bytes, 308.6 KiB).
// 2026-12-01: 310 KiB to 324 KiB for the Communications room (issue #61 phase 1: queue with filters and choice of
// several, the matter, the draft editor with its conflict, the live poll and the inline card, in both languages;
// measured 329 551 bytes, 321.8 KiB).
// 2026-12-01: 324 KiB to 332 KiB for Communications links with a picker, the Dagbok Kommunikation fold, the draft
// word diff, the recurring-review offer and the App Tools probe (measured 335 455 bytes, 327.6 KiB).
// 2026-12-01: 332 KiB to 340 KiB for the Communications matter view (property chips, the response row, link rows,
// the shared link sheet with "Ny uppgift", the ⋯ with title edit, trash and Ångra), merged with the queue's rework
// (measured 344 034 bytes, 336.0 KiB).
// 2026-12-01: 340 KiB to 344 KiB for the priorities card and Start's "Viktigast nu" line (issue #62, the card and
// the line: three tiers with add, edit, reorder, move, remove, the conflict view, Tidigare and the links to confirm, in both languages; +7 210
// bytes over the 344 297 of the branch it was built on; measured 351 889 bytes, 343.6 KiB, with the generated types).
// 2026-12-02: 344 KiB to 352 KiB for issue #62 phase 2 (the link picker across five kinds, the Top mark on rows,
// the priority shortcuts in the menus, "Viktigast då" in Dagbok) and the Communications view tools (App Tools);
// measured 357 137 bytes, 348.8 KiB.
// 2026-12-11: 352 KiB to 372 KiB for the Library room (issue #47: the reading list, a source with its safe Markdown
// renderer, the wiki page, saving, search and the cards) and the day's review with the choice of fact cards, in both
// languages; measured 377 659 bytes, 368.8 KiB, against 356 532 before it.
// 2026-12-11: 372 KiB to 376 KiB for the sources of Communications (the source row, the temporary source text with its
// end, the coverage line; issue #61 phase 2a), in both languages.
// 2026-12-11: 376 KiB to 384 KiB for the owner's approval of a reply in Communications (the reply as it goes, the
// decision, the states after it and the server's clock; issue #61, ADR-015), in both languages; measured 389 631
// bytes, 380.5 KiB, against 381 400 before it.
// 2026-12-11: 384 KiB to 387 KiB after the live trial of Communications (further pages with their own filter, what could
// not be read said with Try again, a matter in the trash); measured 392 525 bytes, 383.3 KiB, and under 4 KiB over that.
// 2026-12-16: 387 KiB to 391 KiB for "Nästa steg" on Start (one card at a time, the draft read in place, its states),
// in both languages; measured 396 999 bytes, 387.7 KiB, about 4.4 KiB more than before it.
// 2026-12-16: 391 KiB to 407 KiB, owner 2026-12-16: raise when it binds. The phone's rooms arrive one by one and
// each adds a few KiB, so the budget stays a guard rail without stopping a room for a few bytes.
// 2026-12-17: 407 KiB to 414 KiB for the merged Start, Library, Work, Journal and Communications changes
// (measured 420 113 bytes, 410.3 KiB).
// 2026-12-17: 414 KiB to 417 KiB for resumable journal and plan drafts, the status check of a write without an answer and
// the shared focus margins (measured 424 719 bytes, 414.7 KiB).
// 2026-12-17: 417 KiB to 430 KiB, owner 2026-12-16: the budget may be raised by us; the merged uncertain-write
// outcomes and their check on the object across rooms measure 433 878 bytes, 423.7 KiB.
// 2026-12-17: 430 KiB to 445 KiB for the merged phone changes (switching phones, the memory resume preview, objects
// opened from Start, refused decisions that say what changed, interrupted handovers, compact rows); not yet measured,
// the next build sets the real figure.
// 2026-12-25: 445 KiB to 450 KiB for refused offline purchases, the changed-task and changed-reply notices, and the
// memory choice on a new entry (measured 456 805 bytes, 446.1 KiB).
// 2026-12-29: 450 KiB to 453 KiB for changing and removing a journal photo and the week view's photos (measured
// 462 893 bytes, 452.0 KiB).
// 2026-12-30: 453 KiB to 460 KiB for the reply in Communications (what it answers, the decision at the foot of the screen,
// recipients and Claude's changes where the draft stands) and one step to Claude, in both languages.
// 2026-12-30: 460 KiB to 468 KiB for health in the Start room (the questions, the line, the week and Claude's switches,
// ADR-018), in both languages; measured 477 495 bytes, 466.3 KiB. The phone's setup and reads are not in this app.
// 2026-12-30: 468 KiB to 490 KiB for the review of a triage run in Work (chapters, rows, decisions, their forms, the live
// re-reads, the App Tools and the card), in both languages; measured 499 871 bytes, 488.2 KiB.
// 2026-12-30: 490 KiB to 497 KiB for approving many rows of a triage run at once (the page to look at, the question, a
// group that was stopped, its undo and the check of the device), in both languages; measured 507 282 bytes, 495.4 KiB.
// 2026-12-31: 497 KiB to 500 KiB for a review that follows an ended run to the next one, keeps the focus through a reread
// and reads a row's text again when the contact is back (measured 509 335 bytes, 497.4 KiB).
// 2026-12-31: 497 KiB to 499 KiB for the lighter day on Start (the day's load, one task that could move, its Undo) and
// "Kan flyttas" in the task's form, in both languages; measured 510 501 bytes, 498.5 KiB.
// Together with the line above: 503 KiB.
const GZIP_BUDGET_BYTES = 503 * 1024;
type AppName = keyof typeof apps;

const LOCALES = ["sv", "en"] as const;
/**
 * The room names of the strip and the loading line by app language. Keep in step with the shell labels
 * (sidekick-shell-labels.ts) and `awaitingSv`/`awaitingEn` in awaiting.tsx; tests/features/mcp-apps/awaiting.test.tsx checks the built document.
 */
/** The rooms of the strip's own cells (PRIMARY_ROOM_IDS in router.ts), in the order of `rooms` below: each names its glyph. */
const WAIT_ROOMS = ["start", "work", "journal", "shopping"] as const;
const WAIT_TEXT = {
  sv: {
    rooms: ["Start", "Arbete", "Dagbok", "Inköp"],
    more: "Mer",
    loading: "Laddar…",
  },
  en: {
    rooms: ["Home", "Work", "Journal", "Shopping"],
    more: "More",
    loading: "Loading…",
  },
} as const;
/**
 * Sets the document language from the `sidekick-app-locale` meta the server writes into the head
 * (app-locale.ts does the same on start, Swedish when the meta is missing), so the placeholder can
 * show the app language before the bundle has run.
 */
const LOCALE_SCRIPT = `<script>document.documentElement.lang=(document.querySelector('meta[name="sidekick-app-locale"]')||{}).content==="en"?"en":"sv"</script>`;
/** Shows the placeholder texts of the document language only. */
const LOCALE_CSS = `html[lang="en"] [data-wait-locale="sv"],html[lang="sv"] [data-wait-locale="en"]{display:none}`;

/**
 * The placeholder shown before the host answers: awaiting.css (minified) and the markup of AwaitingResult in
 * awaiting.tsx, so the app takes it over in place. Keep the markup in step with awaiting.tsx, class for class.
 * Its texts exist in both app languages and the document language (LOCALE_SCRIPT) picks one, because the app
 * language is an instance setting that the static document does not know.
 */
function waitPlaceholder() {
  const waitCss = readFileSync(
    path.resolve(import.meta.dirname, "src/features/mcp-apps/awaiting.css"),
    "utf8",
  )
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};,:])\s*/g, "$1")
    .trim();
  const block = (extra: string) =>
    `<span class="sidekick-wait-block ${extra}"></span>`;
  // One and two title lines alternate, as SkeletonRows draws them.
  const row = (lines: number) =>
    `<div class="sidekick-wait-row">${block("sidekick-wait-glyph")}<span class="sidekick-wait-text">${block("sidekick-wait-row-title").repeat(lines)}${block("sidekick-wait-meta")}</span></div>`;
  // The room is not known before the host has answered: no room is marked and no room's header is drawn.
  const strip = (locale: (typeof LOCALES)[number]) => {
    const rooms: readonly string[] = WAIT_TEXT[locale].rooms;
    const names =
      WAIT_ROOMS.map(
        (id, index) =>
          `<span class="sidekick-wait-room" data-room="${id}"><span class="sidekick-wait-name">${rooms[index]}</span></span>`,
      ).join("") +
      `<span class="sidekick-wait-room" data-more=""><span class="sidekick-wait-name">${WAIT_TEXT[locale].more}</span></span>`;
    return `<div aria-hidden="true" class="sidekick-wait-strip" data-wait-locale="${locale}">${names}</div>`;
  };
  const line = (locale: (typeof LOCALES)[number]) =>
    `<p class="sidekick-wait-line" data-wait-locale="${locale}">${WAIT_TEXT[locale].loading}</p>`;
  const waitMarkup =
    `<div class="sidekick-wait" role="status" aria-busy="true" data-frame="full">` +
    LOCALES.map(strip).join("") +
    LOCALES.map(line).join("") +
    `<div aria-hidden="true" class="sidekick-wait-rows">${(row(1) + row(2)).repeat(2)}</div>` +
    `</div>`;
  return { waitCss, waitMarkup };
}

function isAppName(mode: string): mode is AppName {
  return Object.keys(apps).includes(mode);
}

export default defineConfig(({ mode }) => {
  if (!isAppName(mode))
    throw new Error(
      `Unknown MCP App mode "${mode}"; use --mode ${Object.keys(apps).join(" or ")}`,
    );
  const app = apps[mode];
  return {
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
    plugins: [
      react(),
      {
        name: "sidekick-mcp-app-resource",
        // writeBundle, not generateBundle: Vite's CSS plugin emits the stylesheet asset in its
        // own generateBundle, which can run after this one and left the inlined <style> empty.
        writeBundle(_options, bundle) {
          const chunks = Object.values(bundle).filter(
            (entry) => entry.type === "chunk",
          );
          if (chunks.length !== 1)
            throw new Error("MCP App must have exactly one script");
          const css = Object.values(bundle)
            .flatMap((entry) =>
              entry.type === "asset" && entry.fileName.endsWith(".css")
                ? [entry.source]
                : [],
            )
            .join("\n");
          if (!css.trim())
            throw new Error(`MCP App "${mode}" has no stylesheet to inline`);
          const script = chunks[0].code.replace(/<\/script/gi, "<\\/script");
          // Order matters for the first paint: small style and placeholder first, then the stylesheet, then the script.
          const { waitCss, waitMarkup } = waitPlaceholder();
          const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${app.title}</title>${LOCALE_SCRIPT}<style>*,*::before,*::after{box-sizing:border-box}html,body{margin:0;background:transparent}body{color:light-dark(#222,#eee);font-family:var(--font-sans,system-ui,sans-serif);line-height:1.4}button,input,select,textarea{font:inherit;color:inherit}${waitCss}${LOCALE_CSS}</style></head><body><div id="root">${waitMarkup}</div><style>${css}</style><script>${script}</script></body></html>\n`;
          // MCP_APP_DIR builds a copy somewhere else (the specs read it with the same variable), so a branch can be
          // looked at without touching the checked-in app.
          const dir = path.resolve(
            import.meta.dirname,
            process.env.MCP_APP_DIR ?? "../backend/src/sidekick/mcp/apps",
          );
          mkdirSync(dir, { recursive: true });
          const gzipBytes = gzipSync(html, { level: 9 }).length;
          const budget = GZIP_BUDGET_BYTES;
          if (gzipBytes > budget)
            throw new Error(
              `MCP App "${mode}" is ${gzipBytes} bytes gzipped; the budget is ${budget}`,
            );
          writeFileSync(path.join(dir, `${mode}.html`), html);
          console.log(
            `MCP App "${mode}": ${html.length} bytes, ${gzipBytes} bytes gzip -9 (budget ${budget})`,
          );
        },
      },
    ],
    resolve: {
      alias: [
        { find: "@", replacement: path.resolve(import.meta.dirname, "src") },
        // Why: the app is downloaded every time a card opens, so the bundle uses Preact's compat layer, which is much
        // smaller. Its events and batching differ in small ways (native events, microtask-batched updates, flushSync
        // emulated; board-card.tsx relies on it). The Playwright specs run this bundle; Vitest covers the same source on
        // React, and `npm run test:mcp-app:preact` reruns the view tests with these same aliases (npm run check includes it), and the mobile shell (vite.mobile.config.ts) keeps real React.
        ...PREACT_COMPAT_ALIASES,
      ],
    },
    build: {
      minify: true,
      outDir: `dist-mcp-app/${mode}`,
      lib: {
        entry: app.entry,
        name: app.libName,
        formats: ["iife"],
        fileName: () => `${mode}.js`,
      },
      // The bundled Preact (MIT) must keep its notice, which minifying would drop; THIRD_PARTY_NOTICES.md has the rest.
      rollupOptions: { output: { postBanner: MCP_APP_BANNER } },
      cssCodeSplit: false,
      // Hosts are evergreen browsers with native light-dark(); an older target makes the CSS
      // minifier lower light-dark() to --lightningcss-* variables that nothing defines.
      cssTarget: ["chrome123", "safari17.5", "firefox120"],
      sourcemap: false,
    },
  };
});
