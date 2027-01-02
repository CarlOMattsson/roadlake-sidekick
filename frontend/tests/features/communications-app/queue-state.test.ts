import { describe, expect, it } from "vitest";
import {
  communicationsEn,
  communicationsSv,
} from "@/features/communications-app/labels";
import { rowLines, rowMeta } from "@/features/communications-app/queue-row";
import {
  applyPoll,
  groupByTurn,
  inFilter,
  matching,
  nextStateEnd,
  pollHadNews,
  queueOf,
  reasonOf,
  shownOrder,
  sortForState,
  sortRows,
  turnOf,
  waitingCounts,
  withEnded,
  withPage,
  withRows,
  type PollOutcome,
  type Queue,
  opensReply,
} from "@/features/communications-app/queue-state";
import type {
  Counts,
  DraftSummary,
  ItemRow,
  PollRead,
  QueueFilter,
  QueueRead,
} from "@/features/communications-app/transport";
import { turnFields } from "../../helpers/communications-turn";

// Fixtures: UUID-like ids and fixed ISO times. No personal data.
function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function at(minute: number): string {
  return `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
}

function row(overrides: Partial<ItemRow> = {}): ItemRow {
  const made = {
    id: uuid(1),
    title: "Offer for Anna",
    account_label: null,
    attention: "needs_reply",
    responsibility: "me",
    state: "open",
    changed_at: at(0),
    created_at: at(0),
    created_by: "owner",
    contact_id: null,
    contact_name: null,
    deferred_until: null,
    draft: null,
    follow_up_on: null,
    has_note: false,
    last_checked_at: null,
    project_id: null,
    project_title: null,
    resolution: null,
    resolved_at: null,
    source_kind: "manual",
    context_count: 0,
    priority_tier: null,
    task_id: null,
    task_title: null,
    version: 1,
    ...overrides,
  } as ItemRow;
  return { ...turnFields(made, "2026-12-01"), ...made };
}

function summary(overrides: Partial<DraftSummary> = {}): DraftSummary {
  return {
    id: uuid(101),
    item_id: uuid(1),
    body_length: 12,
    closed_at: null,
    created_at: at(0),
    approval_expires_at: null,
    approval_lapsed_at: null,
    approval_withdrawn_at: null,
    approval_withdrawn_fields: [],
    evidence: null,
    destination: {
      label: "Anna, e-mail",
      provider: null,
      account_label: null,
      delivery_mode: "send",
    },
    digest: "digest-1",
    last_edited_by: "assistant",
    state: "editing",
    updated_at: at(0),
    version: 1,
    ...overrides,
  };
}

function counts(openTotal: number): Counts {
  return {
    deferred: 0,
    drafts_ready: 0,
    follow_up_due: 0,
    open_by_attention: {
      fyi: 0,
      needs_decision: 0,
      needs_follow_up: 0,
      needs_reply: openTotal,
      unknown: 0,
    },
    open_by_responsibility: { me: openTotal, other: 0, shared: 0, unknown: 0 },
    open_total: openTotal,
    resolved: 0,
    waiting_on_me: openTotal,
    waiting_on_them: 0,
  };
}

function poll(overrides: Partial<PollRead> = {}): PollRead {
  return {
    cursor: "cursor-2",
    counts: counts(1),
    drafts: [],
    items: [],
    removed: [],
    resync: false,
    ...overrides,
  };
}

const OPEN: QueueFilter = { states: ["open"] };

function queue(items: ItemRow[], filter: QueueFilter = OPEN): Queue {
  return {
    items: sortRows(items),
    counts: counts(items.length),
    reviews: [],
    pollCursor: "cursor-1",
    rest: null,
    filter,
  };
}

type Applied = Extract<PollOutcome, { resync: false }>;

/** Applies a poll that must not ask for a resync, so the test can read the queue. */
function applied(held: Queue, read: PollRead): Applied {
  const outcome = applyPoll(held, read);
  if (outcome.resync) throw new Error("the poll asked for a resync");
  return outcome;
}

function ids(rows: readonly ItemRow[]): string[] {
  return rows.map((one) => one.id);
}

describe("sortRows", () => {
  it("puts the newest change first", () => {
    const older = row({ id: uuid(1), changed_at: at(1) });
    const newer = row({ id: uuid(2), changed_at: at(5) });
    expect(ids(sortRows([older, newer]))).toEqual([uuid(2), uuid(1)]);
  });

  it("breaks a tie on the id, whatever the input order", () => {
    const later = row({ id: uuid(9), changed_at: at(3) });
    const earlier = row({ id: uuid(4), changed_at: at(3) });
    expect(ids(sortRows([later, earlier]))).toEqual([uuid(4), uuid(9)]);
    expect(ids(sortRows([earlier, later]))).toEqual([uuid(4), uuid(9)]);
  });
});

describe("inFilter", () => {
  it("checks the states of the filter", () => {
    expect(inFilter(row({ state: "open" }), OPEN)).toBe(true);
    expect(inFilter(row({ state: "resolved" }), OPEN)).toBe(false);
    expect(
      inFilter(row({ state: "deferred" }), { states: ["open", "deferred"] }),
    ).toBe(true);
  });

  it("checks attention when the filter names one", () => {
    const filter: QueueFilter = { states: ["open"], attention: "needs_reply" };
    expect(inFilter(row({ attention: "needs_reply" }), filter)).toBe(true);
    expect(inFilter(row({ attention: "fyi" }), filter)).toBe(false);
  });

  it("checks responsibility when the filter names one", () => {
    const filter: QueueFilter = { states: ["open"], responsibility: "other" };
    expect(inFilter(row({ responsibility: "other" }), filter)).toBe(true);
    expect(inFilter(row({ responsibility: "me" }), filter)).toBe(false);
  });
});

describe("queueOf and withPage", () => {
  const read: QueueRead = {
    counts: counts(2),
    items: [
      row({ id: uuid(1), changed_at: at(1) }),
      row({ id: uuid(2), changed_at: at(4) }),
    ],
    next_cursor: "page-2",
    poll_cursor: "poll-1",
    issued_at: "2026-12-01T10:00:00Z",
    reviews: [],
    priorities: null,
  };

  it("sorts the first page and takes both cursors", () => {
    const held = queueOf(read, OPEN);
    expect(ids(held.items)).toEqual([uuid(2), uuid(1)]);
    expect(held.pollCursor).toBe("poll-1");
    expect(held.rest).toEqual({ cursor: "page-2" });
    expect(held.filter).toBe(OPEN);
  });

  it("adds only the rows not held yet and keeps the held copy of a row", () => {
    const held = queueOf(read, OPEN);
    const page: QueueRead = {
      counts: counts(3),
      items: [
        row({
          id: uuid(1),
          title: "Newer title from the page",
          changed_at: at(9),
        }),
        row({ id: uuid(3), changed_at: at(6) }),
      ],
      next_cursor: null,
      poll_cursor: "poll-ignored",
      issued_at: "2026-12-01T10:05:00Z",
      reviews: [],
      priorities: null,
    };
    const more = withPage(held, page);
    expect(ids(more.items)).toEqual([uuid(3), uuid(2), uuid(1)]);
    expect(more.items.find((one) => one.id === uuid(1))?.title).toBe(
      "Offer for Anna",
    );
    expect(more.rest).toBeNull();
    expect(more.counts.open_total).toBe(3);
    expect(more.pollCursor).toBe("poll-1");
  });
});

describe("withRows", () => {
  it("ignores a row that is not newer than the one held", () => {
    const held = queue([row({ version: 3, title: "Held" })]);
    const older = row({ version: 2, changed_at: at(0), title: "Older" });
    expect(withRows(held, [older])).toBe(held);
  });

  it("replaces a held row by a newer version", () => {
    const held = queue([row({ version: 1, title: "Held" })]);
    const next = withRows(held, [
      row({ version: 2, changed_at: at(3), title: "Newer" }),
    ]);
    expect(next.items).toHaveLength(1);
    expect(next.items[0]?.title).toBe("Newer");
  });

  it("takes a row out when it leaves the filter", () => {
    const held = queue([row({ state: "open" })]);
    const next = withRows(held, [
      row({ state: "resolved", version: 2, changed_at: at(2) }),
    ]);
    expect(next.items).toEqual([]);
  });
});

describe("applyPoll", () => {
  it("ignores a duplicate from the look-back (same version and changed_at)", () => {
    const held = row({ title: "Offer for Anna" });
    const out = applied(
      queue([held]),
      poll({ items: [row({ title: "Offer for Anna" })] }),
    );
    expect(out.queue.items).toHaveLength(1);
    expect(out.queue.items[0]).toBe(held);
    expect(out.changed.has(uuid(1))).toBe(true);
  });

  it("takes a newer version", () => {
    const out = applied(
      queue([row({ version: 1 })]),
      poll({
        items: [row({ version: 2, changed_at: at(2), title: "Revised" })],
      }),
    );
    expect(out.queue.items[0]?.title).toBe("Revised");
    expect(out.queue.items[0]?.version).toBe(2);
  });

  it("takes a row whose changed_at differs even at the same version", () => {
    const out = applied(
      queue([row({ version: 1, changed_at: at(0) })]),
      poll({
        items: [row({ version: 1, changed_at: at(2), title: "Touched" })],
      }),
    );
    expect(out.queue.items[0]?.title).toBe("Touched");
  });

  it("removes a row whose new state leaves the filter", () => {
    const out = applied(
      queue([row({ state: "open" })]),
      poll({
        items: [row({ state: "resolved", version: 2, changed_at: at(2) })],
      }),
    );
    expect(out.queue.items).toEqual([]);
  });

  it("inserts a new row of the filter in order", () => {
    const out = applied(
      queue([
        row({ id: uuid(2), changed_at: at(2) }),
        row({ id: uuid(3), changed_at: at(1) }),
      ]),
      poll({ items: [row({ id: uuid(4), changed_at: at(4) })] }),
    );
    expect(ids(out.queue.items)).toEqual([uuid(4), uuid(2), uuid(3)]);
  });

  it("leaves out a new row that is not in the filter, but still reports it as changed", () => {
    const out = applied(
      queue([row({ id: uuid(2) })]),
      poll({
        items: [row({ id: uuid(5), state: "resolved", changed_at: at(4) })],
      }),
    );
    expect(ids(out.queue.items)).toEqual([uuid(2)]);
    expect(out.changed.has(uuid(5))).toBe(true);
  });

  it("drops the removed ids and reports them", () => {
    const out = applied(
      queue([row({ id: uuid(1) }), row({ id: uuid(2), changed_at: at(1) })]),
      poll({ removed: [uuid(1)] }),
    );
    expect(ids(out.queue.items)).toEqual([uuid(2)]);
    expect(out.removed.has(uuid(1))).toBe(true);
  });

  it("takes the counts and the cursor from the poll", () => {
    const read = poll({ cursor: "cursor-9", counts: counts(7) });
    const out = applied(queue([row()]), read);
    expect(out.queue.counts).toEqual(read.counts);
    expect(out.queue.pollCursor).toBe("cursor-9");
  });

  it("returns resync: true when the poll asks for it", () => {
    const outcome = applyPoll(queue([row()]), poll({ resync: true }));
    expect(outcome).toEqual({ resync: true });
  });

  it("keeps the row object when a poll repeats its draft (same version and digest)", () => {
    const held = row({ draft: summary({ version: 1, digest: "digest-1" }) });
    const out = applied(
      queue([held]),
      poll({ drafts: [summary({ version: 1, digest: "digest-1" })] }),
    );
    expect(out.queue.items[0]).toBe(held);
    expect(out.drafts.get(uuid(1))?.version).toBe(1);
    expect(out.changed.has(uuid(1))).toBe(true);
  });

  it("updates the row's draft when only the digest differs", () => {
    const out = applied(
      queue([row({ draft: summary({ version: 1, digest: "digest-1" }) })]),
      poll({ drafts: [summary({ version: 1, digest: "digest-2" })] }),
    );
    expect(out.queue.items[0]?.draft?.digest).toBe("digest-2");
  });

  it("updates the row's draft when the version is newer", () => {
    const out = applied(
      queue([row({ draft: summary({ version: 1, digest: "digest-1" }) })]),
      poll({ drafts: [summary({ version: 2, digest: "digest-2" })] }),
    );
    expect(out.queue.items[0]?.draft?.version).toBe(2);
  });

  it("clears the row's draft when its open draft is cancelled", () => {
    const out = applied(
      queue([row({ draft: summary({ version: 1 }) })]),
      poll({
        drafts: [
          summary({ version: 2, digest: "digest-2", state: "cancelled" }),
        ],
      }),
    );
    expect(out.queue.items[0]?.draft).toBeNull();
  });

  it("clears the row's draft when its open draft is closed", () => {
    const out = applied(
      queue([row({ draft: summary({ version: 1 }) })]),
      poll({
        drafts: [summary({ version: 2, digest: "digest-2", closed_at: at(5) })],
      }),
    );
    expect(out.queue.items[0]?.draft).toBeNull();
  });

  it("keeps the server's word that a discarded reply may have been sent", () => {
    const after = row({
      version: 2,
      turn: "me",
      turn_reason: "delivery_unknown",
    });
    const out = applied(
      queue([row({ draft: summary({ version: 1 }) })]),
      poll({
        items: [after],
        drafts: [
          summary({ version: 2, digest: "digest-2", state: "cancelled" }),
        ],
      }),
    );
    expect(out.queue.items[0]?.turn_reason).toBe("delivery_unknown");
    // There is no reply to open: the matter says what happened.
    expect(opensReply(after)).toBe(false);
  });

  it("leaves the held draft alone when a cancelled summary is for another draft", () => {
    const out = applied(
      queue([row({ draft: summary({ id: uuid(101), version: 1 }) })]),
      poll({
        drafts: [summary({ id: uuid(102), version: 3, state: "cancelled" })],
      }),
    );
    expect(out.queue.items[0]?.draft?.id).toBe(uuid(101));
  });
});

describe("drafts whose state ends by itself", () => {
  const held = queue([
    row({
      id: uuid(1),
      draft: summary({
        state: "approved",
        approval_expires_at: at(40),
        updated_at: at(0),
      }),
    }),
    row({
      id: uuid(2),
      draft: summary({
        id: uuid(102),
        state: "delivery_pending",
        updated_at: at(5),
      }),
    }),
    row({ id: uuid(3), draft: summary({ id: uuid(103) }) }),
  ]);
  const states = (one: Queue) =>
    Object.fromEntries(one.items.map(({ id, draft }) => [id, draft?.state]));

  it("ends an attempt after ten minutes and an approval at its own time, the nearest first", () => {
    expect(nextStateEnd(held)).toBe(at(15));
    const first = withEnded(held, at(15));
    expect(states(first)).toEqual({
      [uuid(1)]: "approved",
      [uuid(2)]: "delivery_unknown",
      [uuid(3)]: "editing",
    });
    expect(nextStateEnd(first)).toBe(at(40));
    const second = withEnded(first, at(40));
    expect(states(second)[uuid(1)]).toBe("ready_for_review");
    expect(nextStateEnd(second)).toBeNull();
  });
});

describe("pollHadNews", () => {
  it("is false for a calm poll whose only change is the counts", () => {
    expect(pollHadNews(poll({ counts: counts(4) }))).toBe(false);
  });

  it("is true for changed rows, drafts, removed ids, or a resync", () => {
    expect(pollHadNews(poll({ items: [row()] }))).toBe(true);
    expect(pollHadNews(poll({ drafts: [summary()] }))).toBe(true);
    expect(pollHadNews(poll({ removed: [uuid(1)] }))).toBe(true);
    expect(pollHadNews(poll({ resync: true }))).toBe(true);
  });
});

describe("groupByTurn", () => {
  const today = "2026-12-01";
  const ids = (rows: readonly ItemRow[] | undefined) =>
    (rows ?? []).map((one) => one.id);

  it("puts a matter where the server says the turn is, and what is only for information by itself", () => {
    expect(turnOf(row())).toBe("mine");
    expect(turnOf(row({ responsibility: "shared" }))).toBe("mine");
    expect(turnOf(row({ responsibility: "other" }))).toBe("others");
    // A reply that went gives the turn away, whoever the matter was set to; a late follow-up takes it back.
    expect(turnOf(row({ draft: summary({ state: "sent" }) }))).toBe("others");
    expect(turnOf(row({ responsibility: "other", follow_up_on: today }))).toBe(
      "mine",
    );
    expect(turnOf(row({ attention: "fyi", responsibility: "other" }))).toBe(
      "fyi",
    );
    expect(
      turnOf(row({ attention: "fyi", draft: summary({ state: "failed" }) })),
    ).toBe("mine");
  });

  it("reads a server that does not say the turn by who the matter is on", () => {
    const older = (now: ItemRow) =>
      ({
        ...now,
        turn: undefined,
        turn_reason: undefined,
      }) as unknown as ItemRow;
    expect(turnOf(older(row()))).toBe("mine");
    expect(turnOf(older(row({ responsibility: "other" })))).toBe("others");
    const before = {
      ...counts(3),
      waiting_on_me: undefined,
      waiting_on_them: undefined,
    } as unknown as Counts;
    expect(waitingCounts(before)).toEqual({ me: 3, them: 0 });
    expect(waitingCounts({ ...counts(3), waiting_on_them: 2 })).toEqual({
      me: 3,
      them: 2,
    });
  });

  it.each([
    ["failed", "delivery_failed"],
    ["delivery_unknown", "delivery_unknown"],
    ["ready_for_review", "draft_to_review"],
    ["approved", "approved_not_sent"],
    ["provider_draft", "draft_at_service"],
    ["editing", "set"],
  ] as const)(
    "without a reason from the server, a reply that is %s says it",
    (state, reason) => {
      const older = {
        ...row({ responsibility: "other", draft: summary({ state }) }),
        turn: undefined,
        turn_reason: undefined,
      } as unknown as ItemRow;
      expect(reasonOf(older)).toBe(reason);
      expect(turnOf(older)).toBe(reason === "set" ? "others" : "mine");
      expect(opensReply(older)).toBe(reason !== "set");
    },
  );

  it("reads a reason this version does not know as one that was set", () => {
    const newer = {
      ...row(),
      turn: "me",
      turn_reason: "something_new",
    } as unknown as ItemRow;
    expect(reasonOf(newer)).toBe("set");
    expect(turnOf(newer)).toBe("mine");
    expect(rowMeta(newer, communicationsSv)).toBe(
      rowMeta(row(), communicationsSv),
    );
  });

  it("puts a reply that is approved and not sent after a lost approval and before a late follow-up, whoever the matter is set on", () => {
    const rows = [
      row({ id: uuid(1), responsibility: "other", follow_up_on: today }),
      row({
        id: uuid(2),
        responsibility: "other",
        draft: summary({
          state: "approved",
          approval_expires_at: "2026-12-01T13:05:00Z",
        }),
      }),
      row({
        id: uuid(3),
        draft: summary({
          state: "ready_for_review",
          approval_withdrawn_at: at(1),
        }),
      }),
    ];
    expect(ids(groupByTurn(rows).get("mine"))).toEqual([
      uuid(3),
      uuid(2),
      uuid(1),
    ]);
    const now = new Date("2026-12-01T10:30:00Z");
    const { status, parts } = rowLines(rows[1]!, communicationsSv, now);
    expect(status).toMatchObject({
      text: "Godkänt, inte skickat",
      alone: true,
    });
    expect(status?.tone).toBeUndefined();
    expect(parts[0]).toMatch(/^Gäller till .*14:05$/);
    expect(opensReply(rows[1]!)).toBe(true);
  });

  it("moves the turn with a draft that came by itself, and takes a row whose turn alone is new", () => {
    const waiting = row({
      responsibility: "other",
      draft: summary({ state: "ready_for_review" }),
    });
    const approved = summary({ state: "approved", version: 9 });
    const after = applied(queue([waiting]), poll({ drafts: [approved] })).queue;
    expect(reasonOf(after.items[0]!)).toBe("approved_not_sent");
    const lapsed = { ...after.items[0]!, turn_reason: "approval_lapsed" };
    const next = applied(after, poll({ items: [lapsed as ItemRow] })).queue;
    expect(reasonOf(next.items[0]!)).toBe("approval_lapsed");
  });

  it("orders mine by what presses most, a late follow-up by its day, then the newest change", () => {
    const draft = (over: Partial<DraftSummary>) => ({ draft: summary(over) });
    const groups = groupByTurn([
      row({ id: uuid(1), changed_at: at(9) }),
      row({ id: uuid(2), ...draft({ state: "ready_for_review" }) }),
      row({ id: uuid(3), follow_up_on: "2026-11-30" }),
      row({ id: uuid(4), follow_up_on: "2026-11-28" }),
      row({
        id: uuid(5),
        ...draft({ state: "ready_for_review", approval_lapsed_at: at(1) }),
      }),
      row({ id: uuid(6), ...draft({ state: "delivery_unknown" }) }),
      row({ id: uuid(7), ...draft({ state: "failed" }) }),
      row({ id: uuid(8), changed_at: at(3), attention: "fyi" }),
      row({ id: uuid(9), changed_at: at(8) }),
    ]);
    expect([...groups.keys()]).toEqual(["mine", "fyi"]);
    expect(ids(groups.get("mine"))).toEqual([7, 6, 5, 4, 3, 2, 1, 9].map(uuid));
  });

  const NOW = new Date("2026-12-01T12:00:00Z");

  it("orders what only waits on the owner by the nearest follow-up day, the rest by the newest change", () => {
    const groups = groupByTurn(
      [
        row({ id: uuid(1), changed_at: at(9) }),
        row({ id: uuid(2), changed_at: at(5), follow_up_on: "2026-12-15" }),
        row({ id: uuid(3), changed_at: at(1), follow_up_on: "2026-12-02" }),
        row({ id: uuid(4), changed_at: at(2), follow_up_on: "2026-12-02" }),
        row({ id: uuid(5), changed_at: at(3) }),
        row({
          id: uuid(6),
          follow_up_on: "2026-12-20",
          draft: summary({ state: "ready_for_review" }),
        }),
      ],
      NOW,
    );
    expect(ids(groups.get("mine"))).toEqual([6, 4, 3, 2, 1, 5].map(uuid));
  });

  it("orders others by the nearest return day, then by the longest wait", () => {
    const them = (n: number, over: Partial<ItemRow>) =>
      row({
        id: uuid(n),
        responsibility: "other",
        turn: "them",
        turn_reason: "set",
        ...over,
      });
    const groups = groupByTurn(
      [
        them(1, { changed_at: at(9), waiting_since: at(4) }),
        them(2, { follow_up_on: "2026-12-07", waiting_since: at(1) }),
        them(3, { follow_up_on: "2026-12-03", waiting_since: at(8) }),
        them(4, { changed_at: at(2), waiting_since: at(2) }),
        them(5, { changed_at: at(30), waiting_since: null }),
        // A day that a later reply has answered is not a return day any more.
        them(6, { follow_up_on: "2026-11-20", waiting_since: at(3) }),
      ],
      NOW,
    );
    expect(ids(groups.get("others"))).toEqual([3, 2, 4, 6, 1, 5].map(uuid));
  });

  it("orders Later by the day it comes back and Resolved by the latest resolved", () => {
    expect(
      ids(
        sortForState(
          [
            row({ id: uuid(1), deferred_until: "2026-12-09" }),
            row({ id: uuid(2), deferred_until: "2026-12-04" }),
          ],
          "deferred",
        ),
      ),
    ).toEqual([uuid(2), uuid(1)]);
    expect(
      ids(
        shownOrder(
          [
            row({ id: uuid(1), resolved_at: at(1) }),
            row({ id: uuid(2), resolved_at: at(5) }),
          ],
          "resolved",
        ),
      ),
    ).toEqual([uuid(2), uuid(1)]);
  });

  it("finds a matter by every typed word in its title, person, project or task", () => {
    const rows = [
      row({ id: uuid(1), title: "Offer", contact_name: "Anna Berg" }),
      row({ id: uuid(2), title: "Rent", project_title: "Autumn offer" }),
    ];
    expect(ids(matching(rows, "offer"))).toEqual([uuid(1), uuid(2)]);
    expect(ids(matching(rows, "offer BERG"))).toEqual([uuid(1)]);
    expect(ids(matching(rows, "nothing"))).toEqual([]);
    expect(matching(rows, "  ")).toHaveLength(2);
  });

  it("opens on the reply only what waits for the reply", () => {
    const of = (over: Partial<DraftSummary>) =>
      opensReply(row({ draft: summary(over) }));
    expect(of({ state: "ready_for_review" })).toBe(true);
    expect(of({ state: "approved" })).toBe(true);
    expect(of({ state: "failed" })).toBe(true);
    expect(of({ state: "editing" })).toBe(false);
    expect(of({ state: "sent" })).toBe(false);
    expect(opensReply(row())).toBe(false);
    expect(
      opensReply(
        row({
          state: "resolved",
          draft: summary({ state: "ready_for_review" }),
        }),
      ),
    ).toBe(false);
  });
});

describe("rowLines", () => {
  const now = new Date("2026-12-01T10:00:00Z");
  const sv = communicationsSv;

  it("says a sent reply as sent only when the service confirmed it, else as Claude says", () => {
    const meta = (evidence: DraftSummary["evidence"], labels = sv) =>
      rowMeta(
        row({ draft: summary({ state: "sent", evidence }) }),
        labels,
        now,
      );
    expect(meta("source_verified")).toMatch(/^Svar skickat · /);
    expect(meta("agent_reported")).toMatch(/^Svar skickat enligt Claude · /);
    expect(meta(null, communicationsEn)).toMatch(/^Reply sent, says Claude · /);
  });

  it("gives what went wrong and what is late a line of its own, with a glyph and words", () => {
    const alone = (over: Partial<ItemRow>) => {
      const { status } = rowLines(row(over), sv, now);
      return [status?.text, status?.tone, Boolean(status?.glyph)];
    };
    const draft = (over: Partial<DraftSummary>) => ({ draft: summary(over) });
    expect(alone(draft({ state: "failed" }))).toEqual([
      "Skickades inte",
      "failed",
      true,
    ]);
    expect(alone(draft({ state: "delivery_unknown" }))).toEqual([
      "Oklart om det skickades",
      "warning",
      true,
    ]);
    expect(
      alone(draft({ state: "ready_for_review", approval_lapsed_at: at(1) })),
    ).toEqual(["Godkänn igen: tiden gick ut", "warning", true]);
    expect(
      alone(draft({ state: "ready_for_review", approval_withdrawn_at: at(1) })),
    ).toEqual(["Godkänn igen: utkastet ändrades", "warning", true]);
    expect(alone({ follow_up_on: "2026-11-29" })).toEqual([
      "Följ upp · 2 dagar försenad",
      "late",
      true,
    ]);
  });

  it("puts what is asked first, then the person; only the source and the project give way", () => {
    const lines = rowLines(
      row({
        draft: summary({ state: "ready_for_review" }),
        contact_name: "Lena Holm",
        project_title: "Budget 2027",
        source_kind: "gmail",
      }),
      sv,
      now,
    );
    expect(lines.status?.text).toBe("Svar att godkänna");
    expect(lines.parts).toEqual(["Lena Holm"]);
    expect(lines.context).toEqual(["Gmail", "Budget 2027"]);
    expect(rowLines(row({ attention: "unknown" }), sv, now).status?.text).toBe(
      "Osorterat",
    );
  });

  it("says since when a matter waits on others and when it comes back", () => {
    const { status, parts } = rowLines(
      row({
        responsibility: "other",
        contact_name: "Anna",
        follow_up_on: "2026-12-03",
        waiting_since: "2026-11-28T09:00:00Z",
      }),
      sv,
      now,
    );
    expect(status).toBeNull();
    expect(parts).toEqual(["Anna", "sedan lör 28 nov", "tillbaka tors 3 dec"]);
  });

  it("leads with a decision whose answer was lost and its Check status", () => {
    const open = (state: "unknown" | "not_done") =>
      rowLines(
        row({ draft: summary({ state: "ready_for_review" }) }),
        sv,
        now,
        {
          operation: "decide_communication_draft",
          key: "k-1",
          at: 0,
          object: uuid(1),
          action: "approve",
          state,
          checking: false,
          checkFailed: false,
        },
      ).status;
    expect(open("unknown")).toMatchObject({
      text: "Inväntar besked om godkännandet · Kontrollera status",
      tone: "warning",
    });
    // Surely not recorded: the row reads as the draft it is.
    expect(open("not_done")?.text).toBe("Svar att godkänna");
  });

  it("says when a later matter comes back and when a resolved one was resolved", () => {
    expect(
      rowMeta(
        row({ state: "deferred", deferred_until: "2026-12-07" }),
        sv,
        now,
      ),
    ).toMatch(/^Tillbaka mån 7 dec/);
    expect(
      rowMeta(
        row({ state: "resolved", resolved_at: "2026-12-01T09:00:00Z" }),
        communicationsEn,
        now,
      ),
    ).toMatch(/^Resolved today/);
  });
});
