import { useId, useState, type ReactNode } from "react";

import { ChevronDownIcon } from "../mcp-apps/ui/icons";
import { dayText } from "./days";
import type { CommunicationsLabels } from "./labels";
import { momentText, type Covered } from "./sources";

/**
 * The coverage in one line: which sources were checked and when, the exception named rather than smoothed over. Never
 * "all clear": without a review it says that nothing is checked.
 */
export function coverageSummary(
  covered: readonly Covered[],
  labels: CommunicationsLabels,
  now: Date = new Date(),
): string {
  const t = labels.source.coverage;
  const only = covered[0];
  if (!only) return t.none;
  const inPart = covered.some((one) => one.review?.not_accessed_note)
    ? t.inPart
    : "";
  if (covered.length > 1) {
    const fresh = covered.filter((one) => one.state === "fresh").length;
    return fresh === covered.length
      ? t.all(fresh) + inPart
      : t.some(fresh, covered.length);
  }
  const name = labels.source.names[only.kind];
  if (!only.review) return t.never(name);
  const when = momentText(only.review.started_at, labels.dateLocale, now);
  return (
    (only.state === "fresh" ? t.fresh(name, when) : t.old(name, when)) + inPart
  );
}

function Source({
  one,
  labels,
}: {
  one: Covered;
  labels: CommunicationsLabels;
}) {
  const t = labels.source.coverage;
  const review = one.review;
  const day = (value: string) => dayText(value, labels.dateLocale);
  const name = [labels.source.names[one.kind], one.account].filter(Boolean);
  return (
    <li className="comm-covered">
      <span className="comm-covered__name">{name.join(" · ")}</span>
      {review ? (
        <>
          <span>
            {labels.source.checked(
              momentText(review.started_at, labels.dateLocale),
            )}
            {" · "}
            {t.window(day(review.window_from), day(review.window_to))}
          </span>
          {review.scope_note ? (
            <span>{`${t.scope} ${review.scope_note}`}</span>
          ) : null}
          {review.not_accessed_note ? (
            <span className="comm-covered__missed">
              {`${t.missed} ${review.not_accessed_note}`}
            </span>
          ) : null}
        </>
      ) : (
        <span>{`${labels.source.notChecked}. ${t.askReview}`}</span>
      )}
    </li>
  );
}

/**
 * What the room covers, last in the open queue: one muted line that unfolds to each source, when
 * it was checked, what was looked at and what could not be reached, and then that Sidekick reads nothing itself. The
 * notes are Claude's own words, drawn as plain text.
 */
export function CoverageLine({
  covered,
  labels,
  children,
}: {
  covered: readonly Covered[];
  labels: CommunicationsLabels;
  /** What can be done about it: the offer of a recurring review. */
  children?: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="comm-coverage">
      <button
        type="button"
        className="comm-coverage__line"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <span>{coverageSummary(covered, labels)}</span>
        <ChevronDownIcon size={16} />
      </button>
      {open ? (
        <div className="comm-coverage__body" id={id}>
          {covered.length > 0 ? (
            <ul
              className="comm-list"
              aria-label={labels.source.coverage.sources}
            >
              {covered.map((one) => (
                <Source
                  key={`${one.kind} ${one.account ?? ""}`}
                  one={one}
                  labels={labels}
                />
              ))}
            </ul>
          ) : null}
          <p>{labels.queueCoverage}</p>
          {children}
        </div>
      ) : null}
    </div>
  );
}
