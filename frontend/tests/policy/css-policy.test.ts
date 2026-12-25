// Policies on the MCP apps' stylesheets that are rules about the source, not about how a view looks, so they read the
// CSS files as text on purpose (the same kind of test as no-swedish-comments and css-prefix-policy):
//   1. The host decides light or dark: no prefers-color-scheme media query, and a fixed hex colour only as the
//      fallback inside var() or light-dark().
//   2. Every var(--sk-*) is defined in tokens.css or in the stylesheet that reads it.
//   3. A file with a transition or an animation switches both off under prefers-reduced-motion.
//   4. A size in font or font-size is a type-scale role: no rem or px literal and no read of the host's --font-text-*
//      or the retired --sk-text-* outside tokens.css. An outline is none, the ring or (forced colours) Highlight, so
//      there is one focus mark. A :hover rule stands inside @media (hover: hover), so a phone never draws a stuck hover.
//   5. A rule for a button that sets min-height reaches 44 px.
//   6. Inline-mode rules never scroll on the y axis.
//   7. The palette has the eight accent lines and no other accent token; a status token reads a host variable first.
//   8. The tonal button level is gone, and a selected state is drawn with the 2 px contour token.
//   9. The frame reads width through container queries only, and the counts bar is static, wraps and keeps its tokens.
//  10. Selectors, tokens and rules that were retired stay out of the stylesheets.
// How the views look (sizes, colours, spacing) is measured in a browser by the specs under tests/e2e.
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  customPropertyDeclarations,
  customPropertyUses,
  cssRules,
  declarationsOf,
  lineOf,
  loadCssFiles,
  nestedCssRules,
  readCss,
  type CssFile,
} from "@tests/helpers/css-contract";
import {
  featuresDir,
  readText,
  sourceFiles,
  srcDir,
} from "@tests/helpers/source-files";

// The shared MCP-app kit, its room shell and the four rooms, with their subfolders.
const scannedDirs = [
  "mcp-apps",
  "communications-app",
  "library-app",
  "work-app",
  "journal-app",
  "shopping-app",
  "control-app",
];
const files = scannedDirs.flatMap(loadCssFiles);
// The shell's own stylesheet sets some variables from script (--sk-bar-h), so the token and rule checks cover the kit
// (mcp-apps/ui) and the rooms, not the shell.
const ruleFiles = files.filter(
  (file) =>
    !file.rel.startsWith("mcp-apps/") || file.rel.startsWith("mcp-apps/ui/"),
);

/** Every hex colour in `text` that is not inside a var(...) or light-dark(...) call, however deeply nested. */
function bareHexColours(text: string): string[] {
  const bare: string[] = [];
  const stack: string[] = [];
  for (const m of text.matchAll(/([a-zA-Z-]*)\(|\)|#[0-9a-fA-F]{3,8}\b/g)) {
    const token = m[0];
    if (token === ")") stack.pop();
    else if (token.startsWith("#")) {
      if (!stack.some((fn) => fn === "var" || fn === "light-dark"))
        bare.push(token);
    } else stack.push(m[1] ?? "");
  }
  return bare;
}

// Bodies of every @media (prefers-reduced-motion: reduce) block in the file.
function reducedMotionBodies(css: string): string[] {
  const opener = /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g;
  return [...css.matchAll(opener)].map((match) => {
    const start = (match.index ?? 0) + match[0].length;
    let depth = 1;
    let i = start;
    for (; i < css.length && depth > 0; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") depth--;
    }
    return css.slice(start, i - 1);
  });
}

// Selector targets a button: the element itself, or a class ending in -btn, -button, -lead, -open or -back.
const buttonElement = /(?:^|[\s>+~,(])button(?![\w-])/;
const buttonClass = /\.[\w-]*(?:-btn|-button|-lead|-open|-back)(?![\w-])/;
// Drawn under 44 on purpose, with a 48 target from an ::after that the browser specs measure
// (layout-mcp-app.spec.ts, via effectiveTargetSize): the compact button and the chip are 40, the row menu's ×, the
// inline card's link row and the journal card's linked-contact chip are listed by name, never by pattern.
const compactTonal = /\.sk-btn--compact(?![\w-])|\.sk-chip(?![\w-])/;
const compactText = /\.work-agenda-menu-close(?![\w-])/;
// The approve group's "Läs allt" button is listed by name too: its ::after is 44 px by inset (approve-group.css).
const afterTargetButton =
  /\.work-compact-card\s*>\s*\.work-compact-action\.sk-btn--open(?![\w-])|\.journal-card-links\s+button\.journal-link-name(?![\w-])|\.sk-approve\s+button\.sk-approve__more(?![\w-])/;
// A row title and the Status ring have min-height 0 on purpose: their 48 target is the ::after over the row.
const rowTargetButton =
  /\.work-agenda-body\s*>\s*button(?![\w-])|\.work-card-head\s*>\s*button/;

// Selector applies to the inline mode: [data-mode="inline"] or a class with inline, card or summary in its name.
const inlineSelector =
  /\[data-mode="inline"\]|\.[\w-]*(?:inline|card|summary)[\w-]*/i;

// Minimum touch target: 2.75rem or 44px, or one of the touch tokens alone or with a length added on top.
function meetsTouchTarget(value: string): boolean {
  if (
    /^(?:var\(--sk-(?:tap(?:-lg)?|row-min)\)|calc\(var\(--sk-(?:tap(?:-lg)?|row-min)\) \+ [^)]*\)\)?)$/.test(
      value.trim(),
    )
  )
    return true;
  const match = /^(\d*\.?\d+)(rem|px)$/.exec(value.trim());
  if (!match) return false;
  const size = Number(match[1]);
  return match[2] === "rem" ? size >= 2.75 : size >= 44;
}

