import { useEffect, type MutableRefObject, type RefObject } from "react";
import type { FocusWanted } from "../board-writes";

/**
 * After a write the control that was asked for takes focus. A control is disabled while the write is
 * pending, so the effect waits until it is enabled. A card no longer on the board hands focus to the heading.
 * `enabledBy` are the board's values whose change may have enabled the control; the effect runs again when one changes.
 */
export function useBoardFocus(
  wantedRef: MutableRefObject<FocusWanted | undefined>,
  rootRef: RefObject<HTMLElement | null>,
  headingRef: RefObject<HTMLElement | null>,
  enabledBy: {
    page: unknown;
    preview: unknown;
    busy: unknown;
    undos: unknown;
    expanded: unknown;
  },
) {
  const { page, preview, busy, undos, expanded } = enabledBy;
  /**
   * The Undo of a card has run out and the card goes where its new status puts it. Focus that stands on the card goes
   * to the next card of the column it stood in, else the one before, else the card itself where it is still drawn,
   * else the heading: the reader stays in the column and is not dropped on the page. Focus elsewhere stays.
   */
  function keepInColumn(taskId: string | undefined) {
    if (!taskId) return;
    const cards = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>("[data-card-id]") ?? [],
    );
    const card = cards.find((node) => node.dataset.cardId === taskId);
    if (!card || !card.contains(document.activeElement)) return;
    const column = Array.from(
      card
        .closest("section")
        ?.querySelectorAll<HTMLElement>("[data-card-id]") ?? [],
    );
    const at = column.indexOf(card);
    const near = column[at + 1] ?? (at > 0 ? column[at - 1] : undefined);
    wantedRef.current = { kind: "card", id: near?.dataset.cardId ?? taskId };
  }
  useEffect(() => {
    const want = wantedRef.current;
    if (want === undefined) return;
    const card = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>("[data-card-id]") ?? [],
    ).find((element) => element.dataset.cardId === want.id);
    const target = card?.querySelector<HTMLButtonElement>(
      want.kind === "more"
        ? ".work-card-head > :last-child"
        : ".work-drag-handle, .work-card-done",
    );
    if (card && target?.disabled) return;
    wantedRef.current = undefined;
    (target ?? headingRef.current)?.focus();
    // `page`, `preview`, `busy`, `undos` and `expanded` are not read inside: they are the triggers that run the effect again.
  }, [wantedRef, rootRef, headingRef, page, preview, busy, undos, expanded]);
  return { keepInColumn };
}
