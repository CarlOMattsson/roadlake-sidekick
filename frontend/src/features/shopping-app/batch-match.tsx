import { useId, useRef, useState } from "react";
import type { ToolResults } from "../../lib/mcp/tool-results.generated";
import type { ShoppingLabels } from "./labels";
import { quantityText } from "./shopping-card";
import { writeKey, type ShoppingItem } from "./transport";

/** A bought item that may be what a new row meant (add_shopping_items `possible_matches`). Never merged by the server. */
export type PossibleMatch =
  ToolResults["add_shopping_items"]["items"][number]["possible_matches"][number];

/**
 * The two writes "Yes, put it back" makes, through the existing tools: the bought row back on the list
 * (set_shopping_item_purchased) and the new row to the trash (move_to_trash). Absent when the host lacks either tool:
 * the card then only names the match, and Claude asks.
 */
export type MatchActions = {
  putBack: (
    match: PossibleMatch,
    key: string,
  ) => Promise<{ item: ShoppingItem }>;
  trash: (item: ShoppingItem, key: string) => Promise<unknown>;
};

type Phase = "idle" | "busy" | "failed";

/**
 * One calm line under a new row: "Bananer finns redan som köpt (2 st) — samma?", with "Ja, lägg tillbaka" and "Behåll
 * båda". Putting back writes the bought row first and trashes the new row after, so a failure in between never loses
 * the item; Try again repeats only what is left, with the same idempotency keys.
 */
export function MatchLine({
  match,
  item,
  labels: t,
  actions,
  onSame,
  onKeepBoth,
}: {
  match: PossibleMatch;
  /** The new row the add created. */
  item: ShoppingItem;
  labels: ShoppingLabels;
  actions?: MatchActions;
  /** Both writes are saved: the bought row as stored, now open. */
  onSame: (back: ShoppingItem) => void;
  onKeepBoth: () => void;
}) {
  const id = useId();
  const [keys] = useState(() => ({ back: writeKey(), trash: writeKey() }));
  const back = useRef<ShoppingItem | undefined>(undefined);
  const [phase, setPhase] = useState<Phase>("idle");
  const busy = phase === "busy";
  // The amount tells the rows apart ("6 st" against "1,5 kg"); a bare 1 without a unit says nothing and is left out.
  const amount =
    match.unit || Number(match.quantity) !== 1
      ? quantityText(match, t.dateLocale)
      : undefined;
  async function same() {
    if (!actions || busy) return;
    setPhase("busy");
    try {
      back.current ??= (await actions.putBack(match, keys.back)).item;
      await actions.trash(item, keys.trash);
      onSame(back.current);
    } catch {
      setPhase("failed");
    }
  }
  return (
    <li className="shopping-batch-match">
      <p id={id}>{t.boughtMatch(match.name, amount)}</p>
      {phase === "failed" ? (
        <p role="alert" className="shopping-batch-match-failed">
          {t.matchFailed}
        </p>
      ) : null}
      {actions ? (
        <div className="shopping-batch-match-actions">
          <button
            type="button"
            className="sk-btn--secondary sk-btn--compact"
            aria-describedby={id}
            aria-disabled={busy || undefined}
            onClick={() => void same()}
          >
            {phase === "failed" ? t.retry : t.matchSame}
          </button>
          <button
            type="button"
            className="sk-btn--quiet sk-btn--compact"
            aria-describedby={id}
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) onKeepBoth();
            }}
          >
            {t.matchKeepBoth}
          </button>
        </div>
      ) : null}
    </li>
  );
}
