import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { weekdayDay } from "@/features/communications-app/card-meta";
import { InlineCard } from "@/features/communications-app/inline-card";
import { rowLines, rowMeta } from "@/features/communications-app/queue-row";
import {
  communicationsEn,
  communicationsSv,
} from "@/features/communications-app/labels";
import type { Queue } from "@/features/communications-app/queue-state";
import type { ItemRow } from "@/features/communications-app/transport";
import { turnFields } from "../../helpers/communications-turn";

// The inline card (Fable's design 2.7): kicker, headline, up to three matters waiting on the owner, one line for the
// rest, and the open link. The coverage sentence appears only when nothing is open.

const NOW = new Date("2026-12-01T10:00:00Z");

function row(over: Partial<ItemRow> = {}): ItemRow {
  const made = {
    id: "m1",
    title: "Svara om offerten",
    account_label: null,
    has_note: false,
    attention: "needs_reply",
    responsibility: "me",
    state: "open",
    deferred_until: null,
    resolved_at: null,
    follow_up_on: null,
    contact_id: null,
    contact_name: null,
    project_id: null,
    project_title: null,
    task_id: null,
    task_title: null,
    last_checked_at: null,
    resolution: null,
    source_kind: "manual",
    context_count: 0,
    priority_tier: null,
    created_by: "assistant",
    version: 1,
    changed_at: "2026-12-01T09:00:00Z",
    created_at: "2026-12-01T08:00:00Z",
    draft: null,
    ...over,
  } as ItemRow;
  return { ...turnFields(made, "2026-12-01"), ...made };
}

function queue(items: ItemRow[], over: Partial<Queue["counts"]> = {}): Queue {
  const mine = items.filter((item) => item.turn === "me").length;
  return {
    items,
    counts: {
      open_total: items.length,
      open_by_attention: {
        needs_reply: 0,
        needs_decision: 0,
        needs_follow_up: 0,
        fyi: 0,
        unknown: 0,
      },
      open_by_responsibility: {
        me: mine,
        other: items.length - mine,
        shared: 0,
        unknown: 0,
      },
      follow_up_due: 0,
      drafts_ready: 0,
      deferred: 0,
      resolved: 0,
      waiting_on_me: mine,
      waiting_on_them: items.length - mine,
      ...over,
    },
    reviews: [],
    pollCursor: "c0",
    rest: null,
    filter: { states: ["open"] },
  };
}

afterEach(cleanup);

