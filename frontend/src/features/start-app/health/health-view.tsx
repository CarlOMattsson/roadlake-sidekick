import { useId, useState, type ReactNode } from "react";

import { workDate } from "../../mcp-apps/ui/due";
import { ChevronDownIcon } from "../../mcp-apps/ui/icons";
import { Row } from "../../mcp-apps/ui/row";
import { ErrorNotice, SkeletonRows } from "../../mcp-apps/ui/states";
import { HeldRow } from "./health-line";
import type { HealthLabels } from "./labels";
import {
  answerRows,
  askedNow,
  healthRows,
  inLocale,
  lastDays,
  noonOf,
  questionsAt,
  momentAt,
  pausedAnswers,
  withoutLastNight,
  type AnswerRow,
  type HealthRead,
  type HealthRow,
} from "./model";
import { stepWord } from "./score-scale";
import { afterRun, notShared } from "./transport";
import { useCheckIn } from "./use-check-in";
import type { HealthState } from "./use-health";
import {
  averageText,
  sessionsText,
  sourceName,
  valueText,
  whenText,
} from "./words";

/**
 * Hälsa: the last seven days beside the owner's own average. Every row shares one row of days, so a day stands in the
 * same column all the way down, the owner's own answers first and what was measured under them. A row opens to its days
 * in words. Nothing here is a goal, a grade or a streak, and no colour says that a value is good or bad.
 */
export function HealthView({
  health,
  t,
  now,
  onCheckIn,
  onSetup,
  sharing,
}: {
  health: HealthState;
  t: HealthLabels;
  now: Date;
  /** Opens the questions of the present part of the day. */
  onCheckIn?: () => void;
  /** Opens the phone's screen about what is read and saved. */
  onSetup?: () => void;
  /** Claude's own switches, where the page is drawn in Claude. */
  sharing?: ReactNode;
}) {
  const { read, failed } = health;
  const asked = read && askedNow(read, now);
  const { next } = useCheckIn(health, asked);
  let body: ReactNode;
  if (read?.held)
    body = (
      <ul className="start-home-links">
        <HeldRow t={t} onOpen={onSetup} />
      </ul>
    );
  else if (read) {
    // Last night's number waits until the morning's questions are answered, skipped or gone: it would colour them.
    const waits =
      asked?.slot === "morning" && next !== undefined && health.record;
    body = (
      <>
        <HealthDays
          read={
            waits
              ? { ...read, measured: withoutLastNight(read.measured, now) }
              : read
          }
          t={t}
          now={now}
        />
        {waits && read.measured ? (
          <p className="start-health-note">{t.nightWaits}</p>
        ) : null}
      </>
    );
  } else if (failed && afterRun(failed.cause))
    body = <p className="start-health-note">{t.afterRun}</p>;
  else if (failed && !notShared(failed.cause))
    body = (
      <ErrorNotice
        locale={t.dateLocale}
        message={t.failed}
        cause={failed.cause}
        onRetry={health.reload}
      />
    );
  else if (!failed)
    body = (
      <div aria-busy="true">
        <SkeletonRows rows={3} glyph={false} />
      </div>
    );
  const asks =
    onCheckIn &&
    health.record &&
    questionsAt(read, momentAt(now).slot).length > 0;
  return (
    <article className="sidekick-start start-health">
      <h2 className="start-inbox-title">{t.title}</h2>
      {asks ? (
        <ul className="start-home-links">
          <Row primary={t.howAreYou} navigates onOpen={onCheckIn} />
        </ul>
      ) : null}
      {pausedAnswers(read) ? (
        <p className="start-health-note">{t.paused}</p>
      ) : null}
      {body}
      {sharing}
      {onSetup && !read?.held ? (
        <ul className="start-home-links">
          <Row primary={t.settings} navigates onOpen={onSetup} />
        </ul>
      ) : null}
      <p className="start-health-note">{t.purpose}</p>
    </article>
  );
}

function HealthDays({
  read,
  t,
  now,
}: {
  read: HealthRead;
  t: HealthLabels;
  now: Date;
}) {
  const days = lastDays(now);
  const own = answerRows(read, now);
  const measured = healthRows(read.measured ?? [], now);
  if (own.length + measured.length === 0)
    return <p className="start-health-note">{t.nothingYet}</p>;
  const weekday = new Intl.DateTimeFormat(t.dateLocale, {
    weekday: "narrow",
    timeZone: "UTC",
  });
  /** The weekdays stand over the first part, on its heading's line. */
  const part = (heading: string, first: boolean, rows: ReactNode) => (
    <section>
      <div className="start-days__head">
        <h3>{heading}</h3>
        {first ? (
          <p className="start-days__axis" aria-hidden="true">
            {days.map((day) => (
              <span key={day}>{weekday.format(noonOf(day))}</span>
            ))}
          </p>
        ) : null}
      </div>
      <ul className="start-days">{rows}</ul>
    </section>
  );
  return (
    <>
      {own.length
        ? part(
            t.ownAnswers,
            true,
            own.map((row) => (
              <OwnRow
                key={row.question.text.en}
                row={row}
                days={days}
                t={t}
                now={now}
              />
            )),
          )
        : null}
      {measured.length
        ? part(
            t.measured,
            own.length === 0,
            measured.map((row) => (
              <MeasuredRow
                key={row.category}
                row={row}
                days={days}
                t={t}
                now={now}
              />
            )),
          )
        : null}
    </>
  );
}