const isTokens = (file: CssFile) => file.rel === "mcp-apps/ui/tokens.css";

/** font and font-size declarations that give a size as a rem or px literal (a var() fallback too), outside tokens.css. */
function fontLiterals(sheets: CssFile[]): string[] {
  const violations: string[] = [];
  for (const file of sheets) {
    if (isTokens(file)) continue;
    for (const rule of cssRules(file.css))
      for (const { property, value } of declarationsOf(rule.body))
        if (
          (property === "font" || property === "font-size") &&
          /(?<![\w.-])\d*\.?\d+(?:rem|px)\b/.test(value)
        )
          violations.push(
            `${file.rel}:${rule.line} ${rule.selector} { ${property}: ${value.replace(/\s+/g, " ")} }`,
          );
  }
  return violations;
}

/** Reads of the host's --font-text-* or the retired --sk-text-* in the apps' stylesheets and views, outside tokens.css. */
function textTokenReads(): string[] {
  const reads: string[] = [];
  for (const dir of scannedDirs)
    for (const file of sourceFiles(
      path.join(featuresDir, dir),
      /\.(css|tsx?)$/,
    )) {
      const rel = path.relative(featuresDir, file).split(path.sep).join("/");
      if (rel === "mcp-apps/ui/tokens.css") continue;
      const text = readText(file);
      for (const match of text.matchAll(/var\(\s*(--(?:sk|font)-text-[\w-]+)/g))
        reads.push(`${rel}:${lineOf(text, match.index ?? 0)} ${match[1]}`);
    }
  return reads;
}

/** outline and outline-color values other than none, the ring, or Highlight inside @media (forced-colors: active). */
function outlineViolations(sheets: CssFile[]): string[] {
  const violations: string[] = [];
  for (const file of sheets)
    for (const rule of nestedCssRules(file.css)) {
      const forced = rule.within.some((prelude) =>
        /forced-colors\s*:\s*active/.test(prelude),
      );
      for (const { property, value } of declarationsOf(rule.body)) {
        if (property !== "outline" && property !== "outline-color") continue;
        const colour = value.replace(
          /^(?:\d*\.?\d+(?:px|rem)\s+)?solid\s+/,
          "",
        );
        const allowed =
          /^(?:none|0)$/.test(value) ||
          colour === "var(--sk-ring)" ||
          (forced && colour === "Highlight");
        if (!allowed)
          violations.push(
            `${file.rel}:${rule.line} ${rule.selector} { ${property}: ${value} }`,
          );
      }
    }
  return violations;
}

/** Rules with :hover in their selector that do not stand inside @media (hover: hover). */
function unguardedHover(sheets: CssFile[]): string[] {
  return sheets.flatMap((file) =>
    nestedCssRules(file.css)
      .filter(
        (rule) =>
          /:hover\b/.test(rule.selector) &&
          !rule.within.some((prelude) =>
            /@media\b.*\(\s*hover\s*:\s*hover\s*\)/.test(prelude),
          ),
      )
      .map((rule) => `${file.rel}:${rule.line} ${rule.selector}`),
  );
}

describe("stylesheets leave light or dark to the host", () => {
  it("scans the expected stylesheets", () => {
    const names = files.map((file) => file.rel);
    for (const expected of [
      "mcp-apps/ui/tokens.css",
      "mcp-apps/ui/states.css",
      "work-app/shell/work.css",
      "work-app/tasks/task-detail.css",
      "work-app/inline/inline-summary.css",
      "journal-app/journal.css",
      "shopping-app/shopping.css",
      "control-app/control.css",
    ])
      expect(names).toContain(expected);
  });

  it("no stylesheet uses a prefers-color-scheme media query", () => {
    const hits = files.flatMap((file) =>
      [...file.css.matchAll(/@media\s*\(\s*prefers-color-scheme/g)].map(
        (match) => `${file.rel}:${lineOf(file.css, match.index ?? 0)}`,
      ),
    );
    expect(hits).toEqual([]);
  });

  it("a fixed hex colour appears only inside var(...) or light-dark(...)", () => {
    const violations = files
      .map((file) => ({ file: file.rel, hex: bareHexColours(file.css) }))
      .filter(({ hex }) => hex.length > 0)
      .map(({ file, hex }) => `${file}: ${hex.join(", ")}`);
    expect(violations).toEqual([]);
  });

  it("finds a bare hex colour outside var() or light-dark()", () => {
    expect(bareHexColours("color: #b42318;")).toEqual(["#b42318"]);
    expect(bareHexColours("color: var(--x, #b42318);")).toEqual([]);
    expect(bareHexColours("color: light-dark(#ffffff, #1c1c1e);")).toEqual([]);
    expect(
      bareHexColours("color-mix(in oklab, var(--x, #fff) 14%, #000)"),
    ).toEqual(["#000"]);
  });
});

describe("stylesheet rules", () => {
  it("every --sk-* read in a stylesheet is defined in tokens.css or in that same stylesheet", () => {
    const tokens = files.find((file) => file.rel === "mcp-apps/ui/tokens.css");
    expect(tokens).toBeDefined();
    const shared = customPropertyDeclarations(tokens?.css ?? "");
    const violations: string[] = [];
    for (const file of ruleFiles) {
      // A component may declare its own tokens (for example --sk-cb-* in counts-bar.css), but only in the stylesheet
      // that reads them, so no file depends on another file's local token.
      const local = customPropertyDeclarations(file.css);
      for (const name of customPropertyUses(file.css)) {
        if (!shared.has(name) && !local.has(name))
          violations.push(`${file.rel} reads ${name}, which is not defined`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("every file with transition or animation has a prefers-reduced-motion: reduce block that turns it off", () => {
    const violations: string[] = [];
    for (const file of ruleFiles) {
      const motion = ["transition", "animation"].filter((property) =>
        new RegExp(`(?<![\\w-])${property}\\s*:`).test(file.css),
      );
      if (motion.length === 0) continue;
      const blocks = reducedMotionBodies(file.css);
      if (blocks.length === 0) {
        violations.push(
          `${file.rel} uses ${motion.join("/")} without @media (prefers-reduced-motion: reduce)`,
        );
        continue;
      }
      for (const property of motion) {
        const off = blocks.some((body) =>
          cssRules(body).some((rule) =>
            declarationsOf(rule.body).some(
              (declaration) =>
                declaration.property === property &&
                declaration.value === "none",
            ),
          ),
        );
        if (!off)
          violations.push(
            `${file.rel}: reduced-motion block does not set ${property}: none`,
          );
      }
    }
    expect(violations).toEqual([]);
  });

  it("a size in font or font-size is a type-scale role: no rem or px literal outside tokens.css", () => {
    expect(fontLiterals(files)).toEqual([]);
  });

  it("finds a rem or px literal in font and font-size, also inside a var() fallback", () => {
    const sheet = (css: string) => [{ rel: "x.css", raw: css, css }];
    expect(fontLiterals(sheet(".a { font-size: 0.9rem; }"))).toHaveLength(1);
    expect(
      fontLiterals(sheet(".a { font: 600 18px / 24px var(--sk-font); }")),
    ).toHaveLength(1);
    expect(
      fontLiterals(
        sheet(".a { font-size: var(--font-text-sm-size, 0.85rem); }"),
      ),
    ).toHaveLength(1);
    expect(
      fontLiterals(
        sheet(
          ".a { font: var(--sk-type-row); } .b { font-size: var(--sk-type-meta-size); } .c { font-size: 1em; }",
        ),
      ),
    ).toEqual([]);
  });

  it("the host's --font-text-* and the retired --sk-text-* are read only in tokens.css, and tokens.css no longer defines --sk-text-*", () => {
    expect(textTokenReads()).toEqual([]);
    expect(readCss("mcp-apps/ui/tokens.css")).not.toMatch(/--sk-text-/);
  });

  it("an outline is none, the one ring (--sk-ring) or, under forced colours, Highlight", () => {
    expect(outlineViolations(files)).toEqual([]);
  });

  it("finds an outline that is not the ring", () => {
    const sheet = (css: string) => [{ rel: "x.css", raw: css, css }];
    expect(
      outlineViolations(
        sheet(".a:focus-visible { outline: 2px solid var(--sk-fg); }"),
      ),
    ).toHaveLength(1);
    expect(
      outlineViolations(
        sheet(".a { outline: 2px solid var(--sk-ring, currentColor); }"),
      ),
    ).toHaveLength(1);
    expect(
      outlineViolations(sheet(".a { outline: 2px solid Highlight; }")),
    ).toHaveLength(1);
    expect(
      outlineViolations(
        sheet(
          ".a { outline: none; } .b { outline: 2px solid var(--sk-ring); outline-offset: -2px; } @media (forced-colors: active) { .c { outline: 2px solid Highlight; } }",
        ),
      ),
    ).toEqual([]);
  });

  it("a :hover rule stands inside @media (hover: hover)", () => {
    expect(unguardedHover(files)).toEqual([]);
  });

  it("finds a :hover outside @media (hover: hover)", () => {
    const sheet = (css: string) => [{ rel: "x.css", raw: css, css }];
    expect(unguardedHover(sheet(".a:hover { color: red; }"))).toHaveLength(1);
    expect(
      unguardedHover(
        sheet(
          "@media (min-width: 1px) { .a:is(:hover, :focus) { color: red; } }",
        ),
      ),
    ).toHaveLength(1);
    expect(
      unguardedHover(
        sheet(
          "@media (hover: hover) { :root:not([x]) .a:hover::before { color: red; } } .b:focus-visible { color: red; }",
        ),
      ),
    ).toEqual([]);
  });

  it("button rules with min-height reach 2.75rem or 44px", () => {
    const violations: string[] = [];
    for (const file of ruleFiles) {
      for (const rule of cssRules(file.css)) {
        const selectors = rule.selector.split(",").map((part) => part.trim());
        const isButton = selectors.some(
          (part) => buttonElement.test(part) || buttonClass.test(part),
        );
        if (!isButton) continue;
        if (
          selectors.some(
            (part) =>
              compactTonal.test(part) ||
              compactText.test(part) ||
              afterTargetButton.test(part),
          )
        )
          continue;
        for (const declaration of declarationsOf(rule.body)) {
          if (declaration.property !== "min-height") continue;
          if (declaration.value === "0" && rowTargetButton.test(rule.selector))
            continue;
          if (!meetsTouchTarget(declaration.value))
            violations.push(
              `${file.rel}:${rule.line} ${rule.selector} min-height: ${declaration.value}`,
            );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("inline-mode rules never scroll on the y axis", () => {
    const violations: string[] = [];
    for (const file of ruleFiles) {
      for (const rule of cssRules(file.css)) {
        if (!inlineSelector.test(rule.selector)) continue;
        for (const declaration of declarationsOf(rule.body)) {
          if (
            !["overflow", "overflow-y", "overflow-block"].includes(
              declaration.property,
            )
          )
            continue;
          if (/\b(?:auto|scroll)\b/.test(declaration.value))
            violations.push(
              `${file.rel}:${rule.line} ${rule.selector} { ${declaration.property}: ${declaration.value} }`,
            );
        }
      }
    }
    expect(violations).toEqual([]);
  });
});

describe("the design tokens", () => {
  const tokens = readCss("mcp-apps/ui/tokens.css").replace(/\s+/g, " ");
  const names = [...tokens.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)].map(
    (match) => match[1] ?? "",
  );

  it("defines the eight accent lines and no other accent token", () => {
    expect(
      names.filter((name) => name.startsWith("--sk-accent-")).sort(),
    ).toEqual(
      ["slate", "blue", "teal", "green", "amber", "orange", "rose", "violet"]
        .map((accent) => `--sk-accent-${accent}-line`)
        .sort(),
    );
  });

  it("gives each status a line, a background and a text colour that read a host colour variable first", () => {
    for (const status of ["success", "warning", "danger"])
      for (const part of ["line", "bg", "fg"]) {
        const declaration = new RegExp(
          `--sk-${status}-${part}:\\s*var\\(\\s*--color-[a-z-]+,\\s*light-dark\\(`,
        );
        expect(tokens, `--sk-${status}-${part}`).toMatch(declaration);
      }
  });

  it("the progress bar reads host text colours first", () => {
    const progress = readCss("mcp-apps/ui/progress.css").replace(/\s+/g, " ");
    expect(progress).toMatch(/var\(\s*--color-text-secondary,\s*light-dark\(/);
    // One colour for every progress bar since 2026-11-20 (helhet rule 8): the text colour, which reads the host's
    // --color-text-primary first (tokens.css); blue is the focus ring's alone.
    expect(progress).toMatch(/var\(\s*--sk-fg,\s*light-dark\(/);
    expect(tokens).toMatch(/--sk-fg:\s*var\(\s*--color-text-primary/);
  });

  it("has no tonal tokens", () => {
    expect(tokens).not.toMatch(/tonal/);
  });
});

describe("retired design", () => {
  it("the tonal button level is gone: no .sk-btn--tonal, .work-text-btn or .control-action and no tonal tokens in any stylesheet or view", () => {
    const stale = [
      /\.sk-btn--tonal/,
      /\.work-text-btn/,
      /\.control-action(?![\w-])/,
      /--sk-tonal-bg/,
      /--sk-tonal-panel/,
      /--sk-border-on-tonal/,
    ];
    const violations: string[] = [];
    for (const file of sourceFiles(srcDir, /\.(tsx?|css)$/)) {
      const text = readText(file);
      for (const pattern of stale)
        if (pattern.test(text))
          violations.push(`${path.relative(srcDir, file)} ${pattern}`);
    }
    expect(violations).toEqual([]);
  });

  it("a selected state is drawn from the 2 px contour token, never as a bare 1 px ring in the selected line", () => {
    const users = files.filter((file) =>
      file.css.includes("var(--sk-selected-width"),
    );
    expect(users.map((file) => file.rel)).toEqual(
      expect.arrayContaining([
        "mcp-apps/ui/family.css",
        "mcp-apps/ui/segmented.css",
      ]),
    );
    const oneOnly = files.filter((file) =>
      /inset 0 0 0 1px var\(--sk-selected-line/.test(file.css),
    );
    expect(oneOnly.map((file) => file.rel)).toEqual([]);
  });
});

describe("component stylesheets", () => {
  const rules = (rel: string) => cssRules(readCss(rel));
  const declared = (rel: string) =>
    rules(rel).flatMap((rule) => declarationsOf(rule.body));

  it("the frame reads its width through container queries, with no width media query and no url()", () => {
    const css = readCss("mcp-apps/ui/layout.css");
    expect(css).not.toMatch(/@media/);
    expect(css).not.toContain("url(");
    expect(css).toMatch(/@container\s+sk-frame/);
  });

  it("the skeleton is the waiting placeholder's blocks: states.css animates nothing of its own", () => {
    expect(readCss("mcp-apps/ui/states.css")).not.toContain(
      "sk-skeleton-pulse",
    );
  });

  it("the segmented control never cuts a label, scrolls sideways or draws a focus ring of its own", () => {
    const properties = declared("mcp-apps/ui/segmented.css");
    for (const forbidden of [
      "text-overflow",
      "line-clamp",
      "-webkit-line-clamp",
      "outline",
    ])
      expect(
        properties.filter(({ property }) => property === forbidden),
        forbidden,
      ).toEqual([]);
    expect(
      properties.filter(
        ({ property, value }) => property === "overflow-x" && value === "auto",
      ),
    ).toEqual([]);
    // Host tokens first, each with a fallback.
    expect(readCss("mcp-apps/ui/segmented.css")).toMatch(
      /--sk-seg-fg:\s*var\(--color-text-primary, light-dark\(/,
    );
  });

  it("the counts bar is static and wraps: no motion, no sideways scroll, no nowrap", () => {
    const properties = declared("mcp-apps/ui/counts-bar.css");
    expect(
      properties.filter(({ property }) =>
        /^(transition|animation|overflow-x)/.test(property),
      ),
    ).toEqual([]);
    expect(
      properties.filter(
        ({ property, value }) =>
          property === "white-space" && value === "nowrap",
      ),
    ).toEqual([]);
  });

  it("the counts bar gives each status one colour and one meaning: neutral is ink on page, in progress is ink, blocked is a hatch, none is red or the host's info colour", () => {
    const css = readCss("mcp-apps/ui/counts-bar.css");
    const tokens = Object.fromEntries(
      declared("mcp-apps/ui/counts-bar.css").map(({ property, value }) => [
        property,
        value.replace(/\s+/g, " "),
      ]),
    );
    expect(tokens["--sk-cb-neutral"]).toMatch(
      /^color-mix\(in srgb, var\(--sk-fg\) \d+%, var\(--sk-bg\)\)$/,
    );
    expect(tokens["--sk-cb-info"]).toBe("var(--sk-fg)");
    expect(tokens["--sk-cb-hatch"]).toMatch(
      /^repeating-linear-gradient\(.*var\(--sk-fg\).*var\(--sk-surface\)/,
    );
    expect(Object.keys(tokens)).not.toContain("--sk-cb-warning");
    expect(css).not.toMatch(
      /--sk-overdue-fg|--color-text-info|--color-text-warning/,
    );
    expect(css).toMatch(/var\(--color-text-primary, light-dark\(/);
  });
});

describe("retired rules stay out", () => {
  const selectors = (rel: string) =>
    cssRules(readCss(rel))
      .map((rule) => rule.selector)
      .join("\n");

  it("the old fold and action-row rules are gone from the room sheets", () => {
    expect(selectors("work-app/shell/work.css")).not.toContain(
      ".work-board-fold",
    );
    expect(selectors("shopping-app/shopping.css")).not.toContain(
      ".shopping-bought-toggle",
    );
    expect(selectors("shopping-app/shopping.css")).not.toContain(
      ".shopping-purchased > summary",
    );
    expect(selectors("work-app/contacts/contacts.css")).not.toContain(
      ".work-contact-ways-value",
    );
    expect(selectors("work-app/contacts/contacts.css")).not.toContain(
      ".work-contact-ways > button",
    );
    expect(
      selectors("work-app/tasks/task-detail.css").split("\n"),
    ).not.toContain(".sidekick-work .work-add-row");
  });

  it("the task view has no status-segment rule, the shell no undo-bottom variable and the inline card no notice layout of its own", () => {
    expect(selectors("work-app/tasks/task-detail.css")).not.toContain(
      "work-task-status",
    );
    expect(readCss("work-app/shell/work-shell.css")).not.toContain(
      "--work-undo-bottom",
    );
    expect(readCss("work-app/inline/inline-summary.css")).not.toContain(
      "work-compact-notice",
    );
  });

  it("the Work shell has no detail column, no .sk-wide grid and no segmented badge", () => {
    const all = files.map((file) => file.css).join("\n");
    expect(all).not.toContain(".sk-wide");
    expect(all).not.toContain("data-detail");
    expect(all).not.toContain(".sk-shell-back");
    expect(all).not.toContain("sk-segmented__badge");
    expect(all).not.toContain("sk-segmented__option--badged");
  });

  it("the row menu's panel edge comes from the secondary button's --sk-border, and --sk-panel-line is gone", () => {
    const agenda = readCss("work-app/agenda/agenda.css");
    const tokens = readCss("mcp-apps/ui/tokens.css");
    expect(agenda).not.toContain("--sk-panel-line");
    expect(tokens).not.toContain("--sk-panel-line");
    expect(agenda.replace(/\s+/g, " ")).toContain(
      "inset 0 0 0 var(--sk-hairline) var(--sk-border)",
    );
  });
});
