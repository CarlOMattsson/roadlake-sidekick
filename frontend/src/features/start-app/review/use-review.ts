import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { keyFor } from "../../mcp-apps/idempotency";
import type { Grade, ReviewCard, ReviewCounts } from "./model";
import {
  isRefusedAnswer,
  type Answer,
  type ReviewTransport,
} from "./transport";

/** Longer than this a card was left lying, not thought about. */
const LONGEST_MS = 10 * 60 * 1000;

/** A review as far as it has come here: what is on screen, and what was answered since it was opened. */
type Round = {
  counts?: ReviewCounts;
  /** Where the review stands is to be read. */
  reading: boolean;
  failed?: { cause: unknown };
  /** Goes up with every answer and reading, so a card that comes again right after itself is read and turned back. */
  turn: number;
  card?: ReviewCard;
  /** The turn `card` was read for; behind `turn` while the next card is on its way. */
  cardTurn?: number;
  shownAt: number;
  revealed: boolean;
  /** The answer on its way or lost on it. It may have arrived, so it is this one that is sent again, key and all. */
  sent?: { answer: Answer; key: string; lost: boolean };
  /** Each card answered here, and how it went the last time. */
  grades: ReadonlyMap<string, Grade>;
  /** The latest answer given here, while it can be changed. */
  last?: { id: string; cardId: string; grade: Grade };
  /** The owner wanted to change an answer that no longer can be. */
  settled?: boolean;
};

type RoundStore = {
  get: () => Round;
  set: (change: Partial<Round>) => void;
  subscribe: (listener: () => void) => () => void;
};

/**
 * The round of a result that opened the review, held by the result itself: its card in the conversation and the full
 * view it opens are the same round, so a card that was turned stays turned and an answered one is not asked again.
 */
const rounds = new WeakMap<ReviewCounts, RoundStore>();

function createRound(initial?: ReviewCounts): RoundStore {
  let round: Round = {
    counts: initial,
    reading: initial === undefined,
    turn: 0,
    shownAt: 0,
    revealed: false,
    grades: new Map(),
  };
  const listeners = new Set<() => void>();
  return {
    get: () => round,
    set: (change) => {
      round = { ...round, ...change };
      listeners.forEach((changed) => changed());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function roundOf(initial?: ReviewCounts): RoundStore {
  const known = initial && rounds.get(initial);
  if (known) return known;
  const store = createRound(initial);
  if (initial) rounds.set(initial, store);
  return store;
}

export type ReviewState = {
  phase: "reading" | "card" | "done" | "failed";
  cause?: unknown;
  counts?: ReviewCounts;
  card?: ReviewCard;
  revealed: boolean;
  /** An answer or the next card is on its way, or an answer waits to be sent again: no grade is taken. */
  busy: boolean;
  /** Sends the answer that was lost on its way again. Absent when none was. */
  resend?: () => void;
  /** The answer before: its grade, the press that gives it the other one, and that change again when it was lost. */
  last?: { grade: Grade; change: () => void; resend?: () => void };
  settled: boolean;
  /** Cards answered in this round, and how many of them the owner knew the last time. */
  answered: number;
  knew: number;
  reveal: () => void;
  grade: (grade: Grade) => void;
  /** Reads where the review stands again, and its next card. */
  reload: () => void;
};

/**
 * One review, card by card. The answered card stays on screen until the next one has come, so nothing blinks between
 * them. The server counts every key as an answer of its own, so an answer that may have arrived holds the grades: only
 * that very answer can be sent again (its time and key too), and it is never counted twice.
 */
export function useReview(
  api: ReviewTransport,
  initial?: ReviewCounts,
): ReviewState {
  const [store] = useState(() => roundOf(initial));
  const round = useSyncExternalStore(store.subscribe, store.get);
  const { counts, reading, turn, cardTurn, card, sent } = round;

  // Where the review stands, unless the result that opened it already said.
  useEffect(() => {
    if (!reading) return undefined;
    let live = true;
    api.read().then(
      (next) => {
        if (live)
          store.set({
            counts: next,
            reading: false,
            turn: store.get().turn + 1,
          });
      },
      (cause: unknown) => {
        if (live) store.set({ failed: { cause }, reading: false });
      },
    );
    return () => {
      live = false;
    };
  }, [api, store, reading]);

  const nextId = counts?.next?.card_id;
  const cardWaits = nextId !== undefined && cardTurn !== turn;
  useEffect(() => {
    if (!cardWaits) return undefined;
    let live = true;
    api.card(nextId).then(
      (next) => {
        if (live)
          store.set({
            card: next,
            cardTurn: turn,
            shownAt: performance.now(),
            revealed: false,
          });
      },
      (cause: unknown) => {
        if (live) store.set({ failed: { cause } });
      },
    );
    return () => {
      live = false;
    };
  }, [api, store, nextId, turn, cardWaits]);

  const reload = useCallback(
    () => store.set({ failed: undefined, sent: undefined, reading: true }),
    [store],
  );

  function send(answer: Answer, key: string) {
    store.set({ sent: { answer, key, lost: false } });
    api.answer(answer, key).then(
      (next) => {
        const now = store.get();
        const { cardId, grade, corrects } = answer;
        const last = next.last_answer;
        // A changed answer leaves the card on screen as it is, turned or not, while it is still the next one.
        const stays = corrects && next.next?.card_id === now.card?.card_id;
        store.set({
          counts: next,
          sent: undefined,
          turn: stays ? now.turn : now.turn + 1,
          grades: new Map(now.grades).set(cardId, grade),
          last:
            last?.card_id === cardId
              ? { id: last.answer_id, cardId, grade }
              : undefined,
          settled: false,
        });
      },
      (error: unknown) => {
        // Nothing was written and never will be: where the review stands now is the way on.
        if (isRefusedAnswer(error)) {
          store.set({ last: undefined, settled: Boolean(answer.corrects) });
          reload();
        } else store.set({ sent: { answer, key, lost: true } });
      },
    );
  }

  const busy = sent !== undefined || reading || cardWaits;
  const { last } = round;
  const changing = Boolean(sent?.answer.corrects);
  const resend = sent?.lost ? () => send(sent.answer, sent.key) : undefined;
  return {
    phase: round.failed
      ? "failed"
      : counts && !counts.next
        ? "done"
        : card
          ? "card"
          : "reading",
    cause: round.failed?.cause,
    counts,
    card,
    revealed: round.revealed,
    busy,
    resend: changing ? undefined : resend,
    last: last && {
      grade: last.grade,
      change: () => {
        if (busy) return;
        send(
          {
            cardId: last.cardId,
            grade: last.grade === "good" ? "again" : "good",
            reviewedAt: new Date().toISOString(),
            corrects: last.id,
          },
          keyFor(undefined, "answer").key,
        );
      },
      resend: changing ? resend : undefined,
    },
    settled: round.settled ?? false,
    answered: round.grades.size,
    knew: [...round.grades.values()].filter((grade) => grade === "good").length,
    reveal: () => store.set({ revealed: true }),
    grade: (grade) => {
      if (!card || busy) return;
      send(
        {
          cardId: card.card_id,
          grade,
          reviewedAt: new Date().toISOString(),
          durationMs: Math.round(
            Math.min(LONGEST_MS, performance.now() - round.shownAt),
          ),
        },
        keyFor(undefined, "answer").key,
      );
    },
    reload,
  };
}
