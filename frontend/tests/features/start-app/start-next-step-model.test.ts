import { describe, expect, it } from "vitest";

import { homeLabelsFor } from "@/features/start-app/home/labels";
import {
  cardPlan,
  draftText,
  fromCard,
  matterTarget,
  newRound,
  reasonText,
  roundFor,
  sameDraft,
  taskTarget,
  unsentLine,
  viewOf,
  withSkipped,
  withoutSkipped,
  type NextStepItem,
  type Round,
} from "@/features/start-app/home/next-step-model";
import {
  matterRead,
  matterStale,
  matterUnsent,
  matterWithDraft,
  nextDraftBody,
  nextIds,
  nextStep,
  taskFourth,
  taskOverdue,
  taskPriority,
  taskToday,
} from "../../e2e/next-step-fixtures";
import { homeIds } from "../../e2e/start-home-fixtures";

const sv = homeLabelsFor("sv");
const en = homeLabelsFor("en");
const now = new Date("2026-11-23T08:00:00Z");
const DAY = "2026-11-23";

const itemA = taskOverdue;
const itemB = taskToday;
const itemC = taskPriority;
const itemD = taskFourth;

describe("roundFor", () => {
  it("begins a round with at most three refs in the server's order", () => {
    const round = roundFor(undefined, DAY, [itemA, itemB, itemC, itemD]);
    expect(round).toEqual({
      day: DAY,
      pace: "usual",
      refs: [itemA.ref, itemB.ref, itemC.ref],
      skipped: [],
    });
  });

  it("returns a round held on the same day as it is, whatever the server sends now", () => {
    const held = newRound(DAY, [itemA, itemB, itemC]);
    expect(roundFor(held, DAY, [itemD])).toBe(held);
    expect(roundFor(held, DAY, [])).toBe(held);
  });

  it("begins a new round on another day", () => {
    const held = newRound("2026-11-22", [itemA, itemB]);
    const round = roundFor(held, DAY, [itemC]);
    expect(round).not.toBe(held);
    expect(round).toEqual({
      day: DAY,
      pace: "usual",
      refs: [itemC.ref],
      skipped: [],
    });
  });

  it("has no round without cards and without a held round of the day", () => {
    expect(roundFor(undefined, DAY, [])).toBeUndefined();
    expect(roundFor(newRound("2026-11-22", [itemA]), DAY, [])).toBeUndefined();
  });
});

describe("a new pace for the day", () => {
  const held = withSkipped(newRound(DAY, [itemA, itemB, itemC]), itemA.ref);

  it("takes the server's new order and keeps what was skipped in the round's three", () => {
    const round = roundFor(held, DAY, [itemD, itemA, itemC], "calmer");
    expect(round).toEqual({
      day: DAY,
      pace: "calmer",
      refs: [itemA.ref, itemD.ref, itemC.ref],
      skipped: [itemA.ref],
    });
    expect(roundFor(round, DAY, [itemB], "calmer")).toBe(round);
  });

  it("keeps a ticked task's place too, so no more than three cards are shown", () => {
    const ticked = new Set([itemB.ref.slice("task:".length)]);
    const round = roundFor(held, DAY, [itemD, itemC, itemA], "extra", ticked);
    expect(round?.refs).toEqual([itemA.ref, itemB.ref, itemD.ref]);
  });

  it("starts over on a new day whatever the pace", () => {
    const round = roundFor(held, "2026-11-24", [itemB], "calmer");
    expect(round).toEqual(newRound("2026-11-24", [itemB], "calmer"));
  });
});

describe("withSkipped and withoutSkipped", () => {
  it("notes a skipped card once and takes it back", () => {
    const round = newRound(DAY, [itemA, itemB]);
    const skipped = withSkipped(round, itemA.ref);
    expect(skipped.skipped).toEqual([itemA.ref]);
    expect(withSkipped(skipped, itemA.ref)).toBe(skipped);
    expect(withoutSkipped(skipped, itemA.ref).skipped).toEqual([]);
  });
});

