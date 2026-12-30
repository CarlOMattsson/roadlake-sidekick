import { useState } from "react";

import { buttonClass } from "../../mcp-apps/ui/button";
import { workDate } from "../../mcp-apps/ui/due";
import { Fold } from "../../mcp-apps/ui/fold";
import { MessageBox } from "../../mcp-apps/ui/message-box";
import { useAskClaude } from "../../mcp-apps/use-ask-claude";
import { ErrorNotice } from "../../mcp-apps/ui/states";
import { WebLink } from "../../mcp-apps/ui/web-link";
import { useArrival } from "../../mcp-apps/ui/use-arrival";
import type { Read } from "../../mcp-apps/ui/use-read";
import type { TriageLabels } from "./triage-labels";
import { archivedHere, sourceLink } from "./triage-model";
import type {
  TriageDetail,
  TriageProposal,
  TriageRow,
} from "./triage-transport";
import { ByClaude, cautionsOf, proposalPhrase } from "./triage-words";

/** Why the row cannot be decided or approved, and the way out of it. */
export function RowBlocked({
  row,
  labels: t,
  onAsk,
}: {
  row: TriageRow;
  labels: TriageLabels;
  /** Asks Claude to look at the Task again; absent where the host has no chat. */
  onAsk?: (text: string) => Promise<boolean>;
}) {
  const { state, ask } = useAskClaude(onAsk);
  if (!row.blocked) return null;
  return (
    <MessageBox
      severity="info"
      title={t.blocked[row.blocked]}
      action={
        row.blocked === "stale" && ask && state !== "asked"
          ? {
              label: t.askAgain,
              busy: state === "asking",
              onClick: () => ask(t.askAgainText(row.task.title ?? t.noTitle)),
            }
          : undefined
      }
    >
      {state === "asked" ? t.asked : undefined}
    </MessageBox>
  );
}

/** What has to be met before the next press: newer text, or why the last decision was not saved. */
export function RowNotice({
  newer,
  text,
  labels: t,
  onShowNewer,
}: {
  newer: boolean;
  text: string | undefined;
  labels: TriageLabels;
  onShowNewer: () => void;
}) {
  const arrival = useArrival<HTMLDivElement>(text);
  if (!newer && !text) return null;
  return (
    <div ref={arrival} tabIndex={-1} className="triage-arrival">
      <MessageBox
        severity="warning"
        title={newer ? t.newer : (text ?? "")}
        action={
          newer ? { label: t.showNewer, onClick: onShowNewer } : undefined
        }
      />
    </div>
  );
}

