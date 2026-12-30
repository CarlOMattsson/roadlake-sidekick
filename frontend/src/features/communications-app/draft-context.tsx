import { ChevronRightIcon } from "../mcp-apps/ui/icons";
import type { CommunicationsLabels } from "./labels";
import { sourceName } from "./source-labels";
import { SourceQuote } from "./source-section";
import { momentText } from "./sources";
import type { ItemDetail } from "./transport";
import type { SourceText } from "./use-source-text";

/**
 * What the reply answers, over the reply itself where the matter is not beside it: the matter by its title (a tap opens
 * it), where it stands in the owner's or Claude's words, and what the other person wrote while that is kept. With no
 * source text the time the source was last read is said, so a note is never taken for the message itself.
 */
export function DraftContext({
  item,
  text,
  labels,
  brief,
  onOpen,
}: {
  item: ItemDetail;
  text: SourceText;
  labels: CommunicationsLabels;
  /** Only the matter's title: the reply is decided, and what became of it comes first. */
  brief: boolean;
  onOpen: () => void;
}) {
  const t = labels.source;
  const latest = [...text.rows].sort((a, b) =>
    a.kind === b.kind
      ? a.observed_at.localeCompare(b.observed_at)
      : a.kind === "excerpt"
        ? 1
        : -1,
  );
  const row = latest.at(-1);
  return (
    <section className="comm-context" aria-label={labels.answersTo}>
      <button type="button" className="comm-context__matter" onClick={onOpen}>
        <span>{item.title}</span>
        <ChevronRightIcon />
      </button>
      {!brief && item.note ? (
        <p className="comm-context__note">{item.note}</p>
      ) : null}
      {brief ? null : row ? (
        <ul className="comm-list">
          <SourceQuote row={row} ownEnd={false} labels={labels} />
        </ul>
      ) : item.source_kind !== "manual" ? (
        <p className="comm-hint">
          {`${sourceName(item.source_kind, t)} ${
            item.last_checked_at
              ? t.checked(momentText(item.last_checked_at, labels.dateLocale))
              : t.notChecked
          }`}
        </p>
      ) : null}
    </section>
  );
}