/** One row of the week: its name, its latest value in words, the week as marks (drawn only), and ⌄ to its days. */
function DaysRow({
  name,
  value,
  when,
  average,
  marks,
  list,
  foot,
}: {
  name: string;
  value: string;
  when: string;
  average?: string;
  marks: ReactNode;
  /** The days in words, the latest first: the day, then what stands on it. */
  list: { day: string; text: string; more?: string }[];
  foot?: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <li className="start-days__row">
      <button
        type="button"
        className="start-days__open"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="start-days__words">
          <span className="start-days__meta">{name}</span>{" "}
          <span className="start-days__value">
            {value} <span className="start-days__meta">{when}</span>
          </span>{" "}
          {average ? <span className="start-days__meta">{average}</span> : null}
        </span>
        <span className="start-days__marks" aria-hidden="true">
          {marks}
        </span>
        <ChevronDownIcon />
      </button>
      <div id={id} hidden={!open} className="start-days__list">
        <ul>
          {list.map(({ day, text, more }) => (
            <li key={day}>
              <span className="start-days__meta">{day}</span>{" "}
              <span>
                {text}
                {more ? (
                  <span className="start-days__meta">{` ${more}`}</span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        {foot}
      </div>
    </li>
  );
}

const percent = (part: number) => `${Math.round(part * 100)}%`;

function OwnRow({
  row: { question, days: steps, slot },
  days,
  t,
  now,
}: {
  row: AnswerRow;
  days: string[];
  t: HealthLabels;
  now: Date;
}) {
  const last = steps.findLastIndex((day) => day.length > 0);
  const words = (day: number[]) =>
    day.map((step) => stepWord(question, step, t)).join(", ");
  const span = question.maximum - question.minimum;
  return (
    <DaysRow
      name={[inLocale(question.name, t.dateLocale), slot && t.slot[slot]]
        .filter(Boolean)
        .join(" · ")}
      value={words(steps[last]!.slice(-1))}
      when={workDate(days[last], now, t.dateLocale, { inline: true })}
      marks={steps.map((day, index) => (
        <span key={days[index]}>
          {day.map((step, nth) => (
            <i
              key={nth}
              data-dot=""
              style={{ bottom: percent((step - question.minimum) / span) }}
            />
          ))}
        </span>
      ))}
      list={steps
        .map((day, index) => ({
          day: workDate(days[index], now, t.dateLocale),
          text: words(day),
        }))
        .filter(({ text }) => text)
        .reverse()}
    />
  );
}

/** What has no natural zero to draw from (a pulse): a dot within the week's own span instead of a bar. */
const LEVELS = ["resting_heart_rate", "hrv"];

function MeasuredRow({
  row: { category, latest, soFar, average, days: values },
  days,
  t,
  now,
}: {
  row: HealthRow;
  days: string[];
  t: HealthLabels;
  now: Date;
}) {
  const known = values.flatMap((day) => day?.value ?? []);
  if (average) known.push(average.value);
  const level = LEVELS.includes(category);
  const most = Math.max(...known);
  const least = Math.min(...known);
  // A level's span is at least a fifth of its value, so a beat more or less is not drawn as a leap.
  const span = level ? Math.max(most - least, most * 0.2) : most;
  const low = level ? (most + least - span) / 2 : 0;
  const height = (value: number) => percent((value - low) / span);
  return (
    <DaysRow
      name={t.category[category]}
      value={valueText(category, latest.value, t)}
      when={whenText(latest, now, t)}
      average={average && t.ownAverage(valueText(category, average.value, t))}
      marks={
        <>
          {average ? <b style={{ bottom: height(average.value) }} /> : null}
          {values.map((day, index) => (
            <span key={days[index]}>
              {day === undefined ? null : level ? (
                <i data-dot="" style={{ bottom: height(day.value) }} />
              ) : (
                <i
                  data-so-far={(soFar && day === latest) || undefined}
                  style={{ height: height(day.value) }}
                />
              )}
            </span>
          ))}
        </>
      }
      list={values
        .map((day, index) => ({
          day: workDate(days[index], now, t.dateLocale),
          text: day ? valueText(category, day.value, t) : t.nothingRecorded,
          more: day && sessionsText(day, t),
        }))
        .reverse()}
      foot={
        <p className="start-health-note">
          {averageText(category, average, t)}{" "}
          {t.basis[latest.basis] ? `${t.basis[latest.basis]} ` : null}
          {t.source(
            sourceName(latest.source),
            workDate(latest.read_at, now, t.dateLocale, { inline: true }),
          )}
        </p>
      }
    />
  );
}
