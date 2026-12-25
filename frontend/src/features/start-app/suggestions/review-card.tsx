import type { RoomTarget } from "../../mcp-apps/room-types";
import {
  DecisionCard,
  type DecisionChange,
} from "../../mcp-apps/ui/decision-card";
import type { SuggestionLabels } from "./labels";
import {
  isCutLine,
  suggestionTitle,
  suggestionTrust,
  type SuggestionItem,
} from "./model";
import type { useDecisions } from "./use-decisions";

/**
 * One card to review alone: its title opens the detail. In the inbox (`inList`) the kicker is the automation alone,
 * since every card there is a suggestion; on its own in the chat it says "Förslag · från Morgonmejl".
 * Granska takes the place of Godkänn where the card cannot say what it would approve: on its own without `changes`,
 * and in the inbox where the server cut its line.
 */
export function ReviewCard({
  item,
  changes,
  t,
  state,
  inList = false,
  onAnswer,
  onOpen,
  onOpenRecord,
}: {
  item: SuggestionItem;
  /** What approving would set, where the caller holds the whole suggestion (a list answer has only its title). */
  changes?: DecisionChange[];
  inList?: boolean;
  t: SuggestionLabels;
  state: ReturnType<ReturnType<typeof useDecisions>["card"]>;
  onAnswer: (answer: "approve" | "dismiss", confirmed: boolean) => void;
  onOpen?: () => void;
  onOpenRecord?: (target: RoomTarget) => void;
}) {
  const trust = suggestionTrust(item, t.dateLocale);
  const flagged = trust.state === "unsure" || trust.state === "suspicious";
  const target = state.decided?.target;
  const approvable = inList ? !isCutLine(item.summary) : changes !== undefined;
  const approve = () => onAnswer("approve", flagged);
  return (
    <DecisionCard
      locale={t.dateLocale}
      kicker={inList ? item.automation_title : t.kicker}
      title={suggestionTitle(item.effect, item.summary, t)}
      source={inList ? undefined : { name: item.automation_title }}
      changes={changes}
      whole={changes !== undefined}
      trust={trust}
      edited={item.edited}
      actions={{
        approve: approvable ? approve : undefined,
        dismiss: () => onAnswer("dismiss", false),
        review: onOpen,
        open: onOpen,
      }}
      busy={state.busy}
      failed={state.failed}
      applyError={state.applyError}
      decided={
        state.decided
          ? {
              message: state.decided.message,
              hold: state.decided.hold,
              open:
                target && onOpenRecord
                  ? { label: t.open, onOpen: () => onOpenRecord(target) }
                  : undefined,
            }
          : undefined
      }
    />
  );
}
