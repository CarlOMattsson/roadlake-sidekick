import type { ElementType, ReactNode } from "react";

import { buttonClass } from "./button";
import { decisionLabelsFor } from "./decision-labels";
import { ErrorNotice } from "./states";
import "./tokens.css";
import "./family.css";
import "./approve-group.css";

/**
 * A group of suggestions the server marked safe to approve together, with one button for all of them. Each row is a
 * toggle with a square box, ticked while the row is in the group (a round tick means done everywhere in the apps, and
 * nothing here is done yet); a tap takes it out (or back) and the button's count
 * follows ("Godkänn alla 3", "Godkänn 2 valda"). There is no "select all". Which suggestions belong in the group is the
 * server's decision (`bulk`); this component counts nothing on its own, and a suspicious or unsure suggestion never
 * reaches it.
 *
 * `max` caps one confirmation: only the first `max` items form the batch, a line under it says how many of the group are
 * listed, and the rest wait for the next one. Claude's voice mode approves at most three per confirmation, so a view that answers there
 * passes `max={3}`; `groupBatch` gives the same ids to a caller that confirms without drawing the group. A row taken
 * out does not pull in the next item, so nothing moves under the owner's finger.
 *
 * The view owns `excluded` (reset it when the items change), the call, the receipt with Ångra for the whole group, and
 * the card around it (kicker, OpenLink). A choice that is not an approval says so itself: `words` are its button and its
 * failure ("Skapa 3 kort"), `detail` an item's second line (a fact's answer) and `action` a second button beside the first. `busy` holds every control while the approval runs; `failed` puts the
 * failure's line under the button and keeps the group as it was.
 */
export type ApproveGroupItem = { id: string; label: string; detail?: string };

/** What the button says, for a group that is chosen rather than approved. */
export type ApproveWords = {
  approve: (count: number) => string;
  busy: string;
  none: string;
  failed: string;
};

export type GroupBatch = {
  /** The items this confirmation covers, in order. */
  batch: ApproveGroupItem[];
  /** The ids that will be approved: the batch less the rows taken out. */
  ids: string[];
  /** How many items wait beyond the batch. */
  beyond: number;
};

export function groupBatch(
  items: readonly ApproveGroupItem[],
  excluded: ReadonlySet<string>,
  max?: number,
): GroupBatch {
  const size =
    max === undefined
      ? items.length
      : Math.max(0, Math.min(items.length, Math.floor(max)));
  const batch = items.slice(0, size);
  return {
    batch,
    ids: batch.filter((item) => !excluded.has(item.id)).map((item) => item.id),
    beyond: items.length - batch.length,
  };
}

export function ApproveGroup({
  locale,
  title,
  items,
  excluded,
  onToggle,
  onApproveAll,
  busy = false,
  failed = false,
  max,
  headingLevel = 3,
  heading = "card",
  className,
  words,
  action,
}: {
  locale: string;
  /** "3 säkra förslag", "Säkra förslag (3)". */
  title: string;
  items: readonly ApproveGroupItem[];
  excluded: ReadonlySet<string>;
  onToggle: (id: string) => void;
  /** Called with the ids in the batch that are still in the group. */
  onApproveAll: (ids: string[]) => void;
  busy?: boolean;
  failed?: boolean;
  /** At most this many per confirmation (3 where Claude's voice mode answers). */
  max?: number;
  headingLevel?: 2 | 3 | 4;
  /** The title as an inline card's title, or as a section heading in a fullscreen view. */
  heading?: "card" | "section";
  className?: string;
  words?: ApproveWords;
  action?: ReactNode;
}) {
  const t = decisionLabelsFor(locale);
  const { batch, ids, beyond } = groupBatch(items, excluded, max);
  const Heading = `h${headingLevel}` as ElementType;
  const count = ids.length;
  const label = busy
    ? (words?.busy ?? t.approveBusy)
    : count === 0
      ? (words?.none ?? t.group.none)
      : words
        ? words.approve(count)
        : count === items.length
          ? t.group.all(count)
          : t.group.some(count);
  const held = busy || count === 0;

  return (
    <section
      className={className ? `sk-approve ${className}` : "sk-approve"}
      aria-label={title}
      aria-busy={busy || undefined}
    >
      <Heading
        className={
          heading === "card"
            ? "sk-card__title sk-approve__title"
            : "sk-approve__title sk-approve__title--section"
        }
      >
        {title}
      </Heading>
      <ul className="sk-approve__rows">
        {batch.map((item) => {
          const included = !excluded.has(item.id);
          return (
            <li className="sk-approve__item" key={item.id}>
              <button
                type="button"
                className="sk-approve__row"
                aria-pressed={included}
                aria-disabled={busy || undefined}
                onClick={() => {
                  if (!busy) onToggle(item.id);
                }}
              >
                <ChoiceBox ticked={included} />
                <span className="sk-approve__label">
                  {item.label}
                  {item.detail ? (
                    <span className="sk-approve__detail">{item.detail}</span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {beyond > 0 && max !== undefined ? (
        <p className="sk-approve__beyond">
          {t.group.shown(batch.length, items.length)}
        </p>
      ) : null}
      <div className="sk-approve__actions">
        <button
          type="button"
          className={buttonClass("secondary", "sk-btn--compact")}
          aria-busy={busy || undefined}
          aria-disabled={held || undefined}
          onClick={() => {
            if (!held) onApproveAll(ids);
          }}
        >
          {label}
        </button>
        {action}
      </div>
      {failed ? (
        <ErrorNotice
          locale={locale}
          placement="row"
          message={words?.failed ?? t.failedApprove}
        />
      ) : null}
    </section>
  );
}

/** The row's box: filled with a knocked-out tick while the row is in the group, an empty square when it is out. */
function ChoiceBox({ ticked }: { ticked: boolean }) {
  return (
    <svg
      className="sk-approve__box"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      data-ticked={ticked ? "true" : undefined}
    >
      <rect
        className="sk-approve__box-frame"
        x={2}
        y={2}
        width={12}
        height={12}
        rx={2.5}
      />
      {ticked ? (
        <path className="sk-approve__box-tick" d="M4.6 8.3L6.9 10.6L11.4 6" />
      ) : null}
    </svg>
  );
}
