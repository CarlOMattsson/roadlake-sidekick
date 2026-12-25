import {
  useId,
  useRef,
  useState,
  type ElementType,
  type ReactNode,
} from "react";

import { buttonClass } from "./button";
import { decisionLabelsFor } from "./decision-labels";
import { ChevronRightIcon } from "./icons";
import { ErrorNotice } from "./states";
import { useGroupFit, type RowDrawn } from "./use-card-fit";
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
 *
 * Items with `sets` are approved for all they set, so the owner reads all of it first. The group is measured: where it
 * fits, every row stands whole. Where it does not, the rows are short, and one whose text is cut is out of the group
 * until it is opened ("Läs allt för att ta med"), which takes it in. In a `card` one row is open at a time, and a row
 * that would make the card too high leads to the item's own view instead (`onReview`, "Granska"), as does a row whose
 * `sets` is null: the caller does not hold all of it. Without `onReview` the long row opens in place all the same, and
 * the unknown one stays out of the group.
 */
export type ApproveGroupItem = {
  id: string;
  label: string;
  detail?: string;
  /** What approving sets besides the label, one text each ("Förfaller: fre 27 nov"); null: not all of it is known. */
  sets?: readonly string[] | null;
};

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
  card = false,
  onReview,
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
  /** In an inline card, which keeps its height (items with `sets`). */
  card?: boolean;
  /** Opens one item in its own view (items with `sets`). */
  onReview?: (id: string) => void;
}) {
  const t = decisionLabelsFor(locale);
  const { batch, beyond } = groupBatch(items, excluded, max);
  const root = useRef<HTMLElement | null>(null);
  const rowId = useId();
  // A row is known by its text, so one that changed is read again.
  const textOf = (item: ApproveGroupItem) =>
    JSON.stringify([item.id, item.label, item.sets]);
  const [read, setRead] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<readonly string[]>([]);
  const measured = batch.some((item) => item.sets !== undefined);
  const fit = useGroupFit(
    root,
    JSON.stringify([locale, title, batch.map(textOf), beyond]),
    measured,
    card,
  );
  const states = batch.map((item, i) => {
    const text = textOf(item);
    const known = item.sets !== null;
    const cut = measured && !(known && fit && (fit.whole || !fit.rows[i]?.cut));
    // Without a view of its own to lead to, a row opens in place whatever its height.
    const opens = known && (!onReview || fit?.rows[i]?.opens === true);
    return { text, cut, opens, open: cut && opens && opened.includes(text) };
  });
  const beside = card && states.some((row) => row.open);
  const rows = batch.map((item, i) => {
    const { text, cut, opens, open } = states[i]!;
    const readable = !cut || read.has(text);
    const drawn: RowDrawn | undefined = !measured
      ? undefined
      : fit?.whole
        ? "whole"
        : open
          ? "open"
          : beside && cut
            ? "tight"
            : "short";
    const show = () => {
      if (!opens) return onReview?.(item.id);
      setRead((all) => new Set(all).add(text));
      setOpened((all) => [...(card ? [] : all), text]);
    };
    const hide = () => setOpened((all) => all.filter((one) => one !== text));
    return {
      item,
      drawn,
      cut,
      readable,
      included: readable && !excluded.has(item.id),
      toggle: readable ? () => onToggle(item.id) : show,
      more: open ? hide : show,
      moreLabel: open
        ? t.group.less
        : !opens
          ? t.review
          : readable
            ? t.group.read
            : t.group.readToInclude,
      expanded: opens ? open : undefined,
      leads: opens || onReview !== undefined,
    };
  });
  const ids = rows.filter((row) => row.included).map((row) => row.item.id);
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
      ref={root}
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
        {rows.map(({ item, included, ...row }, i) => (
          <li
            className="sk-approve__item"
            key={item.id}
            data-row={row.drawn}
            data-unknown={item.sets === null || undefined}
          >
            <button
              type="button"
              className="sk-approve__row"
              aria-pressed={included}
              data-unread={!row.readable || undefined}
              aria-disabled={busy || !(row.readable || row.leads) || undefined}
              aria-labelledby={item.sets ? `${rowId}${i}` : undefined}
              aria-describedby={item.sets ? `${rowId}${i}s` : undefined}
              onClick={() => {
                if (!busy) row.toggle();
              }}
            >
              <ChoiceBox ticked={included} />
              <span className="sk-approve__label">
                {row.drawn ? (
                  <span
                    className="sk-approve__name"
                    id={`${rowId}${i}`}
                    data-clamp=""
                  >
                    {item.label}
                  </span>
                ) : (
                  item.label
                )}
                {item.detail ? (
                  <span className="sk-approve__detail">{item.detail}</span>
                ) : null}
                {item.sets?.length ? (
                  <span
                    className="sk-approve__sets"
                    id={`${rowId}${i}s`}
                    data-clamp=""
                  >
                    {item.sets.map((text, n) => (
                      <span key={n}>{text}</span>
                    ))}
                  </span>
                ) : null}
              </span>
            </button>
            {row.cut && row.leads ? (
              <button
                type="button"
                className="sk-approve__more"
                aria-label={`${row.moreLabel}: ${item.label}`}
                aria-expanded={row.expanded}
                onClick={row.more}
              >
                {row.moreLabel}
                {row.expanded === undefined ? <ChevronRightIcon /> : null}
              </button>
            ) : null}
          </li>
        ))}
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
