import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import { FactProposalCard } from "@/features/start-app/review/fact-proposal";
import {
  REVIEW_LABELS,
  reviewViewLabelsFor,
} from "@/features/start-app/review/labels";
import {
  isFactProposal,
  type ReviewCounts,
} from "@/features/start-app/review/model";
import { createReviewTransport } from "@/features/start-app/review/transport";
import {
  ReviewInlineCard,
  ReviewView,
} from "@/features/start-app/review/review-view";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import {
  cards,
  longProposal,
  proposal,
  review,
} from "../../e2e/library-fixtures";
import { stubGroupLayout } from "../mcp-apps/ui/card-layout";

// The day's review and the facts to choose from, in jsdom over a fake host transport.

type Args = Record<string, unknown>;

function fake(answers: Record<string, (args: Args) => unknown>) {
  const calls: { name: string; args: Args }[] = [];
  const transport = {
    call: (name: string, args: object) => {
      calls.push({ name, args: args as Args });
      return new Promise((resolve) => {
        const answer = answers[name];
        if (!answer) throw new HostToolError("not_found");
        resolve(answer(args as Args));
      });
    },
    requestDisplayMode: () => Promise.resolve("fullscreen" as const),
    updateModelContext: () => Promise.resolve(),
  } as unknown as RoomTransport;
  return {
    api: createReviewTransport(transport),
    of: (name: string) => calls.filter((call) => call.name === name),
  };
}

const t = reviewViewLabelsFor("sv");
const cardOf = (args: Args) =>
  Object.values(cards).find((one) => one.card_id === args.card_id);

