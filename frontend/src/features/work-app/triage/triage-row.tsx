import { useId, type ReactNode } from "react";

import { buttonClass } from "../../mcp-apps/ui/button";
import type { TriageActions } from "./triage-actions";
import { inGroup } from "./triage-group";
import type { TriageLabels } from "./triage-labels";
import { approvable, decidable, isDecided, readFirst } from "./triage-model";
import type { TriageState } from "./triage-state";
import type { TriageRow } from "./triage-transport";
import { ByClaude, cautionsOf, proposalPhrase } from "./triage-words";
import { outcomeWord } from "./use-triage";

/** A closed row names this many things to think about; the opened row has them all. */
const CAUTIONS_SHOWN = 2;

/**
 * One row of the review: the owner's title, what Claude says about it in one line, then where it belongs and what
 * speaks against it. The whole text opens the row. Beside it, on the row the review stands on (or the pointer is over),
 * the two quick decisions, in a place that is held on every row so nothing moves; a decided row has its outcome and
 * Undo there instead and stays where it was.
 */
export function TriageRowItem({
  row,
  state,
  actions,
  labels: t,
  quick,
  undoable,
  onStand,
  children,
}: {
  row: TriageRow;
  state: TriageState;
  actions: TriageActions;
  labels: TriageLabels;
  /** The layout has room for the quick decisions beside a closed row, and decisions can be made here. */
  quick: boolean;
  undoable: boolean;
  onStand: (open: boolean) => void;
  /** The opened row's content. */
  children?: ReactNode;
}) {
  const id = useId();
  const { task, proposal } = row;
  const current = state.currentId === row.item_id;
  const open = state.openId === row.item_id;
  const title = task.title ?? t.noTitle;
  const decided = isDecided(row);
  const cautions = decided ? [] : cautionsOf(row, t);
  const more = cautions.length - CAUTIONS_SHOWN;
  const stuck = !decided && !decidable(row) && row.blocked;
  const place = task.project_title ?? task.domain_name;
  const meta = [
    place,
    stuck && row.blocked === "stale" ? t.staleShort : null,
    stuck && row.blocked === "unavailable" ? t.blocked.unavailable : null,
    ...(stuck ? [] : cautions.slice(0, CAUTIONS_SHOWN)),
    !stuck && more > 0 ? `+${more}` : null,
  ].filter((part) => part !== null);
  const saving = state.busy?.itemId === row.item_id ? state.busy.what : null;
  return (
    <li
      className="triage-row"
      data-triage-row={row.item_id}
      data-current={current || undefined}
      data-open={open || undefined}
      data-state={row.state}
      aria-busy={saving !== null || undefined}
    >
      <div className="triage-row__head">
        <button
          type="button"
          className="triage-row__toggle"
          data-triage-toggle
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-current={current || undefined}
          tabIndex={current ? 0 : -1}
          onClick={() => onStand(!open)}
        >
          <span className="triage-row__title">{title}</span>
          {proposal ? (
            <span className="triage-row__claude">
              <ByClaude labels={t} />{" "}
              <strong>{proposalPhrase(proposal, t, new Date())}</strong>
              {proposal.short ? <> {proposal.short}</> : null}
            </span>
          ) : null}
          {meta.length > 0 ? (
            <span className="triage-row__meta">{meta.join(" · ")}</span>
          ) : null}
        </button>
        {decided ? (
          <div className="triage-row__side">
            <span className="triage-row__outcome">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d={
                    row.state === "rejected"
                      ? "M6.5 6.5l11 11M17.5 6.5l-11 11"
                      : "m5 12.5 4.5 4.5L19 7.5"
                  }
                />
              </svg>
              <span>
                {outcomeWord(row, t)}
                {row.state === "changed" ? ` · ${t.yourChoice}` : ""}
              </span>
            </span>
            {inGroup(row) ? (
              <span className="triage-quiet">{t.inGroup}</span>
            ) : undoable ? (
              <button
                type="button"
                className={buttonClass("quiet", "sk-btn--compact")}
                tabIndex={current ? 0 : -1}
                aria-label={`${t.undo}: ${title}`}
                aria-keyshortcuts="u"
                aria-busy={saving !== null || undefined}
                onClick={() => actions.press("undo", row)}
              >
                {saving ? t.saving : t.undo}
              </button>
            ) : null}
          </div>
        ) : quick && !open && decidable(row) && !readFirst(row) ? (
          <div className="triage-row__side triage-row__side--quick">
            {(["approve", "reject"] as const).map((what) =>
              what === "approve" && !approvable(row) ? null : (
                <button
                  key={what}
                  type="button"
                  className={buttonClass("secondary", "sk-btn--compact")}
                  tabIndex={current ? 0 : -1}
                  aria-label={`${t[what]}: ${title}`}
                  aria-keyshortcuts={what === "approve" ? "a" : "r"}
                  aria-busy={saving === what || undefined}
                  onClick={() => actions.press(what, row)}
                >
                  {saving === what ? t.saving : t[what]}
                </button>
              ),
            )}
          </div>
        ) : null}
      </div>
      {open ? (
        <div id={id} className="triage-open">
          {children}
        </div>
      ) : state.notice?.itemId === row.item_id ? (
        <p className="triage-row__notice">{state.notice.text}</p>
      ) : null}
    </li>
  );
}
