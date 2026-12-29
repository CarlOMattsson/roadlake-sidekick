import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
  deliverToolResult,
  effectiveTargetSize,
  openSimulatedApp,
  readBuiltApp,
  setHostContext,
  settled,
  waitForAppInitialized,
} from "./mcp-host-fixture";
import { entry, journalDay, ok } from "./sidekick-domain-fixtures";

// The compact previews of a Journal day (entry-row.tsx): a summary under a short title is in sight, one under a long
// title is folded and read word for word with one press, and one that only repeats its title is not offered. Simulated
// host in headless Chromium, not a real Claude or Android host. PREVIEW_SHOTS=<dir> writes the pictures.

const SHOTS = process.env.PREVIEW_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const TEXTS = {
  sv: {
    fold: "Sammanfattning",
    own: "Din text",
    repeated: [
      "Morgonpromenad vid sjön och planering av veckans viktigaste uppgifter",
      "Gick en runda vid sjön och gick igenom veckans uppgifter.",
    ],
    distinct: ["Samtal med Anna", "Offerten ska vara hos henne före fredag."],
    differs: [
      "Mötet med styrelsen om lokalen är flyttat till torsdag 12 november",
      "Mötet med styrelsen om lokalen är inte flyttat till torsdag 12 november, utan till tisdag 17 november.",
    ],
    duplicate:
      "Handlade färg och penslar till staketet och målade halva norra sidan",
    empty:
      "Ringde rörmokaren om läckan under diskbänken i köket på övervåningen",
  },
  en: {
    fold: "Summary",
    own: "Your text",
    repeated: [
      "Morning walk by the lake and planning the most important tasks of the week",
      "Took a walk by the lake and went through the tasks of the week.",
    ],
    distinct: ["Call with Anna", "She needs the quote before Friday."],
    differs: [
      "The board meeting about the premises is moved to Thursday 12 November",
      "The board meeting about the premises is not moved to Thursday 12 November, but to Tuesday 17 November.",
    ],
    duplicate:
      "Bought paint and brushes for the fence and painted half the north side",
    empty:
      "Called the plumber about the leak under the sink in the upstairs kitchen",
  },
} as const;

