import type { ShoppingDetail, ShoppingItem } from "../transport";
import type { ShoppingLabels } from "../labels";
import {
  COMPACT_ROWS,
  compactGroups,
  groupByStore,
  storeSpellings,
} from "./helpers";

type Params = {
  labels: ShoppingLabels;
  detail?: ShoppingDetail;
  id: string;
  wanted: Record<string, boolean>;
  /** Purchases waiting in the phone's outbox: drawn in the state that will be sent. */
  waiting?: Record<string, boolean>;
  /** Amounts asked for with the quick steps and not yet answered: drawn at once, by item id. */
  asked?: Record<string, string>;
  held: Record<string, ShoppingItem>;
  /** The items whose own row tells of a purchase that did not get through, by id. */
  refused?: Readonly<Record<string, unknown>>;
  fullscreen: boolean;
  compact: boolean;
  store?: string;
  editOpen: boolean;
  expanded: boolean;
  /** Rows just added: a folded view shows them past its budget, in their group. */
  fresh?: ReadonlySet<string>;
};

/** When an item was bought, in ms; an item with no recorded time counts as the oldest. */
const boughtAt = (item: ShoppingItem) =>
  item.purchased_at ? Date.parse(item.purchased_at) || 0 : 0;

/** What the view draws, derived from the list read, the asked purchases and the open panels. */
export function deriveView({
  labels: t,
  detail,
  id,
  wanted,
  waiting = {},
  asked = {},
  held,
  refused = {},
  fullscreen,
  compact,
  store,
  editOpen,
  expanded,
  fresh,
}: Params) {
  const list = detail?.shopping_list;
  // The items as they are drawn: a purchase or an amount asked for shows at once, before the server has answered,
  // and a purchase waiting in the outbox shows the state it will send.
  const items =
    detail?.items.map((row) => {
      const item = row.id in asked ? { ...row, quantity: asked[row.id]! } : row;
      return item.id in wanted
        ? { ...item, purchased: wanted[item.id]! }
        : item.id in waiting
          ? { ...item, purchased: waiting[item.id]! }
          : item;
    }) ?? [];
  const open = items.filter((item) => !item.purchased);
  const purchased = items.filter((item) => item.purchased);
  // The rows of the open groups: the open items, the bought ones whose Undo still holds (`bought`), and those that could
  // not be put back on the list (their row has something to settle, so it does not hide in the fold), in the list's order.
  const rows = items.filter(
    (item) => !item.purchased || held[item.id]?.purchased || item.id in refused,
  );
  // The `boughtCount` fold: the bought items that are settled, the newest first. A bought item still held with its Undo stands in
  // the open rows and joins the fold only when the time to undo is up, so the count never moves while Undo is offered.
  // The progress (`boughtOf`) counts every bought item, held ones too.
  const settled = purchased
    .filter((item) => !held[item.id]?.purchased && !(item.id in refused))
    .sort((a, b) => boughtAt(b) - boughtAt(a));
  // The store view is shown in fullscreen until "Edit list" opens the forms; it needs a list to show.
  const storeMode =
    (fullscreen || Boolean(store)) && Boolean(list) && !editOpen;
  // "+ Add item" opens the store view, before the first shop (designsystem §3 Skapa), also in an empty list.
  const canAdd = storeMode && !list?.archived;
  // The folded compact view: rows with the name only, no list forms and no hint. "Edit list" in the ⋯ opens the
  // list's own forms. Without a list read yet there is nothing to fold.
  const folded = compact && !fullscreen && !store && Boolean(detail);
  // The folded view stops at the first COMPACT_ROWS open rows until "Show all" lifts the cap (or the list form opens).
  const limited = folded && !expanded && !editOpen;
  // A chosen list whose read has not answered yet: the loading line only, no forms and no hint.
  const reading = Boolean(id) && !list;
  // The shop view names its shop (`storeRemaining`). The filter ignores case, so the spelling the items
  // already use wins over the spelling that was asked for.
  const shopName = storeMode ? store?.trim() || undefined : undefined;
  const shopLabel = shopName
    ? (storeSpellings(items).get(shopName.toLowerCase()) ?? shopName)
    : undefined;
  // The header row's title: the shop with its open count, or else the list name.
  const headerTitle = shopLabel
    ? t.storeRemaining(shopLabel, open.length)
    : list?.name;
  // The open groups, with the held rows in their places. Folded, the rows shown are the first COMPACT_ROWS of
  // the open list; the bought row may be out of sight, so its Undo line goes after the shown rows instead of among them.
  const groups = groupByStore(rows, items);
  // A row just added stands among the shown ones also past the budget, so the card never hides what was typed.
  const shownGroups = compactGroups(
    groups,
    limited ? COMPACT_ROWS : Infinity,
  ).map((group) =>
    limited && fresh?.size
      ? {
          ...group,
          shown: group.rows.filter(
            (row) => group.shown.includes(row) || fresh.has(row.id),
          ),
        }
      : group,
  );
  const shownCount = shownGroups.reduce(
    (sum, group) => sum + group.shown.length,
    0,
  );
  return {
    list,
    items,
    purchased,
    settled,
    rows,
    storeMode,
    canAdd,
    folded,
    limited,
    reading,
    shopLabel,
    headerTitle,
    shownGroups,
    shownCount,
    stores: [...storeSpellings(items).values()],
  };
}
