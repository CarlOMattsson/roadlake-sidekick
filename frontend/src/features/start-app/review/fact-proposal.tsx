import { useRef, useState } from "react";

import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import { ApproveGroup } from "../../mcp-apps/ui/approve-group";
import { buttonClass } from "../../mcp-apps/ui/button";
import { Card } from "../../mcp-apps/ui/card";
import {
  confirmationRefusalOfError,
  confirmationText,
  type ConfirmationRefusal,
} from "../../mcp-apps/ui/confirmation-text";
import type { ReviewViewLabels } from "./labels";
import type { FactProposal } from "./model";
import { isDecidedElsewhere, type ReviewTransport } from "./transport";

/** Facts decided at a time: what a phone's card has room for, and what one confirmation may cover. */
export const FACTS_PER_CHOICE = 3;

/**
 * The facts Claude proposes from a source, where the owner chooses which become cards: three at a time, each with its
 * question and its answer, all chosen until one is tapped away. Nothing is a card before this choice. "Inga av dem"
 * drops the three and goes on. Each choice is its own write, so what was decided stands if the card is left half-way.
 */
export function FactProposalCard({
  api,
  t,
  proposal,
}: {
  api: ReviewTransport;
  t: ReviewViewLabels;
  proposal: FactProposal;
}) {
  const { facts, source } = proposal;
  const [from, setFrom] = useState(0);
  const [created, setCreated] = useState(0);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  // `declined`/`no_lock`: the phone's confirmation gave no yes, so nothing was sent.
  const [state, setState] = useState<
    "idle" | "busy" | "failed" | "elsewhere" | ConfirmationRefusal
  >("idle");
  const key = useRef<PendingKey | undefined>(undefined);
  const batch = facts.slice(from, from + FACTS_PER_CHOICE);
  const part =
    facts.length > FACTS_PER_CHOICE && batch.length > 0
      ? ` · ${t.factsPart(from + 1, from + batch.length, facts.length)}`
      : "";

  function decide(accepted: readonly string[]) {
    if (state === "busy") return;
    const rejected = batch
      .map((fact) => fact.id)
      .filter((id) => !accepted.includes(id));
    key.current = keyFor(
      key.current,
      JSON.stringify([proposal.proposal_id, accepted, rejected]),
    );
    setState("busy");
    api.decide(proposal.proposal_id, accepted, rejected, key.current.key).then(
      () => {
        setCreated((count) => count + accepted.length);
        setFrom(from + batch.length);
        setState("idle");
      },
      (error: unknown) =>
        setState(
          confirmationRefusalOfError(error) ??
            (isDecidedElsewhere(error) ? "elsewhere" : "failed"),
        ),
    );
  }

  const refusal =
    state === "declined" || state === "no_lock" ? state : undefined;
  const meta = source ? t.factsFrom(source.title) : undefined;
  if (batch.length === 0 || state === "elsewhere")
    return (
      <Card
        eyebrow={t.factsKicker}
        title={state === "elsewhere" ? t.decidedElsewhere : t.created(created)}
        aria-label={t.factsKicker}
      >
        <p className="sk-card__meta" role="status">
          {created > 0
            ? t.createdHint
            : state === "elsewhere"
              ? meta
              : t.notCreatedHint}
        </p>
      </Card>
    );
  return (
    <Card
      eyebrow={`${t.factsKicker}${part}`}
      aria-label={t.factsKicker}
      meta={meta}
    >
      <ApproveGroup
        // The next three are a new choice: the focus and the rings start over with them.
        key={from}
        locale={t.dateLocale}
        title={t.factsTitle}
        items={batch.map((fact) => ({
          id: fact.id,
          label: fact.prompt,
          detail: fact.answer,
        }))}
        excluded={excluded}
        onToggle={(id) =>
          setExcluded((now) => {
            const next = new Set(now);
            if (!next.delete(id)) next.add(id);
            return next;
          })
        }
        onApproveAll={decide}
        busy={state === "busy"}
        failed={state === "failed" || refusal !== undefined}
        words={{
          approve: t.create,
          busy: t.creating,
          none: t.noneChosen,
          failed: refusal
            ? confirmationText(refusal, t.dateLocale)
            : t.decideFailed,
        }}
        action={
          <button
            type="button"
            className={buttonClass("quiet", "sk-btn--compact")}
            aria-disabled={state === "busy" || undefined}
            onClick={() => decide([])}
          >
            {t.skip}
          </button>
        }
      />
    </Card>
  );
}