for (const locale of ["sv", "en"] as const) {
  test(`a day's previews add to their titles and never repeat them (${locale}, 320 and 390 px, light and dark, 200 % text)`, async ({
    page,
  }) => {
    // Five frames and two accessibility scans in one load.
    test.setTimeout(60_000);
    const t = TEXTS[locale];
    const note = (
      n: number,
      title: string,
      summary: string | null,
      more = {},
    ) => ({
      ...entry,
      id: `019f0000-0000-7000-8000-0000000004${n}0`,
      occurred_at: `2026-10-24T0${n}:15:00Z`,
      title,
      summary,
      links: [],
      contact_ids: [],
      task_ids: [],
      ...more,
    });
    const day = {
      ...journalDay,
      entries: [
        note(1, t.repeated[0], t.repeated[1]),
        note(2, t.distinct[0], t.distinct[1]),
        note(3, t.differs[0], t.differs[1], { summary_by: "you" }),
        note(4, t.duplicate, `${t.duplicate}.`),
        note(5, t.empty, null),
      ],
    };
    await page.clock.setFixedTime(new Date("2026-10-24T12:00:00Z"));
    const { app, failures } = await openSimulatedApp(page, {
      resource: readBuiltApp("journal", locale),
      width: 390,
      height: 1000,
      hostContext: {
        locale,
        theme: "light",
        displayMode: "fullscreen",
        availableDisplayModes: ["inline", "fullscreen"],
      },
      replies: {
        get_journal_day: ok(day),
        get_journal_entry: ok({ entry: day.entries[0] }),
      },
    });
    await waitForAppInitialized(page);
    await deliverToolResult(page, day);
    await settled(app);

    const rows = app.locator(".journal-entry-row");
    await expect(rows).toHaveCount(5);
    const foldOf = (n: number) => rows.nth(n).locator(".sk-fold");
    // At rest: the long titles with a summary are title, time and a fold; the short one has its summary in sight.
    await expect(foldOf(0)).toHaveAttribute("aria-expanded", "false");
    await expect(foldOf(0)).toHaveText(t.fold);
    await expect(foldOf(2)).toHaveText(t.own);
    await expect(app.getByText(t.repeated[1], { exact: true })).toHaveCount(0);
    await expect(app.getByText(t.distinct[1], { exact: true })).toBeVisible();
    // Nothing more to read: no fold to press.
    for (const n of [1, 3, 4]) await expect(foldOf(n)).toHaveCount(0);

    // The day's count stands beside its dot, inside the day's cell.
    const marker = await app
      .locator(".sk-day-strip-count")
      .evaluate((count) => {
        const dot = count.previousElementSibling!.getBoundingClientRect();
        const cell = count.closest("button")!.getBoundingClientRect();
        const at = count.getBoundingClientRect();
        const number = count
          .closest("button")!
          .querySelector(".sk-day-strip-number")!
          .getBoundingClientRect();
        // The digits are drawn about 0.72 of the type size high, on the middle of the line.
        const digits =
          0.72 * Number.parseFloat(getComputedStyle(count).fontSize);
        const middle = (at.top + at.bottom) / 2;
        return {
          under: middle - digits / 2 - number.bottom,
          apart: at.left - dot.right,
          over: Math.max(at.bottom, dot.bottom) - cell.bottom,
        };
      });
    expect(marker.apart).toBeLessThanOrEqual(8);
    expect(marker.over).toBeLessThanOrEqual(0);
    expect(marker.under).toBeGreaterThanOrEqual(0);

    // One key press reads the detail that differs, word for word, and the focus stays where it was pressed.
    const differs = app.getByText(t.differs[1], { exact: true });
    const fold = app.getByRole("button", {
      name: `${t.own}: ${t.differs[0]}`,
      exact: true,
    });
    await fold.focus();
    await page.keyboard.press("Enter");
    await expect(differs).toBeVisible();
    await expect(fold).toBeFocused();
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Space");
    await expect(differs).toHaveCount(0);
    await expect(fold).toBeFocused();
    // One tap does the same, and does not open the entry.
    await fold.click();
    await expect(differs).toBeVisible();
    await expect(rows).toHaveCount(5);

    for (const [width, theme, text] of [
      [390, "light", 100],
      [390, "dark", 100],
      [320, "dark", 100],
      [320, "light", 100],
      [320, "light", 200],
    ] as const) {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme: theme });
      await page.locator("iframe").evaluate((frame, w) => {
        frame.style.width = `${w}px`;
      }, width);
      await setHostContext(page, { theme });
      await app.locator("html").evaluate((root, size) => {
        root.style.fontSize = `${size}%`;
      }, text);
      await settled(app);
      const at = `${width} px, ${theme}, ${text} %`;
      // Nothing in the list reaches past its row, and no title or unfolded summary is cut.
      const outside = await rows.evaluateAll((items) =>
        items.flatMap((row) =>
          [...row.querySelectorAll<HTMLElement>("*")]
            .filter(
              (el) =>
                // The fold's press area reaches 8 past the row, as the row's tone does; what it draws does not.
                (!el.matches(".sk-fold") &&
                  el.getBoundingClientRect().right >
                    row.getBoundingClientRect().right + 1) ||
                (el.matches(".sk-row-primary, .journal-entry-row > p") &&
                  el.scrollHeight > el.clientHeight + 1),
            )
            .map((el) => el.className),
        ),
      );
      expect(outside, at).toEqual([]);
      const sideways = await app
        .locator("html")
        .evaluate((root) => root.scrollWidth - window.innerWidth);
      expect(sideways, at).toBeLessThanOrEqual(0);
      // The fold's ⌄ ends on the content edge, under the row's ›.
      const edges = await rows.nth(0).evaluate((li) => ({
        fold: li.querySelector(".sk-fold svg")!.getBoundingClientRect().right,
        row: li.getBoundingClientRect().right,
      }));
      expect(Math.abs(edges.fold - edges.row), at).toBeLessThanOrEqual(1);
      const target = await effectiveTargetSize(fold);
      expect(target!.height, at).toBeGreaterThanOrEqual(44);
      if (SHOTS)
        await page.screenshot({
          path: `${SHOTS}/previews-${locale}-${width}-${theme}-${text}.png`,
        });
      if (text === 100 && width === 390) {
        // The simulated host paints no page behind the transparent app; paint the host's surface, as the axe spec does.
        await app.locator("html").evaluate((root, dark) => {
          root.style.backgroundColor = dark ? "#1c1c1e" : "#ffffff";
        }, theme === "dark");
        const found = await new AxeBuilder({ page })
          .include("iframe")
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze();
        expect(
          found.violations.map((one) => one.id),
          at,
        ).toEqual([]);
        await app.locator("html").evaluate((root) => {
          root.style.backgroundColor = "";
        });
      }
    }
    expect(failures).toEqual([]);
  });
}
