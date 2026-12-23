import { useContext, useEffect, useRef, useState } from "react";
import { aiUsageShown } from "../../mcp-apps/ai-usage-shown";
import { ConfirmationNote } from "../../mcp-apps/ui/confirmation-note";
import { ChevronDownIcon } from "../../mcp-apps/ui/icons";
import { RoomMessageContext } from "../../mcp-apps/ui/room-context";
import { ErrorNotice } from "../../mcp-apps/ui/states";
import { usd } from "../../mcp-apps/ui/usd";
import type { WorkAiPlan, WorkAiPlanStep } from "../transport/transport";
import {
  aiLabelsFor,
  approvedWhen,
  needsApproval,
  type AiLabels,
} from "./ai-labels";
import { PlanDraftNotice } from "./ai-plan-draft-notice";
import { AiPlanEditor } from "./ai-plan-editor";
import { PlanChanges } from "./ai-plan-changes";
import { draftStanding, rowsOf } from "./plan-draft";
import type { AiPlanState } from "./use-ai-plan";
import "./ai.css";

/**
 * The Task's AI plan, under its description, in the modes the plan really has:
 * - none: "Ingen plan än." and "Be Claude planera" (a message to Claude; not drawn on a phone) or "Skriv plan" (the phone).
 * - writing: the form (ai-plan-editor.tsx), under the Task's title, so what the plan is for stays in view; once it holds
 *   changes the heading says "Utkast, inte sparat".
 * - a draft left (the form left with changes, plan-draft.ts): under the heading, apart from the plan that is saved,
 *   "Utkast, inte sparat" with "Fortsätt skriva" and "Kasta utkastet", in place of "Skriv plan" and "Ändra planen";
 *   how it stands against the plan saved since is said there (ai-plan-draft-notice.tsx).
 * - waiting for the owner (a draft, or a plan changed since its approval): the state under the heading, then the
 *   decision in one piece: how many Steps Claude does, each of them with its whole instruction, that the owner does the
 *   rest, what it may cost, what approving starts and does not, and "Godkänn planen" last. Nothing of what is approved
 *   is folded away, and the Task it is for is named under the heading. A plan that changed after the owner read or
 *   approved it lists what changed, step by step, under its state (ai-plan-changes.tsx), with "Jag har sett
 *   ändringarna" in the approve button's place until the owner has seen it.
 * - approved: "✓ Godkänd 14:02" and one line of where Claude's Steps stand ("Claude gör 1 av 3 steg · 1 att granska");
 *   "Visa planen" opens the same summary. Each Claude Step's run stands on the Step itself in the list below; where the
 *   server runs Steps, "Kör nästa steg" ("Kör igen" after a failure).
 * With the server runner off nothing of the server's is drawn; the month's AI cost only where the instance shows it.
 */
