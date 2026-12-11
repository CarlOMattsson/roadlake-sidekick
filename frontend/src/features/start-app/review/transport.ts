import { HostToolError } from "../../mcp-apps/bridge";
import type { RoomTransport } from "../../mcp-apps/room-types";
import { toolOffered } from "../../mcp-apps/tool-support";
import type { Grade, ReviewCard, ReviewCounts } from "./model";

/** One answer: the grade, when it was given and how long the card was shown. */
export type Answer = {
  cardId: string;
  grade: Grade;
  reviewedAt: string;
  durationMs: number;
};

/**
 * The review's reads and writes, each a tool called through the host's tools/call: no credential and no request of the
 * app's own. `offered` is false where the host cannot answer a card, and Start then draws no row to the review.
 */
export type ReviewTransport = {
  offered: boolean;
  read: () => Promise<ReviewCounts>;
  card: (cardId: string) => Promise<ReviewCard>;
  answer: (answer: Answer, key: string) => Promise<ReviewCounts>;
  suspend?: (
    cardId: string,
    suspended: boolean,
    key: string,
  ) => Promise<unknown>;
  enable?: (key: string) => Promise<unknown>;
  /** Which of the proposed facts become cards; the rest are dropped. */
  decide: (
    proposalId: string,
    accepted: readonly string[],
    rejected: readonly string[],
    key: string,
  ) => Promise<unknown>;
};

export function createReviewTransport(
  transport: RoomTransport,
): ReviewTransport {
  const { call } = transport;
  return {
    offered:
      toolOffered(transport, "get_review_card") &&
      toolOffered(transport, "answer_review"),
    read: () => call<ReviewCounts>("get_review", {}),
    card: (cardId) => call<ReviewCard>("get_review_card", { card_id: cardId }),
    answer: ({ cardId, grade, reviewedAt, durationMs }, key) =>
      call<ReviewCounts>("answer_review", {
        card_id: cardId,
        grade,
        reviewed_at: reviewedAt,
        duration_ms: durationMs,
        idempotency_key: key,
      }),
    ...(toolOffered(transport, "suspend_review_card")
      ? {
          suspend: (cardId: string, suspended: boolean, key: string) =>
            call("suspend_review_card", {
              card_id: cardId,
              suspended,
              idempotency_key: key,
            }),
        }
      : {}),
    ...(toolOffered(transport, "update_review_settings")
      ? {
          enable: (key: string) =>
            call("update_review_settings", {
              enabled: true,
              idempotency_key: key,
            }),
        }
      : {}),
    decide: (proposalId, accepted, rejected, key) =>
      call("decide_review_facts", {
        proposal_id: proposalId,
        accepted_ids: accepted,
        rejected_ids: rejected,
        idempotency_key: key,
      }),
  };
}

/** The owner has the review switched off: the tools answer this instead of no cards. */
export function isReviewOff(error: unknown): boolean {
  return error instanceof HostToolError && error.code === "review_off";
}

/** The facts were decided already (an old card in the conversation, another device). */
export function isDecidedElsewhere(error: unknown): boolean {
  return (
    error instanceof HostToolError &&
    (error.code === "conflict" || error.code === "not_found")
  );
}
