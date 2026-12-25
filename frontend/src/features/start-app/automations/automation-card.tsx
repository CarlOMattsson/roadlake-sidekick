import { useCallback } from "react";

import type { RoomTarget } from "../../mcp-apps/room-types";
import { OpenLink } from "../../mcp-apps/ui/open-link";
import { ErrorNotice, SkeletonRows } from "../../mcp-apps/ui/states";
import { useRead } from "../../mcp-apps/ui/use-read";
import { automationTarget } from "./automations-list";
import type { AutomationLabels } from "./labels";
import {
  approvalNeed,
  factsOf,
  missingText,
  momentText,
  rowMeta,
  stateOf,
  type AutomationRecord,
} from "./model";
import type { AutomationTransport } from "./transport";
import "./automations.css";

/**
 * One automation inline (get_automation in the chat), at most one phone screen high: what it does, when, and where it
 * stands. While it waits for the owner's approval the card says how it handles its suggestions and its limits, and
 * leads to the full view ("Läs allt och godkänn"). It has no Godkänn of its own: an approval covers the whole
 * instruction and every fact, which do not fit a card, so it is given only where all of it can be read. Where the host
 * has no full view to open, the whole detail is drawn instead (room.tsx).
 */
export function AutomationInlineCard({
  api,
  t,
  id,
  initial,
  refreshKey,
  onOpenFull,
}: {
  api: AutomationTransport;
  t: AutomationLabels;
  id: string;
  initial?: AutomationRecord;
  refreshKey?: number;
  onOpenFull: (target: RoomTarget) => void;
}) {
  const read = useCallback(() => api.get(id), [api, id]);
  const [state, retry] = useRead(read, refreshKey, initial);
  if (state.phase !== "ready")
    return (
      <div className="sk-card" aria-busy={state.phase === "reading"}>
        <p className="sk-eyebrow">{t.kicker}</p>
        {state.phase === "reading" ? (
          <SkeletonRows rows={2} glyph={false} />
        ) : (
          <ErrorNotice
            locale={t.dateLocale}
            subject="start:automation"
            cause={state.cause}
            onRetry={retry}
          />
        )}
      </div>
    );
  const record = state.value;
  const asks = approvalNeed(record).kind === "approve" && Boolean(api.approve);
  const facts = Object.fromEntries(
    factsOf(record, t).map((fact) => [fact.key, fact]),
  );
  const standing = standingLine(record, t);
  return (
    <div className="sk-card">
      <p className="sk-eyebrow">{`${t.kicker} · ${rowMeta(record, t)}`}</p>
      <h2 className="sk-card__title">{record.title}</h2>
      <p className="start-automation-purpose" data-short="true">
        {record.purpose}
      </p>
      <p className="sk-card__meta">
        {`${facts.schedule!.value} · ${facts.sources!.label}: ${facts.sources!.value}`}
      </p>
      {asks ? (
        <>
          <p className="start-card-handling">{`${facts.handling!.value}.`}</p>
          <p className="sk-card__meta">
            {[facts.limits!.value, facts.limits!.note]
              .filter(Boolean)
              .map((line) => `${line}.`)
              .join(" ")}
          </p>
        </>
      ) : null}
      {standing ? <p className="sk-card__meta">{standing}</p> : null}
      {asks ? (
        <p className="sk-card__meta">
          {record.apply_mode === "auto_low_risk"
            ? `${t.readBefore} ${t.decideYourself}`
            : t.readBefore}
        </p>
      ) : null}
      <OpenLink
        label={asks ? t.readAndApprove : t.openAutomation}
        onOpen={() => onOpenFull(automationTarget(record))}
      />
    </div>
  );
}

/** Where the approval stands, when the kicker does not already say it all. */
function standingLine(
  record: AutomationRecord,
  t: AutomationLabels,
): string | undefined {
  const need = approvalNeed(record);
  if (need.kind === "archived") return t.archivedNote;
  if (need.kind === "incomplete") return missingText(need.missing, t);
  if (need.kind === "approve")
    return stateOf(record) === "changed" ? t.changedBody : undefined;
  return need.at
    ? t.approvedTitle(momentText(need.at, t.dateLocale, false))
    : undefined;
}
