import { useId, useState } from "react";
import { Fold } from "../mcp-apps/ui/fold";
import { formatShortDateWithWeekday, formatTime } from "./dates";
import { DoneGroup } from "./done-section";
import type { JournalLabels } from "./labels";
import type { JournalCommunications } from "./transport";
import "./journal.css";

/**
 * The fold row's meta, «2 öppna · 1 löst»: the nonzero parts only, never breaking inside a part (no-break
 * spaces; a line breaks before «·»). Empty when no matter was touched.
 */
export function communicationsCountLine(
  communications: JournalCommunications,
  t: JournalLabels,
): string {
  const { ongoing, resolved } = communications.counts;
  return [
    ongoing > 0 ? t.mattersOngoingCount(ongoing) : "",
    resolved > 0 ? t.mattersResolvedCount(resolved) : "",
  ]
    .filter(Boolean)
    .map((part) => part.replace(/ /g, "\u00a0"))
    .join(" · ");
}

/**
 * «Kommunikation»: the Communications matters touched on the day (made, changed, or a draft saved), as a fold of its
 * own beside «Gjort» since it holds what moved, not only what finished. Folded by default, with the count split into
 * open and resolved. Open: one row per matter, earliest first: its title and one meta line, «09:12 · Öppet · Anna
 * Andersson · Höstens upphandling»: the time, the state in the room's own words («Öppet», «Löst», «Senare, tillbaka
 * tors 3 dec»), then the person, project and task it concerns where the actor may read them, so a matter that takes
 * weeks can be found by who and what it is about. Where the shell can open the Communications room
 * (`onOpenMatter`) a row opens that matter; otherwise it is plain text. Nothing when no matter was touched.
 */
export function CommunicationsSection({
  communications,
  labels: t,
  open,
  onToggle,
  onOpenMatter,
  level = "h3",
}: {
  communications: JournalCommunications;
  labels: JournalLabels;
  open: boolean;
  onToggle: () => void;
  /** Present where the shell can open the Communications room on a matter. Absent: the rows are plain text. */
  onOpenMatter?: (id: string) => void;
  /** The heading level of the fold row: a week view lists days under h3, so its fold is an h4. */
  level?: "h3" | "h4";
}) {
  const Heading = level;
  const id = useId();
  const [whole, setWhole] = useState(false);
  const line = communicationsCountLine(communications, t);
  if (!line) return null;
  const { ongoing, resolved } = communications.counts;
  const status = (matter: JournalCommunications["matters"][number]) =>
    matter.state === "resolved"
      ? t.matterResolved
      : matter.state === "deferred"
        ? matter.deferred_on
          ? t.matterLaterBack(
              formatShortDateWithWeekday(matter.deferred_on, t.dateLocale),
            )
          : t.matterLater
        : t.matterOngoing;
  return (
    <section className="journal-done journal-matters" aria-label={t.matters}>
      <Heading>
        <Fold text={t.matters} meta={line} open={open} onToggle={onToggle} />
      </Heading>
      {open && (
        <DoneGroup
          id={`${id}matters`}
          label={t.mattersList}
          hideLabel
          whole={whole}
          onWhole={() => setWhole((current) => !current)}
          labels={t}
          unsent={ongoing + resolved - communications.matters.length}
          rows={communications.matters.map((matter) => {
            const about = [
              matter.contact_name,
              matter.project_title,
              matter.task_title,
            ].filter(Boolean);
            return {
              key: matter.id,
              row: (
                <>
                  <span className="sk-row-primary">{matter.title}</span>
                  <span className="journal-entry-meta">
                    <time dateTime={matter.touched_at}>
                      {formatTime(matter.touched_at, t.dateLocale)}
                    </time>
                    {` · ${[status(matter), ...about].join(" · ")}`}
                  </span>
                </>
              ),
              ...(onOpenMatter
                ? {
                    onOpen: () => onOpenMatter(matter.id),
                    openLabel: t.matterOpen(matter.title),
                  }
                : {}),
            };
          })}
        />
      )}
    </section>
  );
}
