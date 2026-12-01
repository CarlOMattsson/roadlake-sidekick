import { useEffect, useRef, useState } from "react";
import { ownerDateFormat } from "../mcp-apps/app-timezone";
import { workDate } from "../mcp-apps/ui/due";
import { AppFrame } from "../mcp-apps/ui/layout";
import type { ShoppingLabels } from "./labels";
import { quantityText } from "./shopping-card";
import { OpenLink } from "../mcp-apps/ui/open-link";
import type { ShoppingItem } from "./transport";
import {
  MatchLine,
  type MatchActions,
  type PossibleMatch,
} from "./batch-match";

/**
 * An add_shopping_items result (items) or an update_shopping_item result (one item).
 * list is the list's name when the result carries a non-empty list_name; listId is the list the
 * items belong to, so Open can show that list.
 */
export type BatchSummary = {
  kind: "added" | "updated";
  /** When the list was last written: the newest updated_at of the result's items. */
  at?: string;
  items: ShoppingItem[];
  /** Aligned with items: true when the input was folded into an existing item (merge_duplicates, or put back). */
  merged: boolean[];
  /** Aligned with items: true when the input matched a bought item, which is back on the list (no new row). */
  putBack: boolean[];
  /** Aligned with items: bought items that may be the same as a new row; never merged by the server. */
  matches: PossibleMatch[][];
  list?: string;
  listId?: string;
  /** The list's open items after the write, when the result carries open_count: the `updatedKicker` line. */
  open?: number;
};

/**
 * Rows in a batch card (designsystem §3: at most three rows in an inline card's body). A longer batch shows three names
 * and counts the rest in the Open button's foot ("· N more"); a card with no Open button shows two names and "+N more"
 * as the third row. Either way the card stays at most 240 px high.
 */
const BATCH_ITEM_COUNT = 3;

/** The list_name of a batch or item result, when it is a non-empty string. */
function listNameOf(data: object): string | undefined {
  const name = (data as { list_name?: unknown }).list_name;
  return typeof name === "string" && name.trim() !== "" ? name : undefined;
}

/** The result's open_count, when it is a whole number of zero or more. */
function openCountOf(data: object): number | undefined {
  const count = (data as { open_count?: unknown }).open_count;
  return Number.isInteger(count) && (count as number) >= 0
    ? (count as number)
    : undefined;
}

/** The list_id of a batch's items. Every item of one batch belongs to the same list. */
function listIdOf(items: ShoppingItem[]): string | undefined {
  const id = items[0]?.list_id;
  return typeof id === "string" && id !== "" ? id : undefined;
}

/**
 * Whether the item has an amount to show. The backend stores 1 when no quantity was given, so 1
 * (as "1" or "1.000") is left out and the line names the item only.
 */
function hasAmount(item: ShoppingItem): boolean {
  const value = Number(item.quantity);
  return Number.isFinite(value) && value > 0 && value !== 1;
}

/** "Potatis, 2 kg" when the item has an amount, otherwise the name alone. The batch card uses commas only. */
function batchLine(item: ShoppingItem, locale: string): string {
  return hasAmount(item)
    ? `${item.name}, ${quantityText(item, locale)}`
    : item.name;
}

/** The newest updated_at among the items, the moment the batch was written. */
function writtenAt(items: ShoppingItem[]): string | undefined {
  return items
    .map((item) => (item as { updated_at?: unknown }).updated_at)
    .filter(
      (at): at is string =>
        typeof at === "string" && !Number.isNaN(Date.parse(at)),
    )
    .sort()
    .at(-1);
}

/** "10:22" in the owner's time zone, the clock the list is kept in. */
function clock(at: string, locale: string): string {
  return ownerDateFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(at));
}

/**
 * When the list was written, with its day: the `today` or `yesterday` word and the time, else the short date and the time (the
 * day as every date in the app reads it), so a card read later does not pass yesterday's time off as today's.
 */
function updatedWhen(at: string, t: ShoppingLabels): string {
  const day = workDate(at, new Date(), t.dateLocale, { inline: true });
  const time = clock(at, t.dateLocale);
  return day ? t.dayAt(day, time) : time;
}

/** Recognises a batch result. A list detail has shopping_list and is never a batch. */
export function batchSummary(data: unknown): BatchSummary | undefined {
  if (typeof data !== "object" || data === null || "shopping_list" in data) {
    return undefined;
  }
  const result = data as {
    items?: {
      item: ShoppingItem;
      merged?: boolean;
      put_back?: boolean;
      possible_matches?: PossibleMatch[];
    }[];
    item?: ShoppingItem;
  };
  const list = listNameOf(data);
  const open = openCountOf(data);
  if (Array.isArray(result.items)) {
    const items = result.items.map((added) => added.item);
    const merged = result.items.map((added) => added.merged === true);
    const putBack = result.items.map((added) => added.put_back === true);
    // A result stored before possible_matches existed has none; a put-back or merged row is never asked about.
    const matches = result.items.map((added, index) =>
      Array.isArray(added.possible_matches) && !merged[index]
        ? added.possible_matches
        : [],
    );
    return items.length > 0
      ? {
          kind: "added",
          items,
          merged,
          putBack,
          matches,
          list,
          listId: listIdOf(items),
          at: writtenAt(items),
          open,
        }
      : undefined;
  }
  return result.item
    ? {
        kind: "updated",
        items: [result.item],
        merged: [false],
        putBack: [false],
        matches: [[]],
        list,
        listId: listIdOf([result.item]),
        at: writtenAt([result.item]),
        open,
      }
    : undefined;
}

