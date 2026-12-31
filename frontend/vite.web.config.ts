import { readFileSync, readdirSync, renameSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { PREACT_COMPAT_ALIASES } from "./vite.mcp-app-alias";
import { WEB_BANNER } from "./vite.license-banner";

/** Our own guard rail for everything the page loads (gzip -9); measured 250 440 bytes, 244.6 KiB, when the page was new. */
const GZIP_BUDGET_BYTES = 256 * 1024;

/** Where the server looks for the page (backend/src/sidekick/web/files.py); WEB_DIR builds it elsewhere, to compare. */
const OUT_DIR =
  process.env.WEB_DIR ??
  path.resolve(import.meta.dirname, "../backend/src/sidekick/web/static");

// The browser workspace (web.html + src/web/main.tsx): a page the owner's own server gives out from its root, with the
// files beside it in assets/. The build is checked in, like the MCP App's, since the server's image has no Node. The files
// keep their names from one build to the next: the server marks every answer no-store, so no browser holds an old one.
export default defineConfig({
  base: "/",
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  plugins: [
    react(),
    {
      name: "sidekick-web-index",
      // After the files are written, not by editing the bundle (Rolldown does not support that).
      writeBundle(options) {
        const dir = options.dir ?? path.resolve(import.meta.dirname, OUT_DIR);
        renameSync(path.join(dir, "web.html"), path.join(dir, "index.html"));
        const sizes = readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => {
            const file = path.join(entry.parentPath, entry.name);
            return gzipSync(readFileSync(file), { level: 9 }).length;
          });
        const total = sizes.reduce((sum, size) => sum + size, 0);
        if (total > GZIP_BUDGET_BYTES)
          throw new Error(
            `The browser workspace is ${total} bytes gzipped; the budget is ${GZIP_BUDGET_BYTES}`,
          );
        console.log(
          `Browser workspace: ${sizes.length} files, ${total} bytes gzip -9 (budget ${GZIP_BUDGET_BYTES})`,
        );
      },
    },
  ],
  resolve: {
    alias: [
      { find: "@", replacement: path.resolve(import.meta.dirname, "src") },
      // The rooms run on the runtime they are built and tried on in Claude.
      ...PREACT_COMPAT_ALIASES,
    ],
  },
  build: {
    outDir: OUT_DIR,
    // The folder is outside frontend/, and holds nothing but the build.
    emptyOutDir: true,
    // Every asset is a file: the page's policy lets no data: or inline code in.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: path.resolve(import.meta.dirname, "web.html"),
      output: {
        postBanner: (chunk) => (chunk.isEntry ? WEB_BANNER : ""),
        entryFileNames: "assets/[name].js",
        chunkFileNames: "assets/[name].js",
        assetFileNames: "assets/[name][extname]",
      },
    },
    // As the MCP App: evergreen browsers with native light-dark().
    target: ["chrome123", "safari17.5", "firefox120"],
    cssTarget: ["chrome123", "safari17.5", "firefox120"],
    sourcemap: false,
  },
});
