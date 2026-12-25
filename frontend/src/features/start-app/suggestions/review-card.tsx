import type { RoomTarget } from "../../mcp-apps/room-types";
import {
  DecisionCard,
  type DecisionChange,
} from "../../mcp-apps/ui/decision-card";
import type { SuggestionLabels } from "./labels";
import { suggestionTitle, suggestionTrust, type SuggestionItem } from "./model";
import type { useDecisions } from "./use-decisions";

/** The height a card in the inbox may take with all of its texts; a higher one is short and leads to its detail. */
const LISTED_CARD = 340;

/**
 * One card to review alone: its title opens the detail. In the inbox (`inList`) the kicker is the automation alone,
 * since every card there is a suggestion; on its own in the chat it says "Förslag · från Morgonmejl".
 * Granska takes the place of Godkänn where the card cannot say all it would approve: without `changes`, or where they
 * do not fit.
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
  /** What approving would set; undefined where the caller does not hold all of it (`listedChanges`). */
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
  const approve = () => onAnswer("approve", flagged);
  return (
    <DecisionCard
      locale={t.dateLocale}
      kicker={inList ? item.automation_title : t.kicker}
      title={suggestionTitle(item.effect, item.summary, t)}
      source={inList ? undefined : { name: item.automation_title }}
      changes={changes}
      whole={changes !== undefined && (inList ? LISTED_CARD : true)}
      trust={trust}
      edited={item.edited}
      actions={{
        approve: changes ? approve : undefined,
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
