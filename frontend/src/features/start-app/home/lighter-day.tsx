import { useId, type RefObject } from "react";

import { buttonClass } from "../../mcp-apps/ui/button";
import type { HomeLabels } from "./labels";
import { loadLine, proposalDay } from "./lighter-day-model";
import { LIGHTER_RECORD, type LighterDayState } from "./use-lighter-day";
import "./next-step.css";

/**
 * The lighter day on Start, right under "Nästa steg" and only on a calmer pace with something to propose: how much
 * today holds on one line, then one Task that could move, on the same card as the next step. Its two answers are a
 * secondary and a tertiary, so the page's filled button stays with the next step and leaving the Task is as near as
 * moving it. After "Låt ligga kvar" the card is gone, and "Visa en annan uppgift" stands there for whoever wants it.
 */
export function LighterDayBlock({
  day,
  headingRef,
  t,
  now,
}: {
  day: LighterDayState;
  headingRef: RefObject<HTMLHeadingElement | null>;
  t: HomeLabels;
  now: Date;
}) {
  const id = useId();
  const words = t.lighter;
  const { item, busy } = day;
  const to = item ? proposalDay(item.proposed_date, now, t) : "";
  return (
    <section className="start-home-block start-lighter" aria-labelledby={id}>
      <div className="start-next__head">
        <h3
          className="start-inbox-section"
          id={id}
          ref={headingRef}
          tabIndex={-1}
        >
          {words.heading}
        </h3>
      </div>
      <p className="start-next__why">{loadLine(day.load.today, t)}</p>
      {item ? (
        <div className="sk-card start-next__card" aria-busy={busy || undefined}>
          <div
            className="start-next__live"
            aria-live="polite"
            aria-atomic="true"
          >
            <h4 className="sk-card__title start-next__title">{item.title}</h4>
            <p className="start-next__why">
              <span className="start-next__why-label">{`${words.suggestion}:`}</span>{" "}
              {words.fromTo(proposalDay(item.current_date, now, t), to)}
            </p>
            <p className="start-next__why">
              <span className="start-next__why-label">{`${words.thatDay}:`}</span>{" "}
              {loadLine(item.destination, t)}
            </p>
          </div>
          <div className="start-next__actions" data-sk-record={LIGHTER_RECORD}>
            <button
              type="button"
              className={buttonClass("secondary", "sk-btn--compact")}
              aria-label={words.moveName(item.title, to)}
              disabled={busy}
              onClick={() => day.move(item)}
            >
              {words.move}
            </button>
            <button
              type="button"
              className={buttonClass("quiet", "sk-btn--compact")}
              aria-label={words.keepName(item.title)}
              disabled={busy}
              onClick={() => day.keep(item)}
            >
              {words.keep}
            </button>
          </div>
        </div>
      ) : day.more ? (
        <button
          type="button"
          className="sk-btn--open start-home-open"
          onClick={day.more}
        >
          {words.more}
        </button>
      ) : null}
    </section>
  );
}