describe("viewOf", () => {
  const part = nextStep([itemA, itemB, itemC]);
  const round = newRound(DAY, part.items);

  it("shows the first card in the round that is not skipped", () => {
    expect(viewOf(part, round)).toEqual({
      kind: "card",
      item: itemA,
      position: 1,
      total: 3,
    });
  });

  it("counts the position in the round: a skipped first card makes the second one 2 of 3", () => {
    expect(viewOf(part, withSkipped(round, itemA.ref))).toEqual({
      kind: "card",
      item: itemB,
      position: 2,
      total: 3,
    });
  });

  it("does not fill the round with a new card when one has left the answer", () => {
    const held: Round = newRound(DAY, [itemA, itemB, itemC]);
    // The server no longer has A and now has D: B comes, D is never in this round.
    const answer = nextStep([itemB, itemC, itemD]);
    expect(viewOf(answer, held)).toMatchObject({
      kind: "card",
      item: itemB,
      position: 2,
      total: 3,
    });
    const afterB = withSkipped(held, itemB.ref);
    expect(viewOf(answer, afterB)).toMatchObject({
      kind: "card",
      item: itemC,
      position: 3,
      total: 3,
    });
    // The fourth card waits for a new round.
    expect(viewOf(answer, withSkipped(afterB, itemC.ref))).toEqual({
      kind: "done",
    });
  });

  it("is done when every card is skipped but the server still has cards", () => {
    let skipped = round;
    for (const ref of round.refs) skipped = withSkipped(skipped, ref);
    expect(viewOf(part, skipped)).toEqual({ kind: "done" });
  });

  it("tells the states without a card apart", () => {
    expect(viewOf(nextStep([], { status: "partial" }), undefined)).toEqual({
      kind: "unread",
    });
    expect(viewOf(nextStep([], { status: "all_deferred" }), undefined)).toEqual(
      { kind: "deferred" },
    );
    expect(viewOf(nextStep([], { status: "nothing" }), undefined)).toEqual({
      kind: "nothing",
    });
  });

  it("takes away the card of a Task ticked done on the page at once", () => {
    const gone = new Set([homeIds.overdueOld]);
    expect(viewOf(part, round, gone)).toMatchObject({
      kind: "card",
      item: itemB,
      position: 2,
    });
  });
});

describe("sameDraft", () => {
  it("is true for the same draft at the same revision and status, false otherwise", () => {
    expect(sameDraft(matterWithDraft, matterWithDraft)).toBe(true);
    expect(sameDraft(undefined, matterWithDraft)).toBe(false);
    expect(
      sameDraft(
        {
          ...matterWithDraft,
          draft: { id: nextIds.draft, revision: 4, status: "current" },
        },
        matterWithDraft,
      ),
    ).toBe(false);
    // Cards with no draft at all are the same in this respect.
    expect(sameDraft(taskOverdue, taskToday)).toBe(true);
    expect(sameDraft(taskOverdue, matterWithDraft)).toBe(false);
  });
});

describe("draftText", () => {
  it("gives where it goes, the subject and the body for the draft at the card's revision", () => {
    expect(draftText(matterRead(), matterWithDraft)).toEqual({
      to: "Lena Holm, e-post",
      subject: "Överlämningen",
      body: nextDraftBody,
      mode: "send",
      files: 0,
    });
  });

  it("gives what approving it would allow and how many files go along, and no words for a way it does not know", () => {
    const way = (delivery_mode: string) => {
      const read = matterRead({ attachments: [{}, {}] });
      const [draft] = read.drafts;
      return draftText(
        {
          ...read,
          drafts: [
            { ...draft, destination: { ...draft!.destination, delivery_mode } },
          ],
        } as typeof read,
        matterWithDraft,
      );
    };
    expect(way("provider_draft")).toMatchObject({
      mode: "provider_draft",
      files: 2,
    });
    expect(way("later")).toMatchObject({ mode: null, files: 2 });
  });

  it.each([
    ["another version", { version: 4 }],
    ["another state", { state: "approved" }],
    ["a closed draft", { closed_at: "2026-11-23T07:00:00Z" }],
    ["an erased body", { body_erased_at: "2026-11-23T07:00:00Z" }],
    ["an empty body", { body: "  " }],
  ])("gives nothing for %s", (_name, change) => {
    expect(draftText(matterRead(change), matterWithDraft)).toBeUndefined();
  });

  it("gives nothing when the card's draft is stale, or the card has none", () => {
    expect(draftText(matterRead(), matterStale)).toBeUndefined();
    expect(draftText(matterRead(), taskOverdue)).toBeUndefined();
  });

  it("gives nothing when the matter holds another draft than the card's", () => {
    expect(
      draftText(matterRead({ id: nextIds.staleDraft }), matterWithDraft),
    ).toBeUndefined();
  });
});