export function AiPlanCard({
  ai,
  title,
  locale,
  approveOffered,
  confirmsOnPhone = false,
}: {
  ai: AiPlanState;
  title: string;
  locale: string;
  approveOffered: boolean;
  /** The phone asks for its screen lock before approving or running the plan (WorkTransport `confirmsOnPhone`). */
  confirmsOnPhone?: boolean;
}) {
  const a = aiLabelsFor(locale);
  const send = useContext(RoomMessageContext);
  const [planOpen, setPlanOpen] = useState(false);
  const { plan, phase, approval, server, write } = ai;
  // When the form opens or closes, the plan's heading is brought under the strip on top, so the owner sees what the
  // form is for, and after it what was saved, rather than wherever the shorter or longer page left the scroll.
  const section = useRef<HTMLElement>(null);
  const wasOpen = useRef(write.open);
  useEffect(() => {
    if (wasOpen.current === write.open) return;
    wasOpen.current = write.open;
    section.current?.scrollIntoView?.({ block: "start" });
  }, [write.open]);
  // Where there is no Claude to ask (the phone), the owner writes the plan here.
  const writeOffered = write.offered;
  const draft = write.draft;
  if (write.open)
    return (
      <section ref={section} className="work-ai-plan work-ai-plan--editing">
        <h3 className="work-ai-heading">
          {a.heading}
          {draft && (
            <>
              {" "}
              <span className="work-ai-draft-tag">{a.draftTag}</span>
            </>
          )}
        </h3>
        <p className="work-ai-context">{title}</p>
        {ai.readOffered && phase === "loading" && (
          <p role="status" className="work-ai-meta">
            {a.loading}
          </p>
        )}
        {ai.readOffered && phase === "error" && (
          <ErrorNotice
            placement="row"
            locale={locale}
            cause={ai.readError}
            onRetry={ai.retry}
          />
        )}
        {(!ai.readOffered || phase === "ready") && (
          <AiPlanEditor
            plan={plan}
            labels={a}
            status={write.status}
            onSave={write.save}
            onCancel={write.stop}
            draft={draft}
            onDraft={write.keepDraft}
          />
        )}
      </section>
    );
  const waiting = plan ? needsApproval(plan) : false;
  // Approving waits until a change made after the owner read the plan has been opened.
  const approvable = waiting && approveOffered && !ai.changed;
  return (
    <section
      ref={section}
      className="work-ai-plan"
      data-state={phase === "ready" ? plan?.state : undefined}
    >
      <h3>{a.heading}</h3>
      {writeOffered && draft && (
        <PlanDraftNotice
          labels={a}
          saved={phase === "ready" ? plan?.state !== "none" : undefined}
          standing={
            phase === "ready" && plan
              ? draftStanding(draft, rowsOf(plan))
              : undefined
          }
          onResume={write.start}
          onDiscard={() => write.keepDraft(undefined)}
        />
      )}
      {phase === "loading" && (
        <p role="status" className="work-ai-meta">
          {a.loading}
        </p>
      )}
      {phase === "error" && (
        <ErrorNotice
          placement="row"
          locale={locale}
          cause={ai.readError}
          onRetry={ai.retry}
        />
      )}
      {phase === "ready" && plan?.state === "none" && (
        <div className="work-ai-actions">
          <p className="work-ai-meta">{a.none}</p>
          {send && (
            <button
              type="button"
              className="sk-btn--secondary sk-btn--compact work-ai-ask"
              onClick={() => void send(a.askPlanMessage(title, plan.task_id))}
            >
              {a.askPlan}
            </button>
          )}
          {writeOffered && !draft && (
            <button
              type="button"
              className="sk-btn--secondary sk-btn--compact"
              onClick={write.start}
            >
              {a.writePlan}
            </button>
          )}
        </div>
      )}
      {phase === "ready" && plan && plan.state !== "none" && (
        <>
          {/* The Task the approval is for, on the same surface as the button. */}
          {waiting && <p className="work-ai-context">{plan.task_title}</p>}
          {/* A plan changed since its approval with the change listed: the list's heading says so in place of the state. */}
          {!(
            plan.state === "changed_since_approval" && ai.comparison?.diff
          ) && (
            <PlanState
              plan={plan}
              labels={a}
              locale={locale}
              unknown={Boolean(ai.comparison && !ai.comparison.diff)}
            />
          )}
          {write.status === "saved" && waiting && (
            <p role="status" className="work-ai-meta">
              {a.planSaved}
            </p>
          )}
          {ai.comparison?.diff && (
            // What changed comes first: the news, before the whole plan it changed.
            <PlanChanges
              comparison={{ ...ai.comparison, diff: ai.comparison.diff }}
              labels={a}
              locale={locale}
              onSeen={waiting && approveOffered ? ai.showChange : undefined}
              arrive={ai.approval === "conflict"}
            />
          )}
          {waiting || planOpen ? (
            <PlanSummary plan={plan} labels={a} locale={locale} />
          ) : (
            <p className="work-ai-meta">{progressLine(plan, a)}</p>
          )}
          {approvable && approval !== "approved" && (
            // What the approval starts and what it does not, right before the button.
            <p className="work-ai-consequence">
              <strong>{a.approveLead}</strong> {a.approveBounds}{" "}
              {plan.server_runner === "available"
                ? a.approveRunner
                : a.approveClaude}
            </p>
          )}
          {confirmsOnPhone &&
            ((approvable && approval !== "approved") || server.next) && (
              // The phone's own question comes after the tap; said here, by the buttons, so it is no surprise.
              <p className="work-ai-meta work-ai-lock">{a.confirmOnPhone}</p>
            )}
          <ApprovalNotice ai={ai} labels={a} locale={locale} />
          {ai.finished && (
            <p role="status" className="work-visually-hidden">
              {a.runFinished(ai.finished)}
            </p>
          )}
          <div className="work-ai-actions">
            {server.next && (
              <button
                type="button"
                className="sk-btn--secondary sk-btn--compact"
                disabled={server.busy}
                onClick={server.run}
              >
                {server.next.ai_status === "failed" ? a.runAgain : a.run}
              </button>
            )}
            {approvable && (
              <button
                type="button"
                className="sk-btn--primary sk-btn--compact"
                disabled={approval === "busy"}
                onClick={ai.approve}
              >
                {a.approve}
              </button>
            )}
            {!waiting && (
              <button
                type="button"
                className="sk-btn--quiet sk-btn--compact work-ai-fold"
                aria-expanded={planOpen}
                onClick={() => setPlanOpen((open) => !open)}
              >
                {planOpen ? a.hidePlan : a.showPlan}
                <ChevronDownIcon size={16} />
              </button>
            )}
            {send && (
              <button
                type="button"
                className="sk-btn--quiet sk-btn--compact"
                onClick={() => void send(a.changeMessage(title, plan.task_id))}
              >
                {a.change}
              </button>
            )}
            {writeOffered && !draft && (
              <button
                type="button"
                className="sk-btn--quiet sk-btn--compact"
                onClick={write.start}
              >
                {a.editPlan}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/**
 * The plan's state under the heading: "Väntar på ditt godkännande" (what waits for the owner, in the attention colour),
 * "✓ Godkänd 14:02", or "Ändrad efter godkännandet" (the warning, as a changed letter in Kommunikation), which says
 * "Planen har ändrats. Granska hela planen igen." when what changed cannot be shown.
 */
function PlanState({
  plan,
  labels: a,
  locale,
  unknown,
}: {
  plan: WorkAiPlan;
  labels: AiLabels;
  locale: string;
  /** Changed since its approval, with no approved version on this device to compare with. */
  unknown: boolean;
}) {
  if (plan.state === "changed_since_approval")
    return (
      <p className="work-ai-state work-ai-state--changed">
        {unknown ? a.changedUnknown : a.changed}
      </p>
    );
  if (plan.state === "approved" && plan.approved_at)
    return (
      <p className="work-ai-state work-ai-state--approved">
        <span className="work-ai-tick" aria-hidden="true">
          ✓
        </span>
        <span>{a.approvedAt(approvedWhen(plan.approved_at, locale))}</span>
      </p>
    );
  return <p className="work-ai-state work-ai-state--waiting">{a.draft}</p>;
}

/** What the last approval click did: read aloud when it passed, a line (with Reload or Try again) when it did not. */
function ApprovalNotice({
  ai,
  labels: a,
  locale,
}: {
  ai: AiPlanState;
  labels: AiLabels;
  locale: string;
}) {
  const { approval } = ai;
  if (approval === "approved") {
    // Where the server runs AI Steps its "Kör nästa steg" is what comes next; elsewhere Claude takes the next step, and
    // the line says so instead of leaving the owner waiting.
    const claudeNext = !ai.server.runnerOn;
    return (
      <p
        role="status"
        className={claudeNext ? "work-ai-meta" : "work-visually-hidden"}
      >
        {claudeNext ? a.approvedNext : a.approvedNow}
      </p>
    );
  }
  // The answer differs from the version approved: what changed is listed under the plan's state.
  if (approval === "moved")
    return (
      <p role="alert" className="work-ai-consequence">
        {ai.plan && needsApproval(ai.plan) ? a.movedWaiting : a.movedApproved}
      </p>
    );
  // Nothing was approved: the plan is read again by itself, and what changed is listed under its state.
  if (approval === "conflict")
    return (
      <p role="alert" className="work-ai-consequence">
        {a.approveConflict}
      </p>
    );
  if (approval === "forbidden") return <p role="alert">{a.approveForbidden}</p>;
  if (approval === "idle" || approval === "busy") return null;
  // The phone's confirmation gave no yes: nothing was sent, so no retry; the owner presses "Godkänn planen" again.
  if (approval === "declined" || approval === "no_lock")
    return <ConfirmationNote refusal={approval} locale={locale} />;
  // The answer did not come back: the approval may or may not stand. A retry carries the same key, so it never counts twice.
  return (
    <ErrorNotice
      placement="row"
      locale={locale}
      message={a.approveFailed}
      onRetry={approval === "failed" ? ai.approve : undefined}
    />
  );
}

/**
 * The decision in one piece: "Claude gör 1 av 3 steg", each Claude Step by its place in the Task with its whole
 * instruction (what it does, when it is done, what it may use, what it returns, what it asks about, its cap per
 * attempt), "Du gör de andra 2 stegen själv.", and the cost rows.
 */
function PlanSummary({
  plan,
  labels: a,
  locale,
}: {
  plan: WorkAiPlan;
  labels: AiLabels;
  locale: string;
}) {
  const total = plan.steps.length;
  const claude = plan.steps
    .map((entry, index) => ({ entry, number: index + 1 }))
    .filter(({ entry }) => entry.step.performer === "ai");
  return (
    <div className="work-ai-summary-block">
      <p className="work-ai-lead">
        {claude.length > 0
          ? a.claudeDoes(claude.length, total)
          : a.noClaudeSteps}
      </p>
      {claude.length > 0 && (
        <ol className="work-ai-steps">
          {claude.map(({ entry, number }) => (
            <PlanStep
              key={entry.step.id}
              entry={entry}
              number={number}
              labels={a}
              locale={locale}
            />
          ))}
        </ol>
      )}
      {total - claude.length > 0 && claude.length > 0 && (
        <p className="work-ai-meta">{a.ownerDoes(total - claude.length)}</p>
      )}
      {claude.length > 0 && (
        <CostRows
          plan={plan}
          labels={a}
          locale={locale}
          step={claude.length === 1 ? claude[0]?.number : undefined}
        />
      )}
    </div>
  );
}

/** One Claude Step: its number and title, then what it will do, open. */
function PlanStep({
  entry,
  number,
  labels: a,
  locale,
}: {
  entry: WorkAiPlanStep;
  number: number;
  labels: AiLabels;
  locale: string;
}) {
  const { step, ai_spec: spec } = entry;
  return (
    <li className="work-ai-step">
      <p className="work-ai-step-line">
        <span className="work-ai-step-no">{a.stepNumber(number)}</span>
        <span className="work-ai-step-title">{step.title}</span>
      </p>
      {spec && (
        <div className="work-ai-spec">
          <p className="work-ai-goal">{spec.goal}</p>
          {spec.done_when.length > 0 && <p>{a.doneWhen(spec.done_when)}</p>}
          <p>{a.tools(spec.capabilities.map((name) => a.capability[name]))}</p>
          <p>
            {a.output(
              spec.output.format,
              spec.output.max_chars.toLocaleString(locale),
            )}
          </p>
          {spec.stop_and_ask.length > 0 && <p>{a.asks(spec.stop_and_ask)}</p>}
          <p>{a.stepBudget(usd(spec.budget.max_usd, locale))}</p>
        </div>
      )}
    </li>
  );
}

/**
 * The cost as two plain rows: the most one attempt of every Claude Step may cost (each Step's cap per attempt, which the
 * server holds), and the Task's cap. What the Steps have cost so far follows once it is above zero where the server
 * runs them, and the month's sum only where the instance shows AI cost.
 */
function CostRows({
  plan,
  labels: a,
  locale,
  step,
}: {
  plan: WorkAiPlan;
  labels: AiLabels;
  locale: string;
  /** The number of the one Claude Step, so its cap row names the Step it holds for. */
  step?: number;
}) {
  const claude = plan.steps.filter((entry) => entry.ai_spec);
  const perAttempt = claude.reduce(
    (sum, entry) => sum + (entry.ai_spec?.budget.max_usd ?? 0),
    0,
  );
  const server = plan.server_runner === "available";
  return (
    <dl className="work-ai-costs">
      <div>
        <dt>{a.costRun(claude.length, step)}</dt>
        <dd>{usd(perAttempt, locale)}</dd>
      </div>
      <div>
        <dt>{a.costTask}</dt>
        <dd>{usd(plan.task_cap_usd, locale)}</dd>
      </div>
      {server && plan.task_spent_usd > 0 && (
        <div>
          <dt>{a.costSpent}</dt>
          <dd>{usd(plan.task_spent_usd, locale)}</dd>
        </div>
      )}
      {server && aiUsageShown() && (
        <div>
          <dt>{a.costMonth}</dt>
          <dd>
            {a.ofCap(
              usd(plan.month_spent_usd, locale),
              usd(plan.month_cap_usd, locale),
            )}
          </dd>
        </div>
      )}
    </dl>
  );
}

/**
 * An approved plan in one line: "Claude gör 1 av 3 steg" and where those Steps stand ("1 klart · 1 att granska"), or
 * that they start when the owner asks.
 */
function progressLine(plan: WorkAiPlan, a: AiLabels): string {
  const claude = plan.steps.filter((entry) => entry.step.performer === "ai");
  if (claude.length === 0) return a.noClaudeSteps;
  const count = (states: readonly string[]) =>
    claude.filter(
      (entry) => entry.ai_status && states.includes(entry.ai_status),
    ).length;
  const parts = [
    [count(["done"]), a.progress.done],
    [count(["to_review"]), a.progress.review],
    [count(["needs_input"]), a.progress.question],
    [count(["running"]), a.progress.running],
    [count(["failed", "exhausted"]), a.progress.failed],
  ] as const;
  const said = parts.filter(([n]) => n > 0).map(([n, word]) => word(n));
  const lead = a.claudeDoes(claude.length, plan.steps.length);
  return said.length > 0
    ? `${lead} · ${said.join(" · ")}`
    : `${lead} · ${a.notStarted}`;
}
