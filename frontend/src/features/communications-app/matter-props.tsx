import { useEffect, useRef, useState } from "react";

import { buttonClass } from "../mcp-apps/ui/button";
import { ChipChoices } from "../mcp-apps/ui/chip-choices";
import { useUncertainWrite } from "../mcp-apps/uncertain-writes";
import { dayAfter, dayText, isDue, nextMonday, weekdaysAfter } from "./days";
import { DiscardedUnknown } from "./draft-notices";
import type { CommunicationsLabels } from "./labels";
import { RowMeta, rowLines } from "./queue-row";
import { openedAgain, turnOf } from "./queue-state";
import {
  ATTENTIONS,
  RESPONSIBILITIES,
  type Attention,
  type ItemChangeRow,
  type ItemChanges,
  type ItemDetail,
  type Responsibility,
} from "./transport";
import type { OpenItem } from "./use-open-item";

type Write = (
  changes: ItemChanges,
  clear?: ItemChangeRow["clear"],
) => Promise<"saved" | "stale" | "failed">;

/** The quick days of a date choice, as the owner's calendar days. */
function quickDay(choice: string): string | undefined {
  switch (choice) {
    case "tomorrow":
      return dayAfter(1);
    case "threeDays":
      return weekdaysAfter(3);
    case "nextWeek":
      return nextMonday();
    default:
      return undefined;
  }
}

/** A complete `YYYY-MM-DD` from a date field (a half-typed year is not one). */
function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/**
 * The date field "Välj datum" opens under its chips: the day is written as soon as it is a whole date. Escape or
 * leaving it empty puts it away.
 */
