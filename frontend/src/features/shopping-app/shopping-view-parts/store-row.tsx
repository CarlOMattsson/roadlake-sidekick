import { useId, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import type { ShoppingItem } from "../transport";
import { isDefaultAmount, quantityText } from "../shopping-card";
import { ChevronRightIcon } from "../../mcp-apps/ui/icons";
import { KeyScope } from "../../mcp-apps/ui/key-scope";
import { StatusGlyph } from "../../mcp-apps/ui/status-glyph";
import { boughtOnText, buyAgainUsed, holdUsed, itemMeta } from "./helpers";
import { ItemEditor } from "./item-editor";
import { hasQuickChanges, hasRowPanel, RowMenu, RowQuick } from "./row-quick";
import { heldWord, isHolding, queuedMark, rowFailure } from "./row-parts";
import type { RowEnv } from "./row-parts";
import { RefusedNotice } from "./refused-notice";
import { useRowKeys } from "./use-row-keys";
import "./store-row-keys.css";

/**
 * One large row per item of the store view: the ring marks it bought or open again, a tap on the rest of the row
 * opens its change form. A held row (its receipt, with Ångra, is in the view's bar) stays in its place at its height:
 * `bought` takes the amount's place on the title line and the row is muted. Under the `boughtCount` fold (inPlace false)
 * the same item is a plain bought row.
 */
export function StoreRow({
  item,
  inPlace,
  env,
}: {
  item: ShoppingItem;
  inPlace: boolean;
  env: RowEnv;
}) {
  const { labels: t, held, rowQueue } = env;
  const ring = useRef<HTMLButtonElement>(null);
  const holding = isHolding(item, env, inPlace);
  const amount = isDefaultAmount(item, t.dateLocale)
    ? ""
    : quantityText(item, t.dateLocale);
  // Under the `boughtCount` fold a bought row says the day it was bought; in its place (held) it keeps the meta line it
  // had, so ticking it never changes its height. The folded card (one phone screen) draws the name and amount only;
  // the row opens the rest, as "Show all" and the full list show it.
  const waiting = item.id in env.waiting;
  const rowMeta = env.folded
    ? ""
    : item.purchased && !inPlace
      ? boughtOnText(item, t)
      : itemMeta(item, t);
  // A change waiting for a network is told on the status line under the name, where "bought 2 Nov" stands, and the
  // name and amount keep their own colour: the filled ring and this line carry the state, not a faded row. A held row
  // says it in the room of its quick controls instead (heldWord), so no row moves while the owner is ticking.
  const meta =
    waiting && !holding
      ? rowMeta
        ? `${t.waitingToSync} · ${rowMeta}`
        : t.waitingToSync
      : rowMeta;
  // A row that cannot be changed (an archived list, or a change still in the phone's outbox) cannot be opened either.
  const locked = env.archived || waiting;
  // The ring of a change still waiting there takes it back out of the outbox, so a wrong tap offline can be undone.
  const takesBack = waiting && !env.archived && env.canTakeBack(item.id);
  const ringLocked = env.archived || (waiting && !takesBack);
  // The ring of a waiting purchase undoes it: a correction, not a new purchase. The row has an Undo of its own once the
  // receipt bar, which carries it meanwhile, has gone.
  const undoable = takesBack && item.purchased;
  // An open row can step its amount and move to another list without opening the change form.
  const quick = hasQuickChanges(item, env, Boolean(locked), holding);
  // A held row that had the quick changes keeps their room, unseen, and says `bought` there: its text keeps the width
  // it had, so a long name wraps as before and the row keeps its height.
  const heldSlot =
    holding && !env.archived && Boolean(env.onStep && env.onMove);
  const refused = env.refused[item.id];
  const [menuOpen, setMenuOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // Fullscreen: the rows are one Tab stop, the arrow keys move over them (use-row-keys.ts).
  const { line, onKeyDown, onFocus } = useRowKeys(item, env, quick);
  return (
    <li
      className={`shopping-store-item${holding ? " shopping-held-item" : ""}${
        env.archived ? " shopping-store-item--archived" : ""
      }${waiting ? " shopping-store-item--waiting" : ""}`}
      aria-busy={rowQueue.pending(item.id) > 0 || undefined}
    >
      {/* Arbetes grammar: two sibling buttons, never nested. The ring ticks; the rest of the row opens the
            change form, as a long press, a right click and Shift+F10 do. */}
      <KeyScope
        ref={line}
        className="shopping-store-line"
        // The row's line opens the change form: it takes the shared pointer feedback (row.css), the form under it does not.
        data-sk-row={locked ? undefined : ""}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
      >
        <button
          type="button"
          ref={ring}
          className="shopping-ring"
          disabled={ringLocked}
          aria-label={
            undoable
              ? t.undoBoughtRing(item.name)
              : (item.purchased ? t.markOpen : t.markBought)(item.name)
          }
          onClick={() => {
            // The tip names the ring too: the first tap on one has taught it.
            holdUsed();
            if (item.purchased && !undoable) buyAgainUsed();
            env.onToggle(item);
          }}
        >
          <StatusGlyph
            kind="task"
            status={item.purchased ? "completed" : "todo"}
          />
        </button>
        {/* eslint-disable-next-line jsx-a11y/role-supports-aria-props -- aria-description is an ARIA 1.3 global attribute that this plugin's aria-query data does not know yet; the label files supply the text. */}
        <button
          type="button"
          className="shopping-store-row"
          ref={(node) => env.registerRow(item.id, node)}
          // A row waiting in the phone's outbox (a queued purchase, or an item added offline that the server has not
          // seen yet) cannot be changed until it is sent.
          disabled={locked}
          aria-keyshortcuts="Shift+F10"
          aria-description={env.holdTip}
          // A keyboard activation (detail 0) puts the focus on the form's first field, a tap or click does not.
          onClick={(event: MouseEvent) =>
            env.onOpenEditor(item, event.detail === 0)
          }
          onContextMenu={(event: MouseEvent) => {
            // A long press (or a right click) opens the same form.
            event.preventDefault();
            if (!(item.id in env.waiting)) env.onOpenEditor(item);
          }}
          onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
            if (
              event.key !== "ContextMenu" &&
              !(event.shiftKey && event.key === "F10")
            )
              return;
            event.preventDefault();
            env.onOpenEditor(item, true);
          }}
        >
          <span className="shopping-store-body">
            {/* The name and the amount share one baseline. */}
            <span className="shopping-store-text">
              <span className="shopping-store-name">{item.name}</span>
              {holding && !heldSlot ? (
                <span className="shopping-held" aria-hidden="true">
                  {amount
                    ? `${heldWord(item, env)} · ${amount}`
                    : heldWord(item, env)}
                </span>
              ) : (
                amount && <span className="shopping-store-qty">{amount}</span>
              )}
              {!heldSlot && queuedMark(item, env)}
            </span>
            {/* What the shop needs to know without opening the form: occasion, date, offer, note. */}
            {meta && <span className="shopping-store-meta">{meta}</span>}
          </span>
          {/* The row opens the change form, so it ends in › as Arbetes rows; a row that cannot be opened has none, and
              a row with its own trailing controls leaves the room to them. */}
          {!locked && !quick && (
            <span className="shopping-chevron" aria-hidden="true">
              <ChevronRightIcon />
            </span>
          )}
        </button>
        {undoable && !heldSlot && (
          <button
            type="button"
            className="sk-btn sk-btn--quiet sk-btn--compact shopping-row-undo"
            aria-label={t.undoBoughtNamed(item.name)}
            onClick={() => {
              // Undo goes away with its press, and the row may move back among the open items: the focus follows it.
              env.followRow(item.id, true);
              env.onToggle(item);
            }}
          >
            {t.undoPurchase}
          </button>
        )}
        {quick && (
          <RowQuick
            item={item}
            env={env}
            menuOpen={menuOpen}
            menuId={menuId}
            moreButton={moreButton}
            onToggleMenu={() => setMenuOpen((open) => !open)}
          />
        )}
        {heldSlot && (
          <span className="shopping-quick-held" aria-hidden="true">
            <span className="shopping-quick-held__room">
              <RowQuick
                item={item}
                env={env}
                menuOpen={false}
                menuId={menuId}
                moreButton={moreButton}
                onToggleMenu={() => undefined}
              />
            </span>
            <span className="shopping-held">{heldWord(item, env)}</span>
          </span>
        )}
      </KeyScope>
      {quick && menuOpen && hasRowPanel(item, env) && (
        <RowMenu
          item={item}
          env={env}
          anchor={moreButton}
          menuId={menuId}
          onClose={() => setMenuOpen(false)}
        />
      )}
      {((inPlace || !held[item.id]) && rowFailure(item, env)) ||
        (refused && (
          <RefusedNotice
            labels={t}
            name={item.name}
            refused={refused}
            // The notice goes with its press: the focus goes to the ring, which stays.
            // An archived list takes no tick, so it offers no new try.
            onRetry={
              env.archived
                ? undefined
                : () => {
                    ring.current?.focus({ preventScroll: true });
                    env.onToggle(item);
                  }
            }
            onLeave={() => {
              ring.current?.focus({ preventScroll: true });
              env.onLeaveRefused(item.id);
            }}
          />
        ))}
      {env.editing?.id === item.id && (
        <ItemEditor
          key={`${item.id}:${item.version}`}
          item={item}
          labels={t}
          busy={env.busy}
          focusFirst={env.editorByKey.current}
          contacts={env.contacts}
          lists={env.lists}
          stores={env.stores}
          onCancel={() => env.onCloseEditor(item.id)}
          onSave={(input) =>
            env.onSave(item, input, () => env.onCloseEditor(item.id))
          }
          onTrash={
            env.onTrash &&
            (() => env.onTrash?.(item, () => env.onCloseEditor(item.id)))
          }
        />
      )}
    </li>
  );
}
