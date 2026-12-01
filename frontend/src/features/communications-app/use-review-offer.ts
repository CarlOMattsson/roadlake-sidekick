import { useCallback, useEffect, useRef, useState } from "react";

import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import {
  communicationsEn,
  communicationsSv,
  type CommunicationsLabels,
} from "./labels";
import type { CommunicationsTransport } from "./transport";

/** Where the offer to create the recurring review stands. `none`: the host cannot save one, or one exists. */
export type ReviewPhase =
  "none" | "checking" | "offer" | "creating" | "failed" | "done";

export type ReviewOffer = {
  phase: ReviewPhase;
  create: () => void;
};

/**
 * The offer of a recurring review (plan §7, K9): a ready conversation of Start with a ready-made instruction, saved
 * with save_ready_conversation. It is offered once: when the owner already has a ready conversation of that title (in
 * either language), nothing is offered, and after a save it is a confirmation. The save keeps one idempotency key per
 * try, so Try again after a lost answer saves nothing twice.
 */
export function useReviewOffer(
  api: CommunicationsTransport,
  labels: CommunicationsLabels,
  enabled: boolean,
): ReviewOffer {
  const review = api.review;
  const [phase, setPhase] = useState<ReviewPhase>(review ? "checking" : "none");
  const pending = useRef<PendingKey | undefined>(undefined);
  const held = useRef({ review, labels });
  useEffect(() => {
    held.current = { review, labels };
  });
  const available = review !== undefined;

  useEffect(() => {
    if (!enabled || !available) return;
    const titles = held.current.review?.titles;
    if (!titles) {
      setPhase((now) => (now === "checking" ? "offer" : now));
      return;
    }
    let live = true;
    titles().then(
      (found) => {
        if (!live) return;
        const known = [
          communicationsSv.reviewTitle,
          communicationsEn.reviewTitle,
        ];
        setPhase((now) =>
          now !== "checking"
            ? now
            : found.some((title) => known.includes(title))
              ? "none"
              : "offer",
        );
      },
      // Unknown whether one exists: offering it is the safe side (the owner can see it in Start).
      () => live && setPhase((now) => (now === "checking" ? "offer" : now)),
    );
    return () => {
      live = false;
    };
  }, [enabled, available]);

  const create = useCallback(() => {
    const { review: save, labels: words } = held.current;
    if (!save) return;
    const plan = {
      title: words.reviewTitle,
      instruction: words.reviewInstruction,
    };
    pending.current = keyFor(pending.current, JSON.stringify(plan));
    setPhase("creating");
    save.create(plan, pending.current.key).then(
      () => {
        pending.current = undefined;
        setPhase("done");
      },
      () => setPhase("failed"),
    );
  }, []);

  return { phase, create };
}
