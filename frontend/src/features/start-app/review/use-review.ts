import { useCallback, useEffect, useRef, useState } from "react";

import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import type { Grade, ReviewCard, ReviewCounts } from "./model";
import type { Answer, ReviewTransport } from "./transport";

/** Longer than this a card was left lying, not thought about. */
const LONGEST_MS = 10 * 60 * 1000;

export type ReviewState = {
  phase: "reading" | "card" | "done" | "failed";
  cause?: unknown;
  counts?: ReviewCounts;
  card?: ReviewCard;
  revealed: boolean;
  busy: boolean;
  /** The last answer did not reach the server; its card stands as it was. */
  answerFailed: boolean;
  /** Cards answered here, and how many of them the owner knew. */
  answered: number;
  knew: number;
  reveal: () => void;
  grade: (grade: Grade) => void;
  /** Reads where the review stands again, and its next card. */
  reload: () => void;
};

/**
 * One review, card by card. The answered card stays on screen until the next one has come, so nothing blinks between
 * them. An answer that failed keeps its card and its grade buttons, and the same grade again sends that very answer (its
 * time and key too), so it is never counted twice.
 */
export function useReview(
  api: ReviewTransport,
  initial?: ReviewCounts,
): ReviewState {
  const [counts, setCounts] = useState(initial);
  const [card, setCard] = useState<ReviewCard>();
  const [failed, setFailed] = useState<{ cause: unknown }>();
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answerFailed, setAnswerFailed] = useState(false);
  const [tally, setTally] = useState({ answered: 0, knew: 0 });
  const [tick, setTick] = useState(0);
  // The answer on its way, whole: the server refuses a key that comes back with another time or duration.
  const sent = useRef<{ pending: PendingKey; answer: Answer } | undefined>(
    undefined,
  );
  const shownAt = useRef(0);

  // Where the review stands, unless the result that opened it already said.
  useEffect(() => {
    if (initial && tick === 0) return undefined;
    let live = true;
    api.read().then(
      (next) => {
        if (live) setCounts(next);
      },
      (cause: unknown) => {
        if (live) setFailed({ cause });
      },
    );
    return () => {
      live = false;
    };
  }, [api, initial, tick]);

  const nextId = counts?.next?.card_id;
  // Counts every answer, so a card that comes again right after itself is read again and turned back.
  const turn = `${tally.answered}:${tick}`;
  useEffect(() => {
    if (nextId === undefined) return undefined;
    let live = true;
    api.card(nextId).then(
      (next) => {
        if (!live) return;
        setCard(next);
        setRevealed(false);
        setBusy(false);
        shownAt.current = performance.now();
      },
      (cause: unknown) => {
        if (live) setFailed({ cause });
      },
    );
    return () => {
      live = false;
    };
  }, [api, nextId, turn]);

  const reload = useCallback(() => {
    setFailed(undefined);
    setBusy(false);
    setTick((value) => value + 1);
  }, []);

  function grade(value: Grade) {
    if (!card || busy) return;
    const cardId = card.card_id;
    // The turn is part of the key: the same card and grade later the same day is another answer.
    const pending = keyFor(sent.current?.pending, `${cardId}:${value}:${turn}`);
    if (sent.current?.pending !== pending)
      sent.current = {
        pending,
        answer: {
          cardId,
          grade: value,
          reviewedAt: new Date().toISOString(),
          durationMs: Math.round(
            Math.min(LONGEST_MS, performance.now() - shownAt.current),
          ),
        },
      };
    setBusy(true);
    setAnswerFailed(false);
    api.answer(sent.current.answer, pending.key).then(
      (next) => {
        setTally((now) => ({
          answered: now.answered + 1,
          knew: now.knew + (value === "good" ? 1 : 0),
        }));
        setCounts(next);
      },
      () => {
        setBusy(false);
        setAnswerFailed(true);
      },
    );
  }

  return {
    phase: failed
      ? "failed"
      : counts && !counts.next
        ? "done"
        : card
          ? "card"
          : "reading",
    cause: failed?.cause,
    counts,
    card,
    revealed,
    busy,
    answerFailed,
    ...tally,
    reveal: () => setRevealed(true),
    grade,
    reload,
  };
}
