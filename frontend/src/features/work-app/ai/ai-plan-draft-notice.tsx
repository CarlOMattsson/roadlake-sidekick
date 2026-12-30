import { useEffect, useId, useRef, useState } from "react";
import { ChevronDownIcon } from "../../mcp-apps/ui/icons";
import type { AiLabels } from "./ai-labels";
import type { DraftConflict, DraftStanding, StepIntent } from "./plan-draft";

/**
 * A plan form the owner left with changes, on the plan card: "Utkast, inte sparat" in a dashed frame (what is not
 * saved, apart from the plan that is), where it is kept and what still applies, then "Fortsätt skriva" and "Kasta
 * utkastet". Discarding asks first, in place; the safe answer takes the focus, and Keep gives it back.
 *
 * How the draft stands against the plan saved since it was begun (`standing`, plan-draft.ts): other Steps updated are
 * named, and the draft is kept as it is; a Step the draft changed that was changed in the saved plan too turns the
 * frame into "Planen har ändrats sedan du började skriva", with "Jämför versionerna" (the draft's and the saved
 * version of each such Step, side by side in reading order) and "Fortsätt med mitt utkast". Neither version is lost:
 * the draft stays on the device and the saved plan on the server until the owner saves or discards.
 */
export function PlanDraftNotice({
  labels: a,
  saved,
  standing,
  onResume,
  onDiscard,
}: {
  labels: AiLabels;
  /** The Task has a saved plan the draft would change (not state "none"); undefined while the plan is read. */
  saved: boolean | undefined;
  /** The draft against the plan as it now is; undefined while the plan is read. */
  standing?: DraftStanding;
  onResume: () => void;
  onDiscard: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [comparing, setComparing] = useState(false);
  const tagId = useId();
  const compareId = useId();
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

  const conflict = standing?.kind === "conflict" ? standing : undefined;
  const updated =
    standing && standing.kind !== "same" ? standing.updated : undefined;
  const named = (steps: readonly { number: number }[]) =>
    a.stepsNamed(steps.map((step) => step.number));
  return (
    <div
      className="work-ai-draft"
      role="group"
      aria-labelledby={tagId}
      data-conflict={conflict ? true : undefined}
    >
      <p id={tagId} className="work-ai-draft-tag">
        {conflict ? a.draftConflictTitle : a.draftTag}
      </p>
      {conflict ? (
        <p className="work-ai-meta">{a.draftConflictText}</p>
      ) : (
        saved !== undefined && (
          <p className="work-ai-meta">{saved ? a.draftChange : a.draftNew}</p>
        )
      )}
      {!conflict && updated && updated.length > 0 && (
        <p className="work-ai-consequence">{a.draftOthers(named(updated))}</p>
      )}
      {conflict && conflict.conflicts.length > 0 && !asking && (
        <button
          type="button"
          className="sk-btn--quiet sk-btn--compact work-ai-fold work-ai-compare-toggle"
          aria-expanded={comparing}
          aria-controls={comparing ? compareId : undefined}
          onClick={() => setComparing((open) => !open)}
        >
          {comparing ? a.hideCompare : a.compareVersions}
          <ChevronDownIcon size={16} />
        </button>
      )}
      {conflict && comparing && (
        <div id={compareId} className="work-ai-compare">
          {conflict.conflicts.map((step) => (
            <Versions key={step.stepId} step={step} labels={a} />
          ))}
          {conflict.updated.length > 0 && (
            <p className="work-ai-meta">
              {a.alsoUpdated(named(conflict.updated))}
            </p>
          )}
        </div>
      )}
      {asking ? (
        <div data-key-layer="">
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
        </div>
      ) : (
        <div className="work-ai-actions">
          <button
            type="button"
            className="sk-btn--secondary sk-btn--compact"
            onClick={onResume}
          >
            {conflict ? a.continueMine : a.resumeDraft}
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

/** What a version says a Step is: Claude's instruction, or that the owner does it. */
function intentText(intent: StepIntent, a: AiLabels): string {
  return intent.performer === "ai" ? intent.goal : a.ownerDoesStep;
}

/** One Step both versions changed: its place and title, then the draft's version and the saved one. */
function Versions({
  step,
  labels: a,
}: {
  step: DraftConflict;
  labels: AiLabels;
}) {
  return (
    <div className="work-ai-change">
      <p className="work-ai-step-line">
        <span className="work-ai-step-no">{a.stepNumber(step.number)}</span>
        <span className="work-ai-step-title">{step.title}</span>
      </p>
      <dl className="work-ai-versions">
        <dt>{a.mineVersion}</dt>
        <dd>{intentText(step.mine, a)}</dd>
        <dt>{a.savedVersion}</dt>
        <dd>{step.saved ? intentText(step.saved, a) : a.stepGone}</dd>
      </dl>
    </div>
  );
}
