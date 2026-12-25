import { useState } from "react";
import type { WorkLabels } from "../shared/labels";
import { useCutText } from "./use-cut-text";

/** The Task's description: two lines until `descriptionMore` opens it in place; the view starts with it closed. */
export function TaskDescription({
  text,
  labels: t,
}: {
  text: string;
  labels: WorkLabels;
}) {
  const [open, setOpen] = useState(false);
  const { ref, cut } = useCutText<HTMLParagraphElement>(text);
  return (
    <>
      <p
        ref={ref}
        className={
          open
            ? "work-description"
            : "work-description work-description-clamped"
        }
      >
        {text}
      </p>
      {/* Shown when the two drawn lines cut the text (measured; before that, from about two lines of text on),
          and while it is open, so it can be closed again. */}
      {(open || (cut ?? (text.length > 60 || text.split("\n").length > 2))) && (
        // A tertiary text button right after the text it opens, `descriptionMore`. No ›: › says
        // that a row opens a view (DR §4 "Klar"); this one opens the text in place.
        <button
          type="button"
          className="sk-btn--quiet sk-btn--compact work-more-link"
          onClick={() => setOpen((now) => !now)}
        >
          {open ? t.descriptionLess : t.descriptionMore}
        </button>
      )}
    </>
  );
}
