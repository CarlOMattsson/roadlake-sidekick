import { useId, type ReactNode } from "react";
import { useArrival } from "../../mcp-apps/ui/use-arrival";
import { usd } from "../../mcp-apps/ui/usd";
import type { AiLabels } from "./ai-labels";
import type { AiSpec, PlanDiff, SpecPart, StepDiff } from "./plan-review";
import type { PlanComparison } from "./use-ai-plan";

/**
 * What changed in the plan since the owner read or approved it, step by step, under the plan's state: each changed Step
 * by its place and title, then each part that changed as "Tidigare …" and "Nu …" (the instruction, the sources, the
 * cost per attempt), then the Task's cap, and "Övriga steg är oförändrade." when the rest stands. Until the owner has
 * seen it (`unread`) it is framed in the warning colour with "Jag har sett ändringarna" in the approve button's place;
 * after that the same list stays, calm, over the approval.
 */
export function PlanChanges({
  comparison,
  labels: a,
  locale,
  onSeen,
  arrive = false,
}: {
  comparison: PlanComparison & { diff: PlanDiff };
  labels: AiLabels;
  locale: string;
  /** The owner has seen the change; undefined where there is no approval to give. */
  onSeen?: () => void;
  /** An approval ran into the change: the list takes the focus and comes into view. */
  arrive?: boolean;
}) {
  const { diff, since } = comparison;
  const unread = comparison.unread && Boolean(onSeen);
  const titleId = useId();
  const arrival = useArrival<HTMLDivElement>(arrive && unread);
  const title = unread
    ? since === "approval"
      ? a.changedSinceApproval
      : a.changedSinceRead
    : since === "approval"
      ? a.changesSinceApproval
      : a.changesHeading;
  const d = a.diff;
  return (
    <div
      ref={arrival}
      tabIndex={-1}
      className="work-ai-changes"
      data-unread={unread || undefined}
      role={unread ? "group" : undefined}
      aria-labelledby={titleId}
    >
      <p id={titleId} className="work-ai-lead">
        {title}
      </p>
      {diff.task && (
        <Was
          label={d.task}
          before={diff.task.before}
          after={diff.task.after}
          labels={a}
        />
      )}
      {diff.steps.map((step) => (
        <StepChange key={step.id} step={step} labels={a} locale={locale} />
      ))}
      {diff.cap && (
        <Was
          label={d.cap}
          before={usd(diff.cap.before, locale)}
          after={usd(diff.cap.after, locale)}
          labels={a}
        />
      )}
      {diff.description && <p>{d.description}</p>}
      {diff.unchanged > 0 && (
        <p className="work-ai-meta">
          {diff.steps.length > 0 ? d.othersSame : d.stepsSame}
        </p>
      )}
      {unread && (
        <div className="work-ai-actions">
          <button
            type="button"
            className="sk-btn--secondary sk-btn--compact"
            onClick={onSeen}
          >
            {a.showChange}
          </button>
        </div>
      )}
    </div>
  );
}

/** One changed Step: its place and title, what kind of change, and each changed part before and after. */
function StepChange({
  step,
  labels: a,
  locale,
}: {
  step: StepDiff;
  labels: AiLabels;
  locale: string;
}) {
  const d = a.diff;
  const kind =
    step.kind === "added"
      ? d.added(step.ai)
      : step.kind === "removed"
        ? d.removed
        : step.performer
          ? d.performer(step.ai)
          : undefined;
  // A Step that is new to Claude (added, or handed over) shows what Claude is to do.
  const fresh =
    step.after && (step.kind === "added" || step.performer)
      ? step.after
      : undefined;
  return (
    <div className="work-ai-change">
      <p className="work-ai-step-line">
        <span className="work-ai-step-no">{a.stepNumber(step.number)}</span>
        <span className="work-ai-step-title">{step.title}</span>
      </p>
      {kind && <p className="work-ai-change-kind">{kind}</p>}
      {fresh && (
        <div className="work-ai-spec">
          <p className="work-ai-goal">{fresh.goal}</p>
          <p>{a.stepBudget(usd(fresh.budget.max_usd, locale))}</p>
        </div>
      )}
      {step.renamedFrom !== undefined && (
        <Was
          label={d.renamed}
          before={step.renamedFrom}
          after={step.title}
          labels={a}
        />
      )}
      {step.before &&
        step.after &&
        step.parts.map((part) =>
          part === "other" ? (
            <p key={part} className="work-ai-change-kind">
              {d.part.other}
            </p>
          ) : (
            <Was
              key={part}
              label={d.part[part]}
              before={partText(part, step.before!, a, locale)}
              after={partText(part, step.after!, a, locale)}
              labels={a}
            />
          ),
        )}
      {step.note && (
        <Was
          label={d.note}
          before={step.note.before || d.none}
          after={step.note.after || d.none}
          labels={a}
        />
      )}
      {step.actions && (
        <Was
          label={d.actions}
          before={step.actions.before.join(", ") || d.none}
          after={step.actions.after.join(", ") || d.none}
          labels={a}
        />
      )}
    </div>
  );
}

/** One part of a Claude Step's instruction in the words the plan shows it in. */
function partText(
  part: Exclude<SpecPart, "other">,
  spec: AiSpec,
  a: AiLabels,
  locale: string,
): string {
  switch (part) {
    case "goal":
      return spec.goal;
    case "doneWhen":
      return a.doneWhen(spec.done_when);
    case "tools":
      return a.tools(spec.capabilities.map((name) => a.capability[name]));
    case "output":
      return a.output(
        spec.output.format,
        spec.output.max_chars.toLocaleString(locale),
      );
    case "asks":
      return a.asks(spec.stop_and_ask);
    case "budget":
      return usd(spec.budget.max_usd, locale);
  }
}

/** A part before and after: its name, then "Tidigare …" and "Nu …", the earlier one in the quieter colour. */
function Was({
  label,
  before,
  after,
  labels: a,
}: {
  label: string;
  before: ReactNode;
  after: ReactNode;
  labels: AiLabels;
}) {
  return (
    <dl className="work-ai-was">
      <dt>{label}</dt>
      <dd className="work-ai-was-before">
        <span className="work-ai-was-tag">{a.diff.before}</span>
        <span>{before}</span>
      </dd>
      <dd>
        <span className="work-ai-was-tag">{a.diff.after}</span>
        <span>{after}</span>
      </dd>
    </dl>
  );
}