function DayField({
  label,
  min,
  value,
  busy,
  onDay,
  onClose,
}: {
  label: string;
  min?: string;
  value: string;
  busy: boolean;
  onDay: (day: string) => void;
  onClose: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  return (
    <input
      ref={field}
      className="comm-dayfield"
      type="date"
      aria-label={label}
      min={min}
      defaultValue={value}
      disabled={busy}
      onChange={(event) => {
        const day = event.currentTarget.value;
        if (isDay(day)) onDay(day);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    />
  );
}

/** Where the matter stands, in the words of its row in the queue: its links and its source are said further down. */
export function MatterState({
  item,
  labels,
  open,
  ask,
}: {
  item: ItemDetail;
  labels: CommunicationsLabels;
  open: OpenItem;
  ask?: (text: string) => Promise<boolean>;
}) {
  const uncertain = useUncertainWrite("decide_communication_draft", item.id);
  const { status, parts } = rowLines(
    { ...item, contact_name: null },
    labels,
    undefined,
    uncertain,
  );
  // In the queue the group's heading says that it waits on others; here the line does.
  const standing =
    status ??
    (item.state === "open" && turnOf(item) === "others"
      ? { text: labels.turns.others }
      : null);
  return (
    <>
      <div className="comm-item__meta">
        <RowMeta status={standing} parts={parts} context={[]} />
      </div>
      {item.state === "resolved" && item.follow_up_on ? (
        <p className="comm-hint">
          {labels.matterView.followUpEnded(
            dayText(item.follow_up_on, labels.dateLocale),
          )}
        </p>
      ) : null}
      <DiscardedUnknown
        labels={labels}
        item={item}
        drafts={open.read?.drafts ?? []}
        sendMessage={ask}
      />
    </>
  );
}

/** What it needs and who acts, as chips that unfold their choices: how the matter is sorted, under "More about it". */
export function MatterChips({
  item,
  labels,
  busy,
  write,
  onWait,
}: {
  item: ItemDetail;
  labels: CommunicationsLabels;
  busy: boolean;
  write: Write;
  /** The turn goes to someone else, as the button Waiting on others does. */
  onWait: () => void;
}) {
  const m = labels.matterView;
  const needs = labels.attention[item.attention];
  return (
    <div className="comm-chips">
      <ChipChoices
        name={`${m.changeNeeds}: ${needs}`}
        text={needs}
        groupLabel={labels.needs}
        options={ATTENTIONS.map((value) => ({
          value,
          label: labels.attention[value],
        }))}
        value={item.attention}
        busy={busy}
        onChoose={(value) => void write({ attention: value as Attention })}
      />
      <ChipChoices
        name={`${m.changeWho}: ${m.who[item.responsibility]}`}
        text={m.who[item.responsibility]}
        groupLabel={labels.whoActs}
        options={RESPONSIBILITIES.map((value) => ({
          value,
          label: m.who[value],
        }))}
        value={item.responsibility}
        busy={busy}
        onChoose={(value) => {
          if (value === "other") onWait();
          else void write({ responsibility: value as Responsibility });
        }}
      />
    </div>
  );
}

/** What was written, for the receipt, and the write that takes it back. */
export type Answered = {
  message: string;
  undo: { changes: ItemChanges; clear?: ItemChangeRow["clear"] };
};

/** The write that puts back what an answer changed, and nothing else. A reply that was sent had given the turn away. */
function restoring(
  item: ItemDetail,
  changes: ItemChanges,
  clear: ItemChangeRow["clear"] = [],
): Answered["undo"] {
  const touchesDay = "follow_up_on" in changes || clear.length > 0;
  return {
    changes: {
      ...(changes.state
        ? {
            state: item.state,
            ...(item.state === "deferred" && item.deferred_until
              ? { deferred_until: item.deferred_until }
              : {}),
          }
        : {}),
      ...(changes.responsibility
        ? {
            responsibility:
              item.state !== "resolved" && turnOf(item) === "others"
                ? "other"
                : item.responsibility,
          }
        : {}),
      ...(touchesDay && item.follow_up_on
        ? { follow_up_on: item.follow_up_on }
        : {}),
    },
    ...(touchesDay && !item.follow_up_on ? { clear: ["follow_up_on"] } : {}),
  };
}

/** Puts the matter on someone else; with no day of its own it comes back in three weekdays. */
export function waitingOn(
  item: ItemDetail,
  labels: CommunicationsLabels,
): { changes: ItemChanges } & Answered {
  const day =
    item.follow_up_on && !isDue(item.follow_up_on)
      ? item.follow_up_on
      : weekdaysAfter(3);
  const changes: ItemChanges = { responsibility: "other", follow_up_on: day };
  return {
    changes,
    undo: restoring(item, changes),
    message: labels.matterView.waiting(dayText(day, labels.dateLocale)),
  };
}

/**
 * What the owner can answer with. A matter on the owner is resolved, handed to someone else or put aside; one that waits
 * on someone is taken back when they have answered, or resolved. There is one date in both, the day it comes back: a
 * matter on the owner leaves the list until then, one on others stands under them. Under Later and Resolved the answer
 * is Open again.
 */
export function MatterAnswers({
  item,
  labels,
  busy,
  draftWaits = false,
  write,
  onAnswered,
}: {
  item: ItemDetail;
  labels: CommunicationsLabels;
  busy: boolean;
  /** A reply waits for the owner or is on its way: its own answer is then the screen's one primary. */
  draftWaits?: boolean;
  write: Write;
  onAnswered: (answered: Answered) => void;
}) {
  const m = labels.matterView;
  const [picking, setPicking] = useState(false);
  const waits = item.responsibility === "other" || turnOf(item) === "others";
  const follow = item.follow_up_on;
  const text = (day: string) => dayText(day, labels.dateLocale);
  async function answer(
    message: string,
    changes: ItemChanges,
    clear?: ItemChangeRow["clear"],
  ) {
    setPicking(false);
    const undo = restoring(item, changes, clear);
    const result = await write(changes, clear);
    if (result === "saved") onAnswered({ message, undo });
  }
  if (item.state !== "open")
    return (
      <div className="comm-answers">
        <button
          type="button"
          className="sk-btn sk-btn--secondary sk-btn--compact"
          disabled={busy}
          onClick={() => void answer(m.reopened, openedAgain(item))}
        >
          {labels.reopen}
        </button>
      </div>
    );
  function backOn(day: string) {
    if (waits) void answer(m.back(text(day)), { follow_up_on: day });
    else
      void answer(
        m.deferred(text(day)),
        { state: "deferred", deferred_until: day },
        follow ? ["follow_up_on"] : undefined,
      );
  }
  const button = (
    variant: "primary" | "secondary",
    label: string,
    onClick: () => void,
  ) => (
    <button
      type="button"
      className={buttonClass(variant, "sk-btn--compact")}
      disabled={busy}
      onClick={onClick}
    >
      {label}
    </button>
  );
  const main = draftWaits ? "secondary" : "primary";
  const resolve = button(
    waits ? "secondary" : main,
    labels.markResolved,
    () => void answer(m.resolved, { state: "resolved" }),
  );
  return (
    <div className="comm-answers">
      {waits ? (
        <>
          {button(
            main,
            m.answered,
            () =>
              void answer(
                m.backOnYou,
                { responsibility: "me" },
                follow ? ["follow_up_on"] : undefined,
              ),
          )}
          {resolve}
        </>
      ) : (
        <>
          {resolve}
          {button("secondary", labels.turns.others, () => {
            const { changes, message } = waitingOn(item, labels);
            void answer(message, changes);
          })}
        </>
      )}
      <ChipChoices
        name={m.later}
        text={
          waits && follow && !isDue(follow) ? m.back(text(follow)) : m.later
        }
        groupLabel={m.laterGroup}
        chipClassName="sk-btn sk-btn--secondary sk-btn--compact comm-later"
        options={[
          { value: "tomorrow", label: m.days.tomorrow },
          { value: "threeDays", label: m.days.threeDays },
          { value: "nextWeek", label: m.days.nextWeek },
          { value: "pick", label: m.days.pick },
          ...(waits && follow ? [{ value: "none", label: m.days.none }] : []),
        ]}
        value=""
        busy={busy}
        onChoose={(choice) => {
          if (choice === "pick") return setPicking(true);
          if (choice === "none")
            return void answer(m.days.none, {}, ["follow_up_on"]);
          const day = quickDay(choice);
          if (day) backOn(day);
        }}
      />
      {picking ? (
        <div className="comm-chips__day">
          <DayField
            label={labels.deferUntil}
            min={dayAfter(1)}
            value={dayAfter(1)}
            busy={busy}
            onDay={backOn}
            onClose={() => setPicking(false)}
          />
        </div>
      ) : null}
    </div>
  );
}