/** Claude's reasoning: the evidence in its own words, the sources with their hosts, and what to think about. */
export function Reasoning({
  row,
  proposal,
  labels: t,
  onOpenLink,
}: {
  row: TriageRow;
  proposal: TriageProposal;
  labels: TriageLabels;
  onOpenLink?: (url: string) => Promise<boolean>;
}) {
  const [failed, setFailed] = useState(false);
  const cautions = cautionsOf(row, t);
  const day = (value: string | null) =>
    workDate(value, new Date(), t.dateLocale, { inline: true });
  const person = proposal.contact_name ?? proposal.person_label;
  const facts = [
    proposal.evidence_on ? t.evidenceFrom(day(proposal.evidence_on)) : null,
    person ? `${t.person} ${person}` : null,
  ].filter((fact) => fact !== null);
  return (
    <section className="triage-claude" aria-label={t.reasoning}>
      <p className="triage-claude__head">
        <ByClaude labels={t} />{" "}
        <strong>{proposalPhrase(proposal, t, new Date())}</strong>
      </p>
      {proposal.evidence ? (
        <p className="triage-claude__evidence">{proposal.evidence}</p>
      ) : null}
      {facts.length > 0 ? (
        <p className="triage-quiet">{facts.join(" · ")}</p>
      ) : null}
      {proposal.next_step ? (
        <p>
          <span className="triage-quiet">{t.nextStep}: </span>
          {proposal.next_step}
        </p>
      ) : null}
      {proposal.sources.length > 0 ? (
        <>
          <h4>{t.sources}</h4>
          <ul className="triage-sources">
            {proposal.sources.map((source, index) => {
              const link = sourceLink(source.url);
              return (
                <li key={`${index}:${source.url}`}>
                  {link ? (
                    <WebLink
                      href={link.href}
                      className="triage-source"
                      onOpenLink={
                        onOpenLink &&
                        ((url) =>
                          void onOpenLink(url).then((ok) => setFailed(!ok)))
                      }
                    >
                      <span className="triage-source__title">
                        {source.title}
                      </span>
                      <span className="triage-quiet">
                        {`${t.sourceKind[source.kind]} · ${link.host}`}
                      </span>
                    </WebLink>
                  ) : (
                    <span className="triage-source">
                      <span>{source.title}</span>
                      <span className="triage-quiet">
                        {`${t.sourceKind[source.kind]} · ${t.linkOutside}`}
                      </span>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {failed ? (
            <p className="triage-quiet" role="alert">
              {t.sourceClosed}
            </p>
          ) : null}
        </>
      ) : null}
      {cautions.length > 0 ? (
        <>
          <h4>{t.think}</h4>
          <ul className="triage-cautions">
            {cautions.map((caution) => (
              <li key={caution}>{caution}</li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** The Task itself, in the owner's words: its description and steps, then Claude's passes folded in. */
export function YourTask({
  row,
  detail,
  labels: t,
  onRetry,
  onOpenTask,
}: {
  row: TriageRow;
  detail: Read<TriageDetail> | undefined;
  labels: TriageLabels;
  onRetry: () => void;
  onOpenTask?: () => void;
}) {
  const [passes, setPasses] = useState(false);
  const { task } = row;
  const value = detail?.phase === "ready" ? detail.value : undefined;
  const due = workDate(task.due_at, new Date(), t.dateLocale, { inline: true });
  const facts = [
    task.project_title ?? task.domain_name,
    due ? t.due(due) : null,
    task.repeats ? t.repeats : null,
  ].filter((fact) => fact !== null);
  return (
    <section className="triage-task" aria-label={t.yourTask}>
      <h4>{t.yourTask}</h4>
      {facts.length > 0 ? (
        <p className="triage-quiet">{facts.join(" · ")}</p>
      ) : null}
      {detail?.phase === "failed" ? (
        <ErrorNotice
          placement="row"
          locale={t.dateLocale}
          message={t.detailFailed}
          onRetry={onRetry}
        />
      ) : value ? (
        <>
          {value.note ? <p className="triage-note">{value.note}</p> : null}
          {value.steps.length > 0 ? (
            <ul className="triage-steps" aria-label={t.steps}>
              {value.steps.map((step, index) => {
                const done = step.status === "completed";
                return (
                  <li key={index} data-done={done || undefined}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <circle cx="12" cy="12" r="8.5" />
                      {done ? <path d="m8 12.5 2.8 2.8L16 9.6" /> : null}
                    </svg>
                    <span>
                      {step.title}
                      {done ? (
                        <span className="work-visually-hidden">
                          {`, ${t.stepDone}`}
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {!value.note && value.steps.length === 0 ? (
            <p className="triage-quiet">{t.noNote}</p>
          ) : null}
        </>
      ) : (
        <p className="triage-wait" aria-hidden="true">
          <span className="sidekick-wait-block" />
          <span className="sidekick-wait-block" />
        </p>
      )}
      {onOpenTask && task.available && !archivedHere(row) ? (
        <button
          type="button"
          className={buttonClass("quiet", "sk-btn--compact triage-task__open")}
          onClick={onOpenTask}
        >
          {t.openTask}
        </button>
      ) : null}
      {value && value.passes.length > 0 ? (
        <>
          <Fold
            text={`${t.passes} (${value.passes.length})`}
            open={passes}
            onToggle={() => setPasses(!passes)}
          />
          {passes ? (
            <ol className="triage-passes">
              {value.passes.map((pass) => (
                <li key={pass.number}>
                  <span>{`${t.pass(pass.number)}: ${t.verdict[pass.verdict]}`}</span>
                  <span className="triage-quiet">
                    {[
                      pass.still_open ? t.stillOpen : null,
                      ...pass.doubts.map((doubt) => t.doubt[doubt]),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              ))}
              <li className="triage-quiet">{t.score(row.score)}</li>
            </ol>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
