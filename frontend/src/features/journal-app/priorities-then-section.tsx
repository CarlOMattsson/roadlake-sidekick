import { useId } from "react";
import { Fold } from "../mcp-apps/ui/fold";
import type { JournalLabels } from "./labels";
import "./journal.css";

/**
 * «Viktigast då»: what ranked top or important on a past day, from the owner's priorities as they stood when the day
 * ended, as a fold beside «Gjort» and «Kommunikation». Folded by default; open it shows the one line of titles the server
 * sent (`priorities_then`). Nothing when the server sent none (today, no priorities scope, an empty board then).
 */
export function PrioritiesThenSection({
  line,
  labels: t,
  open,
  onToggle,
  level = "h3",
}: {
  line: string;
  labels: JournalLabels;
  open: boolean;
  onToggle: () => void;
  /** The heading level of the fold row: a week view lists days under h3, so its fold is an h4. */
  level?: "h3" | "h4";
}) {
  const Heading = level;
  const id = useId();
  return (
    <section
      className="journal-done journal-then"
      aria-label={t.prioritiesThen}
    >
      <Heading>
        <Fold
          text={t.prioritiesThen}
          open={open}
          onToggle={onToggle}
          controls={id}
        />
      </Heading>
      {open && (
        <p id={id} className="journal-then-line">
          {line}
        </p>
      )}
    </section>
  );
}