describe("InlineCard", () => {
  it("says what waits, lists the first three of Waiting on me, and links to the rest", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const items = [
      row({ id: "a", title: "Första", contact_name: "Anna Andersson" }),
      row({ id: "o", title: "Någon annans", responsibility: "other" }),
      row({ id: "b", title: "Andra", project_title: "Höstens upphandling" }),
      row({ id: "c", title: "Tredje" }),
      row({ id: "d", title: "Fjärde" }),
    ];
    render(
      <InlineCard
        labels={communicationsSv}
        queue={queue(items, { drafts_ready: 1 })}
        onOpen={onOpen}
      />,
    );
    const card = screen.getByRole("region", { name: "Kommunikation" });
    expect(
      within(card).getByRole("heading", { name: "4 väntar på dig" }),
    ).toBeInTheDocument();
    const list = within(card).getByRole("list", { name: "Ärenden" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((item) => item.textContent)).toEqual([
      "FörstaSvaraAnna Andersson",
      "AndraSvaraHöstens upphandling",
      "TredjeSvara",
    ]);
    // The rest, in one line; no coverage sentence while something is open.
    expect(within(card).getByText("1 väntar på andra")).toBeInTheDocument();
    expect(within(card).queryByText(/Sidekick läser ingen/)).toBeNull();
    expect(
      within(card).getByRole("button", { name: /Öppna Kommunikation/ }),
    ).toHaveTextContent("1 till");
    await user.click(within(rows[1]!).getByRole("button"));
    expect(onOpen).toHaveBeenCalledWith("b");
  });

  it("says the coverage only when nothing is open", () => {
    render(<InlineCard labels={communicationsSv} queue={queue([])} />);
    expect(
      screen.getByRole("heading", { name: "Inget väntar på dig." }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Sidekick läser ingen e-post/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("reads in English", () => {
    render(
      <InlineCard
        labels={communicationsEn}
        queue={queue([row({ attention: "needs_decision" })])}
        onOpen={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "1 waiting on you" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Decide")).toBeInTheDocument();
  });

  it("shows a skeleton before the queue is read", () => {
    render(<InlineCard labels={communicationsSv} queue={undefined} />);
    expect(screen.getByText(/^Kommunikation · /)).toBeInTheDocument();
  });
});

describe("card row meta", () => {
  /** The first row's parts, in the order they are drawn. */
  function partsOf(items: ItemRow[], labels = communicationsSv, ready = 0) {
    render(
      <InlineCard
        labels={labels}
        queue={queue(items, { drafts_ready: ready })}
        onOpen={vi.fn()}
      />,
    );
    const line = screen.getAllByRole("listitem")[0]!;
    return [...line.querySelectorAll(".sk-row-parts > *")].map(
      (part) => part.textContent,
    );
  }
  const toReview = {
    state: "ready_for_review",
    destination: {},
  } as ItemRow["draft"];

  it("leads with what the matter asks of the owner, before the person, the day and the project", () => {
    expect(
      partsOf(
        [
          row({
            draft: toReview,
            contact_name: "Anna Andersson",
            follow_up_on: "2099-12-18",
            project_title: "Höstens upphandling",
          }),
        ],
        communicationsSv,
        1,
      ),
    ).toEqual([
      "Svar att godkänna",
      "Anna Andersson",
      expect.stringMatching(/^tillbaka /),
      "Höstens upphandling",
    ]);
  });

  it("takes the server's order and words for what went wrong, and counts by the server's numbers", () => {
    const failed = {
      state: "failed",
      destination: {},
    } as unknown as ItemRow["draft"];
    render(
      <InlineCard
        labels={communicationsSv}
        queue={queue(
          [
            row({ id: "a", title: "Vanlig" }),
            row({ id: "b", title: "Trasig", draft: failed }),
          ],
          { waiting_on_me: 14, waiting_on_them: 6 },
        )}
        onOpen={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "14 väntar på dig" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent(
      /^TrasigSkickades inte/,
    );
    expect(screen.getByText("6 väntar på andra")).toBeInTheDocument();
  });

  it.each([
    [
      communicationsSv,
      "Svar att",
      "Godkänn igen: utkastet ändrades",
      "Godkänt, inte skickat",
    ],
    [
      communicationsEn,
      "Reply to",
      "Approve again: the draft changed",
      "Approved, not sent",
    ],
  ] as const)(
    "says a draft a change took the approval from is to be reviewed again, first on the queue's row (%#)",
    (labels, withdrawn, review, approved) => {
      const marked = {
        approval_withdrawn_at: "2026-12-01T09:40:00Z",
        approval_withdrawn_fields: ["recipients"],
      };
      const lost = row({
        draft: {
          state: "ready_for_review",
          destination: {},
          ...marked,
        } as ItemRow["draft"],
        contact_name: "Anna",
      });
      const { status, parts } = rowLines(lost, labels, NOW);
      expect(status).toMatchObject({ text: review, tone: "warning" });
      expect(parts).toEqual(["Anna"]);
      expect(rowMeta(lost, labels, NOW)).not.toContain(withdrawn);
      // Approved again, the server's mark is gone; one left on an approved row would not be said.
      const again = row({
        draft: {
          state: "approved",
          destination: {},
          ...marked,
        } as ItemRow["draft"],
      });
      expect(rowMeta(again, labels, NOW)).toContain(approved);
    },
  );

  it("writes a weekday and a short date without periods", () => {
    expect(weekdayDay("2026-12-01", "sv-SE")).toBe("tis 1 dec");
    expect(weekdayDay("2026-12-01", "en-GB")).toBe("Tue 1 Dec");
  });
});
