import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import type { HostFeatures } from "@/features/mcp-apps/bridge";
import type { NavEntry } from "@/features/mcp-apps/nav-state";
import { neutralCopyShown } from "@/features/mcp-apps/neutral-copy";
import { ROOM_IDS } from "@/features/mcp-apps/router";
import {
  SidekickShell,
  type RoomRegistry,
} from "@/features/mcp-apps/sidekick-shell";
import {
  sidekickShellLabelsEn,
  sidekickShellLabelsSv,
} from "@/features/mcp-apps/sidekick-shell-labels";

const HOST: HostFeatures = {
  serverTools: true,
  message: true,
  openLinks: true,
};
const rooms = Object.fromEntries(
  ROOM_IDS.map((room) => [room, () => <div data-testid={`room-${room}`} />]),
) as unknown as RoomRegistry;
const start: NavEntry = { room: "work", view: "agenda" };

function declare(content?: string) {
  document.head
    .querySelectorAll('meta[name="sidekick-neutral-copy"]')
    .forEach((meta) => meta.remove());
  if (content === undefined) return;
  const meta = document.createElement("meta");
  meta.name = "sidekick-neutral-copy";
  meta.content = content;
  document.head.append(meta);
}

function shell(locale: AppLocale) {
  return render(
    <SidekickShell
      locale={locale}
      rooms={rooms}
      start={start}
      full
      features={HOST}
      onModelContext={vi.fn()}
      onSendMessage={vi.fn().mockResolvedValue(true)}
    />,
  );
}

afterEach(() => {
  cleanup();
  declare();
});

describe("the neutral-copy line", () => {
  it("reads the document meta, off by default", () => {
    expect(neutralCopyShown()).toBe(false);
    declare("off");
    expect(neutralCopyShown()).toBe(false);
    declare("on");
    expect(neutralCopyShown()).toBe(true);
  });

  it("is not drawn without the meta", () => {
    shell("sv");
    expect(screen.queryByText(sidekickShellLabelsSv.neutralCopy)).toBeNull();
  });

  it("says in Swedish what is switched off on a test copy", () => {
    declare("on");
    shell("sv");
    expect(
      screen.getByText(
        "Provkopia: push, AI-körningar, minne och backup är avstängda.",
      ),
    ).toBeTruthy();
  });

  it("says it in English too", () => {
    declare("on");
    shell("en");
    expect(screen.getByText(sidekickShellLabelsEn.neutralCopy)).toBeTruthy();
  });
});
