import { ChevronRightIcon } from "../mcp-apps/ui/icons";
import { formatShortDateWithYear } from "./dates";
import type { DayWrite } from "./day-write";
import { newestFirst } from "./draft-store";
import type { JournalLabels } from "./labels";
import "./journal.css";

/**
 * "Continue writing": one row for each new entry begun and not saved, newest first, with its title and its day. Drawn
 * only when there is such a draft and no entry is being written; a press opens the form on the draft's day with the text
 * as it was left (`write.resume`, which has `showDay` show that day first when another one is shown).
 */
export function DraftResume({
  write,
  labels: t,
  today,
  showDay,
}: {
  write: Pick<DayWrite, "drafts" | "canWrite" | "composing" | "resume">;
  labels: JournalLabels;
  today: string;
  showDay: (date: string, then: () => void) => void;
}) {
  const { drafts, canWrite, composing, resume } = write;
  if (!canWrite || composing || drafts.length === 0) return null;
  return (
    <ul className="journal-draft-resume">
      {newestFirst(drafts).map((draft) => {
        const title = draft.title.trim() || t.untitledDraft;
        const day = formatShortDateWithYear(draft.date, t.dateLocale, today);
        return (
          <li key={draft.date}>
            <button
              type="button"
              className="journal-draft-resume__row"
              aria-label={t.continueWritingName(title, day)}
              onClick={() => resume(draft.date, showDay)}
            >
              <span className="journal-draft-resume__lead">
                {t.continueWriting}
              </span>
              <span className="journal-draft-resume__what">
                {title}
                <span aria-hidden="true"> · </span>
                <time dateTime={draft.date}>{day}</time>
              </span>
              <span
                className="journal-draft-resume__chevron"
                aria-hidden="true"
              >
                <ChevronRightIcon />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