/** What the owner answered for a row's possible match: the bought row put back instead, or both kept. */
type Answer = { kind: "same"; back: ShoppingItem } | { kind: "kept" };

/**
 * Small inline card after an add or update: the kicker "Shopping · updated", the list's name as the title, one row per item ("Added: Milk" for
 * an added item, "Updated: Milk, now 2 l" for an updated or merged one ("Already there: Milk" without an amount), "Back on the list: Milk"
 * for a bought item the add put back; three at most, then "+N more"), and "Open list" only when the host offers fullscreen. A new row with a
 * possible match (a bought item in another unit or with a similar name) has one line under it that asks, with "Yes, put it back" and "Keep
 * both" when `actions` are given. The full list is not shown here.
 */
export function BatchCard({
  summary,
  labels: t,
  onOpen,
  actions,
  onAnswered,
}: {
  summary: BatchSummary;
  labels: ShoppingLabels;
  onOpen?: () => void;
  actions?: MatchActions;
  /** The owner answered a possible match in the card: a generic sentence for the host model. */
  onAnswered?: (sentence: string) => void;
}) {
  const [answers, setAnswers] = useState<ReadonlyMap<number, Answer>>(
    () => new Map(),
  );
  // The row whose question was just answered takes the focus, so it does not fall to the page when the buttons go.
  const [focusRow, setFocusRow] = useState<number | undefined>(undefined);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (focusRow === undefined) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-row="${focusRow}"]`)
      ?.focus();
  }, [focusRow]);
  function answer(index: number, value: Answer) {
    setAnswers((prev) => new Map(prev).set(index, value));
    setFocusRow(index);
    onAnswered?.(
      value.kind === "same" ? t.matchModelNote.same : t.matchModelNote.keepBoth,
    );
  }
  const count = summary.items.length;
  // With an Open button the names left out are counted in its foot ("Open list · 4 more"); without one the
  // last row says "+4 more" instead.
  const shown = summary.items.slice(
    0,
    onOpen || count <= BATCH_ITEM_COUNT
      ? BATCH_ITEM_COUNT
      : BATCH_ITEM_COUNT - 1,
  );
  const more = count - shown.length;
  return (
    <section className="sidekick-shopping shopping-card" aria-label={t.title}>
      <AppFrame mode="inline">
        <div className="shopping-card-body shopping-batch-body sk-card">
          <p className="sk-eyebrow">
            {t.updatedKicker(
              summary.at ? updatedWhen(summary.at, t) : undefined,
              summary.open,
            )}
          </p>
          <h2 className="shopping-card-title sk-card__title">
            {summary.list ?? t.listFallback}
          </h2>
          <ul className="shopping-batch-names" ref={listRef}>
            {shown.map((added, index) => {
              const given = answers.get(index);
              // A row answered "same" is the bought row put back: the new row went to the trash.
              const item = given?.kind === "same" ? given.back : added;
              const putBack =
                given?.kind === "same" || summary.putBack[index] === true;
              const merged = summary.merged[index] === true;
              const updated = summary.kind === "updated";
              // The first possible match only: one question per row keeps the card one screen.
              const match = given ? undefined : summary.matches[index]?.[0];
              // One pattern, outcome prefix then item and detail: `newItemPrefix` (or `updatedPrefix`) with the item and its amount. A
              // merged item (the result's `merged`, a flag without the amount before) is `updatedPrefix` with its amount, or
              // `existedPrefix` and the item without one: whether the amount grew cannot be told from the result. A put-back item
              // is `putBackPrefix` with its amount, as a new one.
              const amount = hasAmount(item)
                ? quantityText(item, t.dateLocale)
                : undefined;
              return [
                <li
                  key={`${index}:${item.id}`}
                  className="shopping-receipt-line"
                  data-row={index}
                  tabIndex={given ? -1 : undefined}
                >
                  {putBack ? (
                    <>
                      <span className="shopping-receipt-label">
                        {t.putBackPrefix}
                      </span>{" "}
                      {batchLine(item, t.dateLocale)}
                    </>
                  ) : updated || merged ? (
                    <>
                      <span className="shopping-receipt-label">
                        {merged && !amount ? t.existedPrefix : t.updatedPrefix}
                      </span>{" "}
                      {amount
                        ? `${item.name}, ${t.nowAmount(amount)}`
                        : item.name}
                    </>
                  ) : (
                    <>
                      <span className="shopping-receipt-label">
                        {t.newItemPrefix}
                      </span>{" "}
                      {batchLine(item, t.dateLocale)}
                    </>
                  )}
                </li>,
                match ? (
                  <MatchLine
                    key={`${index}:match`}
                    match={match}
                    item={added}
                    labels={t}
                    actions={actions}
                    onSame={(back) => answer(index, { kind: "same", back })}
                    onKeepBoth={() => answer(index, { kind: "kept" })}
                  />
                ) : null,
              ];
            })}
            {more > 0 && !onOpen ? <li>{t.moreItems(more)}</li> : null}
          </ul>
          {onOpen ? (
            <OpenLink
              label={t.openList}
              more={more > 0 ? t.hiddenItems(more) : undefined}
              onOpen={onOpen}
            />
          ) : null}
        </div>
      </AppFrame>
    </section>
  );
}
