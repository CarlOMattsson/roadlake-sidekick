// Whose turn a matter is, as the server derives it for every row (turn, turn_reason, waiting_since), for fixtures: a row
// made by hand then says what the server would have said about it. Synthetic data only.
import type { ToolResults } from "@/lib/mcp/tool-results.generated";

type Row = ToolResults["get_communications"]["items"][number];
export type TurnFields = Pick<Row, "turn" | "turn_reason" | "waiting_since">;
type Draft = {
  state: string;
  approval_lapsed_at?: string | null;
  approval_withdrawn_at?: string | null;
};

export function turnFields(
  row: {
    responsibility?: string;
    follow_up_on?: string | null;
    changed_at?: string;
    draft?: unknown;
  },
  today: string,
): TurnFields {
  const draft = (row.draft ?? null) as Draft | null;
  const me = (turn_reason: Row["turn_reason"]): TurnFields => ({
    turn: "me",
    turn_reason,
    waiting_since: null,
  });
  if (draft?.state === "failed") return me("delivery_failed");
  if (draft?.state === "delivery_unknown") return me("delivery_unknown");
  if (draft?.state === "ready_for_review" && draft.approval_lapsed_at)
    return me("approval_lapsed");
  if (
    draft?.approval_withdrawn_at &&
    ["editing", "ready_for_review"].includes(draft.state)
  )
    return me("approval_withdrawn");
  // A reason newer than the generated contract here.
  if (draft?.state === "approved") return me("approved_not_sent");
  if (row.follow_up_on && row.follow_up_on <= today)
    return me("follow_up_overdue");
  if (draft?.state === "ready_for_review") return me("draft_to_review");
  if (draft?.state === "provider_draft") return me("draft_at_service");
  if (draft?.state === "sent" || row.responsibility === "other")
    return {
      turn: "them",
      turn_reason: draft?.state === "sent" ? "reply_sent" : "set",
      waiting_since: row.changed_at ?? null,
    };
  return me("set");
}