describe("cardPlan", () => {
  const all = { work: true, communications: true, read: true };

  it("reads the current draft of a matter first", () => {
    expect(cardPlan(matterWithDraft, all)).toEqual({
      primary: "read",
      other: undefined,
    });
  });

  it("opens a Task as a task", () => {
    expect(cardPlan(taskOverdue, all)).toEqual({
      primary: "task",
      other: undefined,
    });
  });

  it("opens a matter with a stale draft as a matter, never as a read", () => {
    expect(cardPlan(matterStale, all).primary).toBe("matter");
  });

  it("opens the matter, not its draft, while a decision about it awaits confirmation", () => {
    expect(cardPlan(matterWithDraft, all, true)).toEqual({
      primary: "matter",
      other: undefined,
    });
    expect(
      cardPlan(matterWithDraft, { ...all, communications: false }, true)
        .primary,
    ).toBe("read");
  });

  it("offers no main action where the host cannot navigate", () => {
    const none = { work: false, communications: false, read: false };
    expect(cardPlan(matterWithDraft, none).primary).toBeUndefined();
    expect(cardPlan(taskOverdue, none).primary).toBeUndefined();
    expect(cardPlan(matterStale, none).primary).toBeUndefined();
  });
});

describe("reasonText", () => {
  const reason = (item: NextStepItem, locale: "sv" | "en") =>
    reasonText(item, now, locale === "sv" ? sv : en);

  it("says that a decision about the draft awaits confirmation instead of the server's reason", () => {
    expect(reasonText(matterWithDraft, now, sv, true)).toEqual({
      text: "ditt beslut om utkastet inväntar besked",
      late: false,
    });
    expect(reasonText(matterWithDraft, now, en, true).text).toBe(
      "your decision on the draft awaits confirmation",
    );
  });

  it("says how late an overdue Task is", () => {
    expect(reason(taskOverdue, "sv")).toEqual({
      text: "8 dagar försenad",
      late: true,
    });
    expect(reason(taskOverdue, "en")).toEqual({
      text: "8 days overdue",
      late: true,
    });
  });

  it("says when a Task of today is due", () => {
    expect(reason(taskToday, "sv")).toEqual({
      text: "ska vara klar idag 16:00",
      late: false,
    });
    expect(reason(taskToday, "en")).toEqual({
      text: "due today at 16:00",
      late: false,
    });
  });

  it("names the day a passed follow-up was planned for", () => {
    expect(reason(matterStale, "sv")).toEqual({
      text: "uppföljningen var planerad till 20 nov",
      late: false,
    });
    expect(reason(matterStale, "en").text).toMatch(
      /^the follow-up was planned for .*20/,
    );
  });

  it("says that a draft is ready and that a Task is among the priorities", () => {
    expect(reason(matterWithDraft, "sv").text).toBe("ett utkast väntar på dig");
    expect(reason(matterWithDraft, "en").text).toBe(
      "a draft is waiting for you",
    );
    expect(reason(taskPriority, "sv").text).toBe(
      "står bland dina prioriteringar",
    );
    expect(reason(taskPriority, "en").text).toBe("it’s among your priorities");
  });
});

describe("targets", () => {
  it("opens a Task in Work, named by its own title only", () => {
    expect(taskTarget(taskOverdue)).toEqual({
      room: "work",
      view: "task",
      id: homeIds.overdueOld,
      label: taskOverdue.headline,
    });
    // The headline of a step is not the Task's title: no label.
    const target = taskTarget(taskToday);
    expect(target).toEqual({
      room: "work",
      view: "task",
      id: homeIds.dueToday,
    });
    expect(target).not.toHaveProperty("label");
    expect(taskTarget(matterStale)).toBeUndefined();
  });

  it("opens a matter in Communications by focus_item_id", () => {
    expect(matterTarget(matterStale)).toEqual({
      room: "communications",
      id: nextIds.matterFollowUp,
      data: { focus_item_id: nextIds.matterFollowUp },
      label: matterStale.headline,
    });
    expect(matterTarget(taskOverdue)).toBeUndefined();
  });
});

