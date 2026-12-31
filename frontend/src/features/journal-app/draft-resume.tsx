import { ChevronRightIcon } from "../mcp-apps/ui/icons";
import { holdsWrites } from "../mcp-apps/uncertain-writes";
import { formatShortDateWithYear } from "./dates";
import type { DayWrite } from "./day-write";
import { hasWords, newestFirst } from "./draft-store";
import { MemoryChip } from "./entry-memory";
import type { JournalLabels } from "./labels";
import "./journal.css";

/**
 * "Continue writing": one row for each new entry begun and not saved, newest first, with its title and its day,
 * and marked when it is to be kept out of memory. Drawn
 * only when there is such a draft and no entry is being written; a press opens the form on the draft's day with the text
 * as it was left (`write.resume`, which has `showDay` show that day first when another one is shown).
 *
 * A draft whose save got no answer is not offered for writing: its row says that it is unclear whether the entry was
 * saved, and a press checks (`write.checkDraft`). The row stays when the draft itself is discarded. Saved, the row goes and the day shows the entry; surely not saved, the
 * row offers the draft again, marked "Not saved"; still being saved, or not checkable now, it says so and stays.
 */
export function DraftResume({
  write,
  labels: t,
  today,
  showDay,
}: {
  write: Pick<
    DayWrite,
    "drafts" | "canWrite" | "composing" | "resume" | "uncertain" | "checkDraft"
  >;
  labels: JournalLabels;
  today: string;
  showDay: (date: string, then: () => void) => void;
}) {
  const { canWrite, composing, resume, uncertain, checkDraft } = write;
  const drafts = write.drafts.filter(hasWords);
  // A save whose outcome is open keeps its row after its draft was discarded, named by the title it was sent with.
  const orphans = [...uncertain.values()]
    .filter(
      (open) =>
        holdsWrites(open) &&
        !drafts.some((draft) => draft.date === open.object),
    )
    .map((open) => ({
      date: open.object,
      title: open.title ?? "",
      text: "",
      at: open.at,
      memoryExcluded: false,
    }));
  const rows = newestFirst([...drafts, ...orphans]);
  if (!canWrite || composing || rows.length === 0) return null;
  return (
    <ul className="journal-draft-resume">
      {rows.map((draft) => {
        const title = draft.title.trim() || t.untitledDraft;
        const day = formatShortDateWithYear(draft.date, t.dateLocale, today);
        const open = uncertain.get(draft.date);
        // Kept with the draft: the row says it as the saved entry's row does, and in its name.
        const memory = draft.memoryExcluded && <MemoryChip labels={t} />;
        const memoryName = draft.memoryExcluded
          ? `. ${t.entryOutOfMemory}`
          : "";
        const what = (
          <span className="journal-draft-resume__what">
            {title}
            <span aria-hidden="true"> · </span>
            <time dateTime={draft.date}>{day}</time>
          </span>
        );
        if (holdsWrites(open)) {
          const lead = open?.checkFailed
            ? t.draftCheckFailed
            : open?.state === "in_progress"
              ? t.draftStillSaving
              : t.draftSaveOpen;
          return (
            <li key={draft.date}>
              <button
                type="button"
                className="journal-draft-resume__row"
                data-open=""
                aria-label={`${lead}. ${t.checkDraftName(title, day)}${memoryName}`}
                aria-busy={open?.checking || undefined}
                aria-disabled={open?.checking || undefined}
                onClick={() => {
                  if (!open?.checking) checkDraft(draft.date, draft.title);
                }}
              >
                <span className="journal-draft-resume__lead">{lead}</span>
                {what}
                {memory}
                <span className="journal-draft-resume__act">
                  {open?.checking ? t.checkingStatus : t.checkStatus}
                </span>
              </button>
            </li>
          );
        }
        const lead = open
          ? `${t.draftNotSaved} · ${t.continueWriting}`
          : t.continueWriting;
        return (
          <li key={draft.date}>
            <button
              type="button"
              className="journal-draft-resume__row"
              aria-label={`${open ? `${t.draftNotSaved}. ` : ""}${t.continueWritingName(title, day)}${memoryName}`}
              onClick={() => resume(draft.date, showDay)}
            >
              <span className="journal-draft-resume__lead">{lead}</span>
              {what}
              {memory}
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
