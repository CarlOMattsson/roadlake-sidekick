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
import { ReviewView } from "@/features/start-app/review/review-view";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { cards, proposal, review } from "../../e2e/library-fixtures";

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
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the review", () => {
  function start(answer: (args: Args) => unknown, initial?: ReviewCounts) {
    const host = fake({
      get_review: () => review.first,
      get_review_card: cardOf,
      answer_review: answer,
    });
    render(<ReviewView api={host.api} t={t} initial={initial} />);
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
    await userEvent.click(screen.getByRole("button", { name: "Kunde" }));
    expect(await screen.findByText(t.done)).toBeInTheDocument();
    const [first, second] = of("answer_review");
    // The server refuses a key that comes back with other arguments.
    expect(second!.args).toEqual(first!.args);
  });

  it("is done at once when no card is left", async () => {
    start(() => review.done, review.done);
    expect(await screen.findByText(t.done)).toBeInTheDocument();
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
