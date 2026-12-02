import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RoomTransport } from "@/features/mcp-apps/room-types";
import type { StartHome } from "@/features/start-app/home/model";
import { StartRoom } from "@/features/start-app/room";
import { fullStart } from "../../e2e/start-home-fixtures";

/*
 * The top-priority mark on the Start room's rows of today (issue #62). get_start's `today.items` carry no
 * `priority_tier` in the generated contract yet, so the row type takes it as an optional field; the mark is drawn when
 * the server sends "top" and nowhere else. A simulated host only.
 */

afterEach(() => {
  document.head
    .querySelectorAll('meta[name="sidekick-app-locale"]')
    .forEach((meta) => meta.remove());
});

function withTier(tier: unknown): StartHome {
  const today = fullStart.today;
  if (!today) throw new Error("the fixture has a today part");
  const [first, ...rest] = today.items;
  return {
    ...fullStart,
    today: { ...today, items: [{ ...first, priority_tier: tier }, ...rest] },
  } as StartHome;
}

function renderStart(start: StartHome, locale: "sv" | "en") {
  const meta = document.createElement("meta");
  meta.name = "sidekick-app-locale";
  meta.content = locale;
  document.head.append(meta);
  const transport = {
    call: vi.fn(() => Promise.resolve(start)),
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn(() => Promise.resolve()),
  } as unknown as RoomTransport;
  render(
    <StartRoom
      mode="full"
      transport={transport}
      onNavigate={vi.fn()}
      sendMessage={vi.fn(() => Promise.resolve(true))}
    />,
  );
}

describe("a row of today on Start", () => {
  it.each([
    ["sv", "Viktigast"],
    ["en", "Top"],
  ] as const)("is marked when its tier is top (%s)", async (locale, word) => {
    renderStart(withTier("top"), locale);
    const mark = await screen.findByText(word);
    expect(document.querySelectorAll(".sk-prio-mark")).toHaveLength(1);
    expect(
      mark.closest(".sk-prio-mark")?.querySelector(".sk-prio-mark__dot"),
    ).not.toBeNull();
    // The mark sits in the row's title, before the text.
    const title = mark.closest(".sk-row-primary");
    expect(title?.textContent).toBe(`${word}Boka tid hos tandläkaren`);
  });

  it.each([["important"], ["not_now"], [null], [undefined]])(
    "is not marked for tier %s",
    async (tier) => {
      renderStart(withTier(tier), "sv");
      expect(await screen.findByText("Boka tid hos tandläkaren")).toBeTruthy();
      expect(document.querySelector(".sk-prio-mark")).toBeNull();
    },
  );
});
