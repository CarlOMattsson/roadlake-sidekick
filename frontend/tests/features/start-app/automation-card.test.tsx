import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RoomTransport } from "@/features/mcp-apps/room-types";
import {
  automationsEn,
  automationsSv,
} from "@/features/start-app/automations/labels";
import { factsOf } from "@/features/start-app/automations/model";
import { StartRoom } from "@/features/start-app/room";
import {
  evening,
  invoices,
  morning,
  report,
} from "../../e2e/automations-fixtures";

// The automation's card in the conversation. The rule under test: Godkänn is offered only where all that the approval
// covers can be read, so the card leads to the full view.

type Automation = typeof evening;

function openCard(
  record: Automation,
  fullscreenAvailable = true,
  answer: () => Promise<string> = () => Promise.resolve("fullscreen"),
) {
  const call = vi.fn((name: string) =>
    name === "get_automation_report"
      ? Promise.resolve(report)
      : Promise.reject(new Error(`no answer for ${name}`)),
  );
  const onModeGranted = vi.fn();
  render(
    <StartRoom
      mode="inline"
      view="automation"
      transport={
        {
          call,
          requestDisplayMode: vi.fn(answer),
          updateModelContext: vi.fn(() => Promise.resolve()),
        } as unknown as RoomTransport
      }
      initial={{ automation: record }}
      fullscreenAvailable={fullscreenAvailable}
      onModeGranted={fullscreenAvailable ? onModeGranted : undefined}
    />,
  );
  return { call, onModeGranted };
}

const text = () => document.body.textContent ?? "";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("an automation's card in the conversation", () => {
  it.each([
    ["only proposes", evening],
    ["acts without asking", invoices],
  ])(
    "has no Godkänn for one that %s: it leads to the full view, where all of it can be read",
    async (_, record) => {
      const { call, onModeGranted } = openCard(record);
      expect(screen.queryByRole("button", { name: /^Godkänn/ })).toBeNull();
      fireEvent.click(
        screen.getByRole("button", { name: "Läs allt och godkänn" }),
      );
      await waitFor(() =>
        expect(onModeGranted).toHaveBeenCalledWith(
          "full",
          expect.objectContaining({
            room: "start",
            view: "automation",
            id: record.id,
          }),
        ),
      );
      expect(call).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["refuses", () => Promise.resolve("inline")],
    ["fails", () => Promise.reject(new Error("no"))],
  ])(
    "opens the full view in place when the host offered fullscreen and then %s it",
    async (_, answer) => {
      const { onModeGranted } = openCard(invoices, true, answer);
      fireEvent.click(
        screen.getByRole("button", { name: "Läs allt och godkänn" }),
      );
      await waitFor(() =>
        expect(onModeGranted).toHaveBeenCalledWith(
          "full",
          expect.objectContaining({ view: "automation", id: invoices.id }),
          { inPlace: true },
        ),
      );
      expect(onModeGranted).toHaveBeenCalledOnce();
    },
  );

  it("says what one that acts without asking may do, its limits and how to decide on each instead", () => {
    openCard(invoices);
    expect(
      screen.getByText(
        /Lägger in nya uppgifter utan att fråga när kontrollen är minst 95 % säker och inget har flaggats/,
      ),
    ).toBeInTheDocument();
    expect(text()).toContain("Högst 10 förslag och 0,50 USD per körning");
    expect(text()).toContain("10 per körning och 25 per dag");
    expect(text()).toContain("be Claude ändra det");
  });

  it("draws the whole detail, with the approval under all it covers, where no full view can be opened", () => {
    openCard(evening, false);
    const approve = screen.getByRole("button", { name: "Godkänn" });
    const instruction = screen.getByText(evening.instruction);
    expect(
      instruction.compareDocumentPosition(approve) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("is a short summary once approved, without a read of the runs", () => {
    const { call } = openCard(morning);
    expect(screen.getByText(/^Godkänd fre 20 nov/)).toBeInTheDocument();
    expect(text()).not.toContain(morning.instruction);
    expect(
      screen.getByRole("button", { name: "Öppna automationen" }),
    ).toBeInTheDocument();
    expect(call).not.toHaveBeenCalled();
  });
});

describe("what the approval covers is readable in the full view", () => {
  it("shows a long instruction whole while it waits for approval, and folds it once approved", () => {
    const instruction = "Läs mejlen och föreslå uppgifter. ".repeat(20).trim();
    const show = (record: Automation) =>
      render(
        <StartRoom
          mode="full"
          view="automation"
          transport={
            {
              call: () => new Promise(() => undefined),
              requestDisplayMode: vi.fn(),
              updateModelContext: vi.fn(),
            } as unknown as RoomTransport
          }
          initial={{ automation: record }}
        />,
      );
    const waiting = show({ ...evening, instruction });
    expect(screen.getByText(instruction)).not.toHaveAttribute("data-folded");
    expect(screen.queryByRole("button", { name: "Visa allt" })).toBeNull();
    waiting.unmount();
    show({ ...morning, instruction });
    expect(screen.getByText(instruction)).toHaveAttribute(
      "data-folded",
      "true",
    );
  });

  it.each([
    [automationsSv, "till och med 31 mars 2027", "90 % säkerhet", "25 per dag"],
    [automationsEn, "until 31 Mar 2027", "90 % sure", "25 a day"],
  ])(
    "names the last day, the group's limit and the daily limit (%#)",
    (t, until, group, daily) => {
      const facts = factsOf(
        {
          ...invoices,
          cadence: { ...invoices.cadence!, until: "2027-03-31" },
        },
        t,
      );
      const line = (key: string) => {
        const fact = facts.find((item) => item.key === key)!;
        return `${fact.value} ${fact.note ?? ""}`;
      };
      expect(line("schedule")).toContain(until);
      expect(line("handling")).toContain(group);
      expect(line("limits")).toContain(daily);
    },
  );
});
