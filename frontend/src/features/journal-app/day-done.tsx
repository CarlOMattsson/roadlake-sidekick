import { useState } from "react";
import { CommunicationsSection } from "./communications-section";
import { DoneSection } from "./done-section";
import type { JournalLabels } from "./labels";
import { PrioritiesThenSection } from "./priorities-then-section";
import type { JournalDay } from "./transport";

/**
 * What the day holds besides its notes: «Gjort» (what was done), «Kommunikation» (the Communications matters
 * touched) and «Viktigast då» (what ranked top or important on a past day), folds each shown only when the day read
 * carries it and has something in it. Each fold stays as the
 * owner left it when the day changes; «Gjort» is keyed by the day so a kind shown in full is back to its first rows.
 */
export function DayDone({
  day,
  labels,
  level,
  onOpenMatter,
}: {
  day: JournalDay;
  labels: JournalLabels;
  /** The heading level of the fold rows: a week view lists days under h3, so its folds are h4. */
  level?: "h3" | "h4";
  /** Present where the shell can open the Communications room: a matter's row then opens it. Absent: plain text. */
  onOpenMatter?: (id: string) => void;
}) {
  const [doneOpen, setDoneOpen] = useState(false);
  const [mattersOpen, setMattersOpen] = useState(false);
  const [thenOpen, setThenOpen] = useState(false);
  return (
    <>
      {day.done && (
        <DoneSection
          key={day.journal_date}
          done={day.done}
          labels={labels}
          level={level}
          open={doneOpen}
          onToggle={() => setDoneOpen((open) => !open)}
        />
      )}
      {day.communications && (
        <CommunicationsSection
          key={`${day.journal_date}:matters`}
          communications={day.communications}
          labels={labels}
          level={level}
          open={mattersOpen}
          onToggle={() => setMattersOpen((open) => !open)}
          onOpenMatter={onOpenMatter}
        />
      )}
      {day.priorities_then && (
        <PrioritiesThenSection
          key={`${day.journal_date}:then`}
          line={day.priorities_then}
          labels={labels}
          level={level}
          open={thenOpen}
          onToggle={() => setThenOpen((open) => !open)}
        />
      )}
    </>
  );
}