describe("fromCard", () => {
  // A Task card that also carries its matter: the reply about it waits in Communications.
  const both: NextStepItem = {
    ...taskOverdue,
    open_in: {
      work: taskOverdue.open_in.work,
      communications: {
        matter_id: nextIds.matterDraft,
        draft_id: nextIds.draft,
      },
    },
  };
  const toMatter = {
    label: "Öppna ärendet",
    target: {
      room: "communications",
      view: "root",
      id: nextIds.matterDraft,
      data: { focus_item_id: nextIds.matterDraft },
    },
  };

  it("leads from the Task on to its matter, and leaves the deadline to the Task's own date line", () => {
    expect(fromCard(both, "task", "8 dagar försenad", sv, true)).toEqual({
      ...taskTarget(both),
      origin: { text: "Från Start", also: toMatter },
    });
  });

  it("says a why the Task does not show itself", () => {
    expect(
      fromCard(itemC, "task", "står bland dina prioriteringar", sv, false)
        ?.origin,
    ).toEqual({ text: "Från Start: står bland dina prioriteringar" });
    // An open decision is said even on a late Task, in English too.
    expect(
      fromCard(both, "task", "your decision awaits", en, true, true)?.origin,
    ).toEqual({
      text: "From Home: your decision awaits",
      also: { ...toMatter, label: "Open the matter" },
    });
  });

  it("draws no line that would only repeat the Back row", () => {
    expect(fromCard(both, "task", "8 days overdue", en, false)).toEqual(
      taskTarget(both),
    );
  });

  it("gives a matter the line alone: its own links name the Task", () => {
    expect(
      fromCard(matterWithDraft, "matter", "ett utkast väntar på dig", sv, true),
    ).toEqual({
      ...matterTarget(matterWithDraft),
      origin: { text: "Från Start: ett utkast väntar på dig" },
    });
    expect(fromCard(matterWithDraft, "task", "x", sv, true)).toBeUndefined();
  });
});

describe("a reply left as a draft at the service", () => {
  const followUp: NextStepItem = {
    ...matterStale,
    draft: null,
    unsent_at_service: { service: "outlook", saved_at: null },
  };

  it("is why the card is there, naming the service and that it is not sent", () => {
    expect(reasonText(matterUnsent, now, sv).text).toBe(
      "svaret ligger som utkast i Gmail, inte skickat",
    );
    expect(reasonText(matterUnsent, now, en).text).toBe(
      "the reply is a draft in Gmail, not sent",
    );
  });

  it("says when it was saved, and the whole of it on a card that is there for another reason", () => {
    expect(unsentLine(matterUnsent, sv)).toMatch(
      /^Sparat .*14:05 enligt Claude$/,
    );
    expect(unsentLine(matterUnsent, en)).toMatch(
      /^Saved .*14:05, according to Claude$/,
    );
    expect(unsentLine(followUp, sv)).toBe(
      "Svaret ligger som utkast i Outlook, inte skickat.",
    );
    expect(unsentLine(followUp, en)).toBe(
      "The reply is a draft in Outlook, not sent.",
    );
    expect(
      unsentLine(
        {
          ...followUp,
          unsent_at_service: {
            service: "other",
            saved_at: "2026-11-22T13:05:00Z",
          },
        },
        sv,
      ),
    ).toMatch(
      /^Svaret ligger som utkast i tjänsten, inte skickat\. Sparat .*14:05 enligt Claude$/,
    );
  });

  it("has no line without one, and leads to the matter", () => {
    expect(unsentLine(matterStale, sv)).toBeUndefined();
    const ways = { work: true, communications: true, read: true };
    expect(cardPlan(matterUnsent, ways).primary).toBe("matter");
  });
});
