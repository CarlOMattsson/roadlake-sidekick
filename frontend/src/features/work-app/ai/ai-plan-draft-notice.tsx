import { useEffect, useId, useRef, useState } from "react";
import type { AiLabels } from "./ai-labels";

/**
 * A plan form the owner left with changes, on the plan card: "Utkast, inte sparat" in a dashed frame (what is not
 * saved, apart from the plan that is), where it is kept and what still applies, then "Fortsätt skriva" and "Kasta
 * utkastet". Discarding asks first, in place; the safe answer takes the focus, and Keep gives it back.
 */
export function PlanDraftNotice({
  labels: a,
  saved,
  onResume,
  onDiscard,
}: {
  labels: AiLabels;
  /** The Task has a saved plan the draft would change (not state "none"); undefined while the plan is read. */
  saved: boolean | undefined;
  onResume: () => void;
  onDiscard: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const tagId = useId();
  const keep = useRef<HTMLButtonElement>(null);
  const discard = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<"keep" | "discard" | undefined>(undefined);
  useEffect(() => {
    const target = focusAfter.current;
    focusAfter.current = undefined;
    (target === "keep"
      ? keep
      : target === "discard"
        ? discard
        : undefined
    )?.current?.focus();
  }, [asking]);

  function ask(on: boolean) {
    focusAfter.current = on ? "keep" : "discard";
    setAsking(on);
  }

  return (
    <div className="work-ai-draft" role="group" aria-labelledby={tagId}>
      <p id={tagId} className="work-ai-draft-tag">
        {a.draftTag}
      </p>
      {saved !== undefined && (
        <p className="work-ai-meta">{saved ? a.draftChange : a.draftNew}</p>
      )}
      {asking ? (
        <>
          <p className="work-ai-consequence">{a.discardDraftQuestion}</p>
          <div className="work-ai-actions">
            <button
              ref={keep}
              type="button"
              className="sk-btn--secondary sk-btn--compact"
              onClick={() => ask(false)}
            >
              {a.keepDraft}
            </button>
            <button
              type="button"
              className="sk-btn--danger sk-btn--compact"
              onClick={onDiscard}
            >
              {a.discardDraft}
            </button>
          </div>
        </>
      ) : (
        <div className="work-ai-actions">
          <button
            type="button"
            className="sk-btn--secondary sk-btn--compact"
            onClick={onResume}
          >
            {a.resumeDraft}
          </button>
          <button
            ref={discard}
            type="button"
            className="sk-btn--quiet sk-btn--compact"
            onClick={() => ask(true)}
          >
            {a.discardDraft}
          </button>
        </div>
      )}
    </div>
  );
}
