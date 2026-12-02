import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { StartRoom } from "@/features/start-app/room";
import {
  emptyBoard,
  fullBoard,
  partBoard,
  startPart,
} from "../../e2e/priorities-fixtures";
import { fullStart, quietStart } from "../../e2e/start-home-fixtures";

function transportOf(
  start: unknown,
  offered?: (name: string) => boolean,
): RoomTransport {
  return {
    call: vi.fn((name: string) =>
      Promise.resolve().then(() => {
        if (name === "get_start") return start;
        if (name === "list_suggestions")
          return { groups: [], items: [], hidden: 0 };
        throw new Error(`no answer for ${name}`);
      }),
    ),
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn(() => Promise.resolve()),
    ...(offered ? { supportsTool: offered } : {}),
  } as unknown as RoomTransport;
}

function setLocale(locale: "sv" | "en") {
  const meta = document.createElement("meta");
  meta.name = "sidekick-app-locale";
  meta.content = locale;
  document.head.append(meta);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-23T08:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  document.head
    .querySelectorAll('meta[name="sidekick-app-locale"]')
    .forEach((meta) => meta.remove());
});

function home(start: unknown, offered?: (name: string) => boolean) {
  const onNavigate = vi.fn();
  render(
    <StartRoom
      mode="full"
      initial={start}
      transport={transportOf(start, offered)}
      onNavigate={onNavigate}
    />,
  );
  return onNavigate;
}

describe("Start's priorities line", () => {
  it("names Viktigast on one line under the insight and opens the card", () => {
    const onNavigate = home({ ...fullStart, priorities: startPart(fullBoard) });
    const line = screen.getByRole("button", {
      name: "Viktigast nu: Avsluta uppsatsen · Familjemiddagar varje söndag · Morgonlöpning tre dagar i veckan. Öppna Prioriteringar",
    });
    // Right after the insight, before the rest of the page.
    const insight = document.querySelector(".start-home-insight");
    expect(insight?.nextElementSibling).toBe(line);
    fireEvent.click(line);
    expect(onNavigate).toHaveBeenCalledWith({
      room: "start",
      view: "priorities",
      label: "Prioriteringar",
    });
  });

  it("asks what matters most when nothing stands under Viktigast", () => {
    home({
      ...quietStart,
      priorities: startPart({ ...emptyBoard, important: partBoard.important }),
    });
    expect(
      screen.getByRole("button", { name: "Säg vad som är viktigast just nu" }),
    ).toBeTruthy();
  });

  it("is in English where the app is", () => {
    setLocale("en");
    home({ ...quietStart, priorities: startPart(partBoard) });
    expect(
      screen.getByRole("button", {
        name: "Most important now: Avsluta uppsatsen · Familjemiddagar varje söndag. Open Priorities",
      }),
    ).toBeTruthy();
  });

  it("draws nothing when get_start sent no priorities part (no priorities:read)", () => {
    home({ ...fullStart });
    expect(screen.queryByRole("button", { name: /^Viktigast nu/ })).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Säg vad som är viktigast just nu",
      }),
    ).toBeNull();
  });

  it("draws nothing where the host has no get_priorities", () => {
    home(
      { ...fullStart, priorities: startPart(fullBoard) },
      (name) => name !== "get_priorities",
    );
    expect(screen.queryByRole("button", { name: /^Viktigast nu/ })).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Säg vad som är viktigast just nu",
      }),
    ).toBeNull();
  });
});
