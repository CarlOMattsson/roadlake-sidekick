import { useId, useState } from "react";
import { Fold } from "../mcp-apps/ui/fold";
import { ChevronRightIcon } from "../mcp-apps/ui/icons";
import { ownerToday } from "../mcp-apps/app-timezone";
import { TagChips } from "../mcp-apps/ui/tags";
import type { TagOption } from "../mcp-apps/ui/tag-vocabulary";
import { formatShortDateWithYear, formatTime } from "./dates";
import { linkName, summaryPreview } from "./entry-card";
import { MemoryChip } from "./entry-memory";
import type { JournalLabels } from "./labels";
import type { JournalEntry } from "./transport";
import { useWideFrame } from "./use-wide-frame";
import { useRecordRow } from "../mcp-apps/ui/split-layout";
import "./journal.css";
import "./entry.css";

/** What one row shows of an entry. The link fields are optional: a missing count is not shown. */
export type EntryRowData = Pick<
  JournalEntry,
  "id" | "source_id" | "title" | "summary" | "occurred_at"
> &
  Partial<
    Pick<
      JournalEntry,
      | "contact_ids"
      | "task_ids"
      | "archived"
      | "links"
      | "tags"
      | "journal_date"
      | "memory_excluded"
      | "summary_by"
    >
  >;

export type EntryRowProps = {
  entry: EntryRowData;
  labels: JournalLabels;
  /** Opens the entry. Without it the row is plain content and shows no chevron. */
  onOpen?: () => void;
  /** The tag vocabulary, so a tag reads by its label; without it by its slug. */
  tagVocabulary?: readonly TagOption[];
  /** The row leads with the entry's day instead of its time, for a list that spans days. */
  dated?: boolean;
  /** The entry's write waits in the phone's outbox: its meta line ends with "Väntar…". */
  queued?: boolean;
};

/** How many linked names the meta line names; the rest are counted. */
const ROW_LINK_LIMIT = 2;
/** The tags a row names before it counts the rest: two on a phone, four where the frame is wide. */
const ROW_TAGS_NARROW = 2;
const ROW_TAGS_WIDE = 4;

/**
 * One Journal entry in a day's timeline (designsystem §3, Anteckningsrad): a row with no frame, no surface and no
 * hairlines. The title comes first, then the muted meta "12:30 · Anna Andersson · 1 uppgift" and a two-line
 * excerpt; the entry's tags close the meta line. The chevron sits in the right column on the title's line. The whole
 * row opens the entry; the original text is read in the entry view.
 *
 * Under a long title the summary is folded: a button of its own after the row's, so one press reads the summary in
 * place, word for word, and the focus stays on the fold.
 */
export function EntryRow({
  entry,
  labels: t,
  onOpen,
  tagVocabulary,
  dated = false,
  queued = false,
}: EntryRowProps) {
  const wide = useWideFrame();
  // Beside a split list the row of the entry open in the detail is drawn chosen.
  const recordRow = useRecordRow(
    onOpen ? { room: "journal", view: "entry", id: entry.id } : undefined,
  );
  const time =
    dated && entry.journal_date ? (
      <time dateTime={entry.journal_date}>
        {formatShortDateWithYear(
          entry.journal_date,
          t.dateLocale,
          ownerToday(),
        )}
      </time>
    ) : entry.occurred_at ? (
      <time dateTime={entry.occurred_at}>
        {formatTime(entry.occurred_at, t.dateLocale)}
      </time>
    ) : undefined;
  const meta = metaLine(entry, t);
  const tags = entry.tags ?? [];
  const { shown, folded } = summaryPreview(entry.title, entry.summary);
  const [unfolded, setUnfolded] = useState(false);
  const summaryId = useId();
  // Title first, then the meta line and the excerpt (designsystem §3, one row system). The chevron follows the
  // title in the markup, so the grid puts it in the right column on the title's line.
  const body = (
    <>
      <span className="sk-row-primary">{entry.title}</span>
      {onOpen ? (
        <span className="journal-entry-chevron">
          <ChevronRightIcon />
        </span>
      ) : null}
      {time || meta || tags.length > 0 || queued || entry.memory_excluded ? (
        <span className="journal-entry-meta">
          {/* First, so a long meta line cut at its end never cuts it: what still waits on the phone. */}
          {queued && <span className="sk-queued">{t.queued}</span>}
          {time || meta ? (
            <span className="sk-row-meta">
              {queued ? " · " : null}
              {time}
              {time && meta ? " · " : null}
              {meta}
            </span>
          ) : null}
          {entry.memory_excluded && <MemoryChip labels={t} />}
          {/* A few tags close the meta line; the text before them gives way first (tags.css). */}
          <TagChips
            tags={tags}
            known={tagVocabulary}
            max={wide ? ROW_TAGS_WIDE : ROW_TAGS_NARROW}
            locale={t.dateLocale}
          />
        </span>
      ) : null}
      {shown ? <span className="journal-entry-excerpt">{shown}</span> : null}
    </>
  );
  return (
    <li
      className="journal-entry-row"
      data-navigates={onOpen ? "true" : undefined}
      data-sk-row={onOpen ? "" : undefined}
      {...recordRow}
    >
      {onOpen ? (
        <button type="button" className="journal-entry-card" onClick={onOpen}>
          {body}
        </button>
      ) : (
        <div className="journal-entry-card">{body}</div>
      )}
      {folded ? (
        <>
          <Fold
            className="journal-entry-fold"
            text={
              entry.summary_by === "you" ? t.entryTextLabel : t.summaryLabel
            }
            of={entry.title}
            open={unfolded}
            onToggle={() => setUnfolded((value) => !value)}
            controls={unfolded ? summaryId : undefined}
          />
          {unfolded ? (
            <p id={summaryId} className="journal-entry-excerpt">
              {folded}
            </p>
          ) : null}
        </>
      ) : null}
    </li>
  );
}

/**
 * The metadata after the time: the archived marker first (the out-of-memory marker is its own chip, entry-memory.tsx), then the linked names ("Anna Andersson", from `links`) or,
 * from an older result without names, the contact count; then the Task count. Nonzero parts only; undefined when
 * there is nothing to show.
 */
function metaLine(entry: EntryRowData, t: JournalLabels): string | undefined {
  const parts: string[] = [];
  if (entry.archived) parts.push(t.archived);
  if (entry.links) {
    const names = entry.links
      .slice(0, ROW_LINK_LIMIT)
      .map((link) => linkName(link, t));
    const rest = entry.links.length - names.length;
    if (names.length > 0)
      parts.push(
        rest > 0
          ? `${names.join(", ")} ${t.and} ${t.andMoreCount(rest)}`
          : names.join(", "),
      );
  } else {
    const contacts = entry.contact_ids?.length ?? 0;
    if (contacts > 0) parts.push(t.cardContacts(contacts));
  }
  const tasks = entry.task_ids?.length ?? 0;
  if (tasks > 0) parts.push(t.cardTasks(tasks));
  return parts.length > 0 ? parts.join(" · ") : undefined;
}
