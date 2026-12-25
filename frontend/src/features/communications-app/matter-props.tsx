import { useEffect, useId, useRef, useState } from "react";

import { buttonClass } from "../mcp-apps/ui/button";
import { ChipChoices } from "../mcp-apps/ui/chip-choices";
import { DueText } from "../mcp-apps/ui/due-text";
import { ClockIcon } from "../mcp-apps/ui/icons";
import { dayAfter, dayText, nextMonday, weekdaysAfter } from "./days";
import type { CommunicationsLabels } from "./labels";
import {
  ATTENTIONS,
  RESPONSIBILITIES,
  type Attention,
  type ItemChangeRow,
  type ItemChanges,
  type ItemDetail,
  type Responsibility,
} from "./transport";

type Write = (
  changes: ItemChanges,
  clear?: ItemChangeRow["clear"],
) => Promise<"saved" | "stale" | "failed">;

/** The quick days of a date choice, as the owner's calendar days. */
function quickDay(choice: string): string | undefined {
  switch (choice) {
    case "today":
      return dayAfter(0);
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

/** Where a matter that is not open stands: when it comes back, or when it was resolved and that nothing is followed up. */
export function MatterState({
  item,
  labels,
}: {
  item: ItemDetail;
  labels: CommunicationsLabels;
}) {
  const day = (value: string) => dayText(value, labels.dateLocale);
  if (item.state === "open") return null;
  return (
    <>
      <p className="comm-item__meta">
        {item.state === "deferred" && item.deferred_until
          ? labels.stateLine.deferred(day(item.deferred_until))
          : item.resolved_at
            ? labels.stateLine.resolved(day(item.resolved_at))
            : labels.states[item.state]}
      </p>
      {item.state === "resolved" && item.follow_up_on ? (
        <p className="comm-hint">
          {labels.matterView.followUpEnded(day(item.follow_up_on))}
        </p>
      ) : null}
    </>
  );
}

/**
 * The matter's property chips (design 2026-12-01 §2.3.6, the design system's egenskapschip): what it needs, who acts
 * and when to follow up, each "{value} ⌄" unfolding its choices as chips with a tick on the current one (`ChipChoices`,
 * as in Work). They replace the two selects and the date field. Moving the turn to someone else without a follow-up
 * day proposes one three weekdays on (`onWho` says what was written, for the receipt).
 */
export function MatterChips({
  item,
  labels,
  busy,
  replySent = false,
  write,
  onWho,
}: {
  item: ItemDetail;
  labels: CommunicationsLabels;
  busy: boolean;
  /** The matter's reply has been sent: "Needs a reply" is then what it needed, and the chip asks what it needs now. */
  replySent?: boolean;
  write: Write;
  /** The turn moved; `followUp` is the day proposed with it, if one was. */
  onWho: (from: Responsibility, followUp: string | undefined) => void;
}) {
  const m = labels.matterView;
  const [picking, setPicking] = useState(false);
  const answered = replySent && item.attention === "needs_reply";
  const needs = answered ? m.needsNow : labels.attention[item.attention];
  const follow = item.follow_up_on;
  const followText = follow ? dayText(follow, labels.dateLocale) : "";
  const dayChoices = [
    { value: "today", label: m.days.today },
    { value: "tomorrow", label: m.days.tomorrow },
    { value: "threeDays", label: m.days.threeDays },
    { value: "nextWeek", label: m.days.nextWeek },
    { value: "pick", label: m.days.pick },
    ...(follow ? [{ value: "none", label: m.days.none }] : []),
  ];
  function chooseFollow(choice: string) {
    if (choice === "pick") return setPicking(true);
    setPicking(false);
    if (choice === "none") return void write({}, ["follow_up_on"]);
    const day = quickDay(choice);
    if (day && day !== follow) void write({ follow_up_on: day });
  }
  async function chooseWho(next: string) {
    const to = next as Responsibility;
    const from = item.responsibility;
    const proposed = to === "other" && !follow ? weekdaysAfter(3) : undefined;
    const result = await write({
      responsibility: to,
      ...(proposed ? { follow_up_on: proposed } : {}),
    });
    if (result === "saved") onWho(from, proposed);
  }
  return (
    <div className="comm-chips">
      <ChipChoices
        name={answered ? needs : `${m.changeNeeds}: ${needs}`}
        text={needs}
        groupLabel={labels.needs}
        options={ATTENTIONS.map((value) => ({
          value,
          label: labels.attention[value],
        }))}
        value={answered ? "" : item.attention}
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
        onChoose={(value) => void chooseWho(value)}
      />
      <ChipChoices
        name={follow ? `${m.changeFollowUp}: ${followText}` : m.followUp}
        text={
          <span className="comm-chip-follow">
            <ClockIcon />
            {m.followUp}
            {follow ? (
              <>
                {" "}
                <DueText dueAt={follow} dateLocale={labels.dateLocale} />
              </>
            ) : null}
          </span>
        }
        groupLabel={m.followUp}
        options={dayChoices}
        value=""
        busy={busy}
        onChoose={chooseFollow}
      />
      {picking ? (
        <div className="comm-chips__day">
          <DayField
            label={m.followUp}
            value={follow ?? dayAfter(1)}
            busy={busy}
            onDay={(day) => {
              setPicking(false);
              void write({ follow_up_on: day });
            }}
            onClose={() => setPicking(false)}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * The response row of the decision card (design 2026-12-01 §2.3.7): "Senare ⌄" on the left (secondary: Imorgon,
 * Nästa vecka, Välj datum) and "Löst" on the right, the matter's one primary button. Under Later and Resolved the
 * answer is "Öppna igen". `onAnswered` says what was written, for the receipt.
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
  onAnswered: (changes: ItemChanges) => void;
}) {
  const m = labels.matterView;
  const id = useId();
  const [picking, setPicking] = useState(false);
  async function answer(changes: ItemChanges) {
    setPicking(false);
    const result = await write(changes);
    if (result === "saved") onAnswered(changes);
  }
  if (item.state !== "open")
    return (
      <div className="comm-answers">
        <button
          type="button"
          className="sk-btn sk-btn--secondary sk-btn--compact"
          disabled={busy}
          onClick={() => void answer({ state: "open" })}
        >
          {labels.reopen}
        </button>
      </div>
    );
  return (
    <div className="comm-answers" id={id}>
      <ChipChoices
        name={m.later}
        text={m.later}
        groupLabel={m.laterGroup}
        chipClassName="sk-btn sk-btn--secondary sk-btn--compact comm-later"
        options={[
          { value: "tomorrow", label: m.days.tomorrow },
          { value: "nextWeek", label: m.days.nextWeek },
          { value: "pick", label: m.days.pick },
        ]}
        value=""
        busy={busy}
        onChoose={(choice) => {
          if (choice === "pick") return setPicking(true);
          const day = quickDay(choice);
          if (day) void answer({ state: "deferred", deferred_until: day });
        }}
      />
      <button
        type="button"
        className={buttonClass(
          draftWaits ? "secondary" : "primary",
          "sk-btn--compact comm-resolve",
        )}
        disabled={busy}
        onClick={() => void answer({ state: "resolved" })}
      >
        {labels.markResolved}
      </button>
      {picking ? (
        <div className="comm-chips__day">
          <DayField
            label={labels.deferUntil}
            min={dayAfter(1)}
            value={dayAfter(1)}
            busy={busy}
            onDay={(day) =>
              void answer({ state: "deferred", deferred_until: day })
            }
            onClose={() => setPicking(false)}
          />
        </div>
      ) : null}
    </div>
  );
}