beforeEach(() => {
  document.documentElement.lang = "sv";
  stubGroupLayout();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the review", () => {
  function start(answer: (args: Args) => unknown, initial?: ReviewCounts) {
    const host = fake({
      get_review: () => review.first,
      get_review_card: cardOf,
      answer_review: answer,
    });
    // A result of its own for each test: the round belongs to the result that opened it.
    render(
      <ReviewView api={host.api} t={t} initial={initial && { ...initial }} />,
    );
    return host;
  }

  it("shows the front alone; the answer and the grades come with Visa svaret", async () => {
    start(() => review.second);
    await screen.findByText(cards.fact.front.text);
    // The answer holds its place in the card, out of sight and out of the reading order.
    const back = screen.getByText(cards.fact.back.title);
    expect(back.closest("[inert][aria-hidden=true]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Kunde" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Visa svaret" }));
    expect(back.closest("[inert]")).toBeNull();
    expect(screen.getByRole("button", { name: "Igen" })).toBeInTheDocument();
  });

  it("goes through the day by keys and counts what the owner knew", async () => {
    const left = [review.second, review.done];
    const { of } = start(() => left.shift());
    await screen.findByText(cards.fact.front.text);
    // A grade before the answer is shown is not a grade.
    await userEvent.keyboard("2");
    expect(of("answer_review")).toHaveLength(0);
    await userEvent.keyboard(" ");
    await userEvent.keyboard("2");
    const photo = await screen.findByRole("img");
    expect(photo.getAttribute("src")).toMatch(/^data:image\//);
    // The name is the answer, so the picture's words do not give it away.
    expect(photo.getAttribute("alt")).not.toContain("Lena");
    await userEvent.click(screen.getByRole("button", { name: "Visa svaret" }));
    await userEvent.click(screen.getByRole("button", { name: "Igen" }));
    expect(await screen.findByText(t.done)).toBeInTheDocument();
    expect(screen.getByText("2 kort, 1 kunde du.")).toBeInTheDocument();
    expect(of("answer_review").map((call) => call.args)).toEqual([
      expect.objectContaining({ card_id: cards.fact.card_id, grade: "good" }),
      expect.objectContaining({
        card_id: cards.contact.card_id,
        grade: "again",
      }),
    ]);
  });

  it("sends the same answer again when it failed, not a new one under its key", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000 });
    let down = true;
    const { of } = start(() => {
      if (down) throw new HostToolError(undefined);
      return review.done;
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "Visa svaret" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Kunde" }));
    await screen.findByRole("alert");
    expect(screen.getByText(cards.fact.back.title)).toBeInTheDocument();
    down = false;
    vi.setSystemTime(60_000);
    // The first answer may have arrived: another grade would be a second answer, so only the same one goes again.
    await userEvent.click(screen.getByRole("button", { name: "Igen" }));
    await userEvent.keyboard("1");
    expect(of("answer_review")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(await screen.findByText(t.done)).toBeInTheDocument();
    const [first, second] = of("answer_review");
    // The server keeps what the key came with first, whatever the second one says.
    expect(second!.args).toEqual(first!.args);
  });

  /** The counts after an answer, which can still be changed. */
  const answered = (counts: ReviewCounts, answerId: string) => ({
    ...counts,
    last_answer: { answer_id: answerId, card_id: cards.fact.card_id },
  });
  const grade = async (name: string) => {
    await userEvent.click(
      await screen.findByRole("button", { name: "Visa svaret" }),
    );
    await userEvent.click(screen.getByRole("button", { name }));
  };

  it("changes the answer before with one press, and the card on screen stays as it was", async () => {
    const left = [
      answered(review.second, "a-1"),
      answered(review.second, "a-2"),
      answered(review.second, "a-3"),
    ];
    const { of } = start(() => left.shift());
    await grade("Kunde");
    await userEvent.click(
      await screen.findByRole("button", { name: "Visa svaret" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Ändra till Igen" }),
    );
    expect(await screen.findByText("Förra svaret: Igen")).toBeInTheDocument();
    // The card that was turned is still turned, and it was not read again.
    expect(screen.getByRole("button", { name: "Kunde" })).toBeInTheDocument();
    expect(of("get_review_card")).toHaveLength(2);
    await userEvent.click(
      screen.getByRole("button", { name: "Ändra till Kunde" }),
    );
    expect(await screen.findByText("Förra svaret: Kunde")).toBeInTheDocument();
    const sent = of("answer_review").map((call) => call.args);
    expect(
      sent.map((args) => [args.card_id, args.grade, args.corrects]),
    ).toEqual([
      [cards.fact.card_id, "good", undefined],
      [cards.fact.card_id, "again", "a-1"],
      [cards.fact.card_id, "good", "a-2"],
    ]);
    expect(new Set(sent.map((args) => args.idempotency_key)).size).toBe(3);
  });

  it("changes the last answer at the end too, and sends a lost change again as it was", async () => {
    let down = false;
    const { of } = start((args) => {
      if (down) throw new HostToolError(undefined);
      return answered(review.done, args.corrects ? "a-2" : "a-1");
    });
    await grade("Igen");
    expect(await screen.findByText("1 kort, 0 kunde du.")).toBeInTheDocument();
    down = true;
    await userEvent.click(
      screen.getByRole("button", { name: "Ändra till Kunde" }),
    );
    await screen.findByRole("alert");
    down = false;
    await userEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(await screen.findByText("1 kort, 1 kunde du.")).toBeInTheDocument();
    const [, lost, again] = of("answer_review");
    expect(again!.args).toEqual(lost!.args);
  });

  it("says so when the answer is settled, and offers nothing where the server names no answer", async () => {
    const { of } = start((args) => {
      if (args.corrects) throw new HostToolError("conflict");
      return answered(review.second, "a-1");
    });
    await grade("Kunde");
    await userEvent.click(
      await screen.findByRole("button", { name: "Ändra till Igen" }),
    );
    expect(await screen.findByText(t.settled)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Ändra/ })).toBeNull();
    // Where the review stands is read again.
    expect(of("get_review")).toHaveLength(2);
    cleanup();
    start(() => review.second);
    await grade("Kunde");
    await screen.findByRole("img");
    expect(screen.queryByRole("button", { name: /^Ändra/ })).toBeNull();
  });

  it("is done at once when no card is left, and counts no round that was not here", async () => {
    start(() => review.done, review.done);
    expect(await screen.findByText(t.done)).toBeInTheDocument();
    expect(screen.queryByText(/\d/)).toBeNull();
  });

  it("ends with the round in the same words, however many were answered earlier today", async () => {
    start(() => ({ ...review.done, done_today: 9 }), {
      ...review.second,
      done_today: 8,
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "Visa svaret" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Kunde" }));
    expect(await screen.findByText("1 kort, 1 kunde du.")).toBeInTheDocument();
  });

  it("is done for now, not for the day, while a card comes back later", async () => {
    start(() => ({ ...review.done, later_today: 1 }), review.second);
    await userEvent.click(
      await screen.findByRole("button", { name: "Visa svaret" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Igen" }));
    expect(await screen.findByText("Klart för nu")).toBeInTheDocument();
    expect(screen.getByText("1 kort, 0 kunde du.")).toBeInTheDocument();
  });

  it("goes on in the full view where the card in the chat was", async () => {
    const host = fake({
      get_review_card: cardOf,
      answer_review: () => review.second,
    });
    const opened = { ...review.first };
    const inline = render(
      <ReviewInlineCard api={host.api} t={t} initial={opened} />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Visa svaret" }),
    );
    inline.unmount();
    const full = render(<ReviewView api={host.api} t={t} initial={opened} />);
    expect(
      await screen.findByRole("button", { name: "Kunde" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Kunde" }));
    await screen.findByRole("img");
    full.unmount();
    // Back in the chat the card does not ask the answered one again.
    render(<ReviewInlineCard api={host.api} t={t} initial={opened} />);
    expect(await screen.findByRole("img")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Kunde" })).toBeNull();
  });

  it("says the same things in both languages", () => {
    const types = (labels: object) =>
      Object.fromEntries(
        Object.entries(labels)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, value]) => [key, typeof value]),
      );
    expect(types(REVIEW_LABELS.sv)).toEqual(types(REVIEW_LABELS.en));
  });
});

describe("the facts Claude proposes", () => {
  const ids = (from: number, to: number) =>
    proposal.facts.slice(from, to).map((fact) => fact.id);

  it("are a proposal only when every fact has its words", () => {
    expect(isFactProposal(proposal)).toBe(true);
    for (const fact of [
      null,
      { id: "f", prompt: "Vad?" },
      { id: 1, prompt: "Vad?", answer: "Det." },
      { id: "f", prompt: {}, answer: "Det." },
    ])
      expect(isFactProposal({ ...proposal, facts: [fact] })).toBe(false);
  });

  it("makes cards of the chosen ones only, three at a time", async () => {
    const { api, of } = fake({ decide_review_facts: () => ({ created: 1 }) });
    render(<FactProposalCard api={api} t={t} proposal={proposal} />);
    expect(of("decide_review_facts")).toHaveLength(0);
    expect(screen.queryByText(proposal.facts[3]!.prompt)).toBeNull();
    await userEvent.click(
      screen.getByRole("button", {
        name: new RegExp(`^${proposal.facts[1]!.prompt.slice(0, 20)}`),
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Skapa 2 kort" }));
    await screen.findByText(proposal.facts[3]!.prompt);
    await userEvent.click(screen.getByRole("button", { name: t.skip }));
    await screen.findByText(proposal.facts[6]!.prompt);
    await userEvent.click(screen.getByRole("button", { name: "Skapa 1 kort" }));
    expect(await screen.findByText("3 kort skapade")).toBeInTheDocument();
    expect(
      of("decide_review_facts").map((call) => [
        call.args.accepted_ids,
        call.args.rejected_ids,
      ]),
    ).toEqual([
      [[proposal.facts[0]!.id, proposal.facts[2]!.id], ids(1, 2)],
      [[], ids(3, 6)],
      [ids(6, 7), []],
    ]);
  });

  it("makes a card only of a fact whose answer was read, and leaves the unread ones waiting", async () => {
    const { api, of } = fake({ decide_review_facts: () => ({ created: 1 }) });
    render(<FactProposalCard api={api} t={t} proposal={longProposal} />);
    const row = (n: number) =>
      screen.getByRole("button", {
        name: new RegExp(`^${longProposal.facts[n]!.prompt.slice(0, 30)}`),
      });
    for (const n of [0, 1, 2])
      expect(row(n)).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(row(0));
    expect(row(0)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(longProposal.facts[0]!.answer)).toBeVisible();
    // The first press reads it, the next takes it out.
    await userEvent.click(row(2));
    expect(row(2)).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(row(2));
    await userEvent.click(screen.getByRole("button", { name: "Skapa 1 kort" }));
    // The one taken out is dropped; the one never read is neither, and comes again with the next.
    expect(
      await screen.findByText(longProposal.facts[3]!.prompt),
    ).toBeVisible();
    expect(of("decide_review_facts")[0]!.args).toMatchObject({
      accepted_ids: [longProposal.facts[0]!.id],
      rejected_ids: [longProposal.facts[2]!.id],
    });
    // Beside shorter ones it stands whole, so it can be chosen.
    expect(row(1).closest("li")).toHaveAttribute("data-row", "whole");
    expect(screen.getByText(/· 3–5 av 5$/)).toBeVisible();
  });

  it("gives a fact too long to be opened beside others a choice of its own", async () => {
    const { api } = fake({ decide_review_facts: () => ({ created: 1 }) });
    const [first, second, third, fourth] = proposal.facts;
    const facts = [
      first!,
      { ...second!, answer: "å".repeat(300) },
      third!,
      fourth!,
    ];
    render(
      <FactProposalCard api={api} t={t} proposal={{ ...proposal, facts }} />,
    );
    const seen: string[] = [];
    for (let left = 3; left > 0; left--) {
      seen.push(screen.getByText(/^Faktakort · /).textContent);
      await userEvent.click(screen.getByRole("button", { name: /^Skapa \d/ }));
      await screen.findByText(
        left > 1 ? /^Faktakort · [2-4]/ : "4 kort skapade",
      );
    }
    expect(seen).toEqual([
      "Faktakort · 1 av 4",
      "Faktakort · 2 av 4",
      "Faktakort · 3–4 av 4",
    ]);
  });

  it.each([
    ["sv", "confirmation_declined", "Inte bekräftat. Inget har ändrats."],
    [
      "sv",
      "confirmation_unavailable",
      "Telefonen saknar skärmlås. Lägg in ett för att kunna bekräfta.",
    ],
    ["en", "confirmation_declined", "Not confirmed. Nothing was changed."],
  ] as const)(
    "says its own sentence when the phone's confirmation refuses (%s, %s), and keeps the facts",
    async (locale, code, sentence) => {
      const labels = reviewViewLabelsFor(locale);
      const { api } = fake({
        decide_review_facts: () => {
          throw new HostToolError(code);
        },
      });
      render(<FactProposalCard api={api} t={labels} proposal={proposal} />);
      await userEvent.click(
        screen.getByRole("button", { name: labels.create(3) }),
      );
      expect(await screen.findByText(sentence)).toBeInTheDocument();
      expect(screen.queryByText(labels.decideFailed)).not.toBeInTheDocument();
      expect(screen.getByText(proposal.facts[0]!.prompt)).toBeInTheDocument();
    },
  );

  it("says when they were decided elsewhere, and keeps them when the write failed", async () => {
    const codes = [undefined, "conflict"];
    const { api } = fake({
      decide_review_facts: () => {
        throw new HostToolError(codes.shift());
      },
    });
    render(<FactProposalCard api={api} t={t} proposal={proposal} />);
    await userEvent.click(screen.getByRole("button", { name: "Skapa 3 kort" }));
    expect(await screen.findByText(t.decideFailed)).toBeInTheDocument();
    expect(screen.getByText(proposal.facts[0]!.prompt)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Skapa 3 kort" }));
    await waitFor(() =>
      expect(screen.getByText(t.decidedElsewhere)).toBeInTheDocument(),
    );
  });
});
