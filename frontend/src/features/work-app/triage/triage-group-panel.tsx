import { useEffect, useId, useRef, type ReactNode } from "react";

import { buttonClass } from "../../mcp-apps/ui/button";
import { KeyScope } from "../../mcp-apps/ui/key-scope";
import { MessageBox } from "../../mcp-apps/ui/message-box";
import { useSettled } from "../../mcp-apps/ui/use-settled";
import { ROW_SETTLE_MS } from "./triage-actions";
import {
  effectsOf,
  examplesOf,
  examplesRead,
  groupsMade,
  offeredIn,
  takesAway,
  type GroupLook,
} from "./triage-group";
import type { TriageLabels } from "./triage-labels";
import { Reasoning, YourTask } from "./triage-open-row";
import {
  groupIsOld,
  heldPage,
  rowsOf,
  type Made,
  type TriageState,
} from "./triage-state";
import type { TriageRow } from "./triage-transport";
import { ByClaude, cautionsOf, proposalPhrase } from "./triage-words";
import type { Triage } from "./use-triage";

/** The example at each place of the server's list, from the strongest to the weakest; a group of two has no typical one. */
const EXAMPLES = ["strongest", "typical", "weakest"] as const;

/** What becomes of the rows, by verdict. An end that takes something away says so on its own line, however few they are. */
function Effects({
  rows,
  labels: t,
}: {
  rows: readonly TriageRow[];
  labels: TriageLabels;
}) {
  return (
    <ul className="triage-effects">
      {effectsOf(rows).map(({ verdict, count }) => (
        <li key={verdict} data-care={takesAway(verdict) || undefined}>
          <strong>{count}</strong>
          <span>
            {t.effect[verdict](count)}
            {takesAway(verdict) ? (
              <span className="triage-quiet">{t.effectNote[verdict]}</span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The same in one line, for the head of the chapter. */
const effectsLine = (rows: readonly TriageRow[], t: TriageLabels) =>
  effectsOf(rows)
    .map(({ verdict, count }) => `${count} ${t.effect[verdict](count)}`)
    .join(", ");

/** Why a waiting row is not in the group: what keeps it from being approved, else what speaks against it. */
function whyLeftOut(row: TriageRow, t: TriageLabels): string {
  if (row.blocked) return t.blocked[row.blocked];
  const cautions = cautionsOf(row, t);
  return cautions.length > 0
    ? t.leftOutWhy(cautions.join(", "))
    : t.leftOutUnsure;
}

/**
 * The chapter as a whole, at the end of its head: the way into its group with what would happen to the rows, and the
 * groups that were approved here with the one place to take them back.
 */
export function GroupHead({
  triage,
  labels: t,
  decides,
  undoable,
  still,
  onUndo,
}: {
  triage: Triage;
  labels: TriageLabels;
  /** Many rows may be approved at once from here, now. */
  decides: boolean;
  undoable: boolean;
  still: (ms?: number) => boolean;
  onUndo: (made: Made) => void;
}) {
  const { state } = triage;
  const held = heldPage(state);
  const offered = decides ? offeredIn(held) : [];
  const made = undoable ? groupsMade(rowsOf(state)) : [];
  const { section } = state;
  if ((offered.length === 0 && made.length === 0) || !section) return null;
  const leftOut =
    rowsOf(state).filter((row) => row.state === "proposed").length -
    offered.length;
  const opening = state.busy?.what === "open_group";
  return (
    <div className="triage-together">
      {offered.length > 0 ? (
        <div className="triage-together__line">
          <p className="triage-quiet">
            {[
              effectsLine(offered, t),
              leftOut > 0 ? t.groupLeftOut(leftOut) : null,
            ]
              .filter((part) => part !== null)
              .join(". ")}
          </p>
          <button
            type="button"
            className={buttonClass("secondary")}
            data-triage-group
            aria-busy={opening || undefined}
            onClick={() => {
              if (still(ROW_SETTLE_MS)) void triage.group.open();
            }}
          >
            {opening ? t.opening : t.approveAll(offered.length)}
          </button>
        </div>
      ) : null}
      {made.map(({ id, version, itemIds }) => {
        const saving = state.busy?.what === "undo_group";
        return (
          <div key={id} className="triage-together__line">
            <p>{t.groupMade(itemIds.length)}</p>
            <button
              type="button"
              className={buttonClass("quiet")}
              aria-busy={saving || undefined}
              onClick={() => {
                if (!still(ROW_SETTLE_MS)) return;
                onUndo({
                  itemId: itemIds[0]!,
                  group: itemIds,
                  section,
                  title: t.groupOf(itemIds.length),
                  decision: { id, version },
                });
              }}
            >
              {saving ? t.saving : t.groupUndo(itemIds.length)}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** What taking a group back met: the rows changed since by name, and the way to take back the others where it is left. */
export function GroupUndoNote({
  state: { groupUndo: met, section, busy },
  labels: t,
  onUndo,
}: {
  state: TriageState;
  labels: TriageLabels;
  onUndo: (made: Made, skipChanged: boolean) => void;
}) {
  const still = useSettled(JSON.stringify(met));
  if (!met || met.section !== section) return null;
  const { changed, rest, done, decision, itemIds } = met;
  return (
    <MessageBox
      className="triage-met"
      severity={done ? "info" : "warning"}
      title={
        done
          ? t.groupUndonePartly(rest, changed.length)
          : t.groupUndoStopped(changed.length)
      }
      details={changed.map((title) => title ?? t.noTitle)}
      action={
        done || rest === 0
          ? undefined
          : {
              label: t.groupUndoRest(rest),
              busy: busy !== undefined,
              onClick: () => {
                if (!still()) return;
                onUndo(
                  {
                    itemId: itemIds[0]!,
                    group: itemIds,
                    section: met.section,
                    title: t.groupOf(itemIds.length),
                    decision,
                  },
                  true,
                );
              },
            }
      }
    >
      {done || rest === 0 ? undefined : t.groupUndoRestHint(changed.length)}
    </MessageBox>
  );
}

/**
 * A group before it is approved, in place of the chapter's rows. First what will happen, three examples in full and
 * every row by name; then, on a page of its own, the question. The way on stands after everything there is to read, no
 * key leads through, and Escape goes back one step.
 */
export function GroupPanel({
  triage,
  look,
  chapter,
  labels: t,
  onOpenLink,
}: {
  triage: Triage;
  look: GroupLook;
  /** The chapter's name. */
  chapter: string;
  labels: TriageLabels;
  onOpenLink?: (url: string) => Promise<boolean>;
}) {
  const { state, group } = triage;
  const { step, rows, notice } = look;
  const { digest } = look.offer;
  const read = examplesRead(look, state.details);
  const old = step !== "stopped" && groupIsOld(state);
  const saving = state.busy?.what === "group";
  const still = useSettled(JSON.stringify([step, digest, read, old, notice]));
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    // jsdom has no scrollIntoView; a real WebView does.
    heading.current?.scrollIntoView?.({ block: "start" });
  }, [step, digest]);

  const title =
    step === "stopped"
      ? t.groupStoppedTitle
      : step === "ask"
        ? t.groupAsk(rows.length)
        : t.groupTitle(rows.length);
  const back = (label: string, onClick: () => void) => (
    <button
      type="button"
      className={buttonClass("secondary")}
      aria-disabled={saving || undefined}
      onClick={onClick}
    >
      {label}
    </button>
  );
  const again = {
    label: t.groupAgain,
    busy: state.busy !== undefined,
    onClick: () => void group.open(),
  };
  const warnings: ReactNode = (
    <>
      {old ? (
        <MessageBox severity="warning" title={t.groupIsOld} action={again} />
      ) : null}
      {notice ? <MessageBox severity="warning" title={notice} /> : null}
      {look.offer.rejected_warning && step !== "stopped" ? (
        <MessageBox severity="warning" title={t.rejectedWarning} />
      ) : null}
    </>
  );
  return (
    <KeyScope
      className="triage-group"
      role="group"
      aria-labelledby={id}
      onEscape={() =>
        step === "ask" && !saving ? group.step("look") : group.close()
      }
    >
      <header className="triage-group__head">
        <p className="triage-quiet">{chapter}</p>
        <h3 id={id} ref={heading} tabIndex={-1}>
          {title}
        </h3>
      </header>
      {step === "stopped" ? (
        <Stopped look={look} labels={t}>
          <button
            type="button"
            className={buttonClass("primary")}
            aria-busy={again.busy || undefined}
            onClick={() => {
              if (still()) again.onClick();
            }}
          >
            {again.busy ? t.opening : again.label}
          </button>
          {back(t.groupClose, group.close)}
        </Stopped>
      ) : step === "ask" ? (
        <>
          {warnings}
          <Effects rows={rows} labels={t} />
          <p>{t.groupUndoHint}</p>
          <div className="triage-group__actions">
            <button
              type="button"
              className={buttonClass("primary")}
              aria-busy={saving || undefined}
              aria-disabled={old || state.lost !== undefined || undefined}
              onClick={() => {
                if (still() && !saving) void group.approve();
              }}
            >
              {saving ? t.saving : t.groupYes(rows.length)}
            </button>
            {back(t.groupBack, () => group.step("look"))}
          </div>
        </>
      ) : (
        <>
          <p className="triage-quiet">{t.groupIntro}</p>
          {warnings}
          <Effects rows={rows} labels={t} />
          <Examples
            triage={triage}
            look={look}
            labels={t}
            onOpenLink={onOpenLink}
          />
          <GroupList triage={triage} look={look} labels={t} />
          <footer className="triage-group__foot">
            <Effects rows={rows} labels={t} />
            <p className="triage-quiet">
              {read ? t.groupOnHint : t.groupReading}
            </p>
            <div className="triage-group__actions">
              <button
                type="button"
                className={buttonClass("primary")}
                aria-disabled={!read || old || undefined}
                onClick={() => {
                  if (still()) group.step("ask");
                }}
              >
                {t.groupOn}
              </button>
              {back(t.groupClose, group.close)}
            </div>
          </footer>
        </>
      )}
    </KeyScope>
  );
}

/** The strongest, a typical and the weakest row of the group, each as an opened row shows it. */
function Examples({
  triage,
  look,
  labels: t,
  onOpenLink,
}: {
  triage: Triage;
  look: GroupLook;
  labels: TriageLabels;
  onOpenLink?: (url: string) => Promise<boolean>;
}) {
  const id = useId();
  const examples = examplesOf(look);
  return (
    <section className="triage-group__part" aria-labelledby={id}>
      <h4 id={id}>{t.examplesTitle(examples.length)}</h4>
      <ol className="triage-examples">
        {examples.map((row, at) => {
          const { item_id: itemId, proposal, task } = row;
          const last = at === examples.length - 1;
          return (
            <li key={itemId} data-triage-example={itemId}>
              <p className="triage-quiet">
                {t.example[last ? "weakest" : (EXAMPLES[at] ?? "typical")]}
              </p>
              <h5>{task.title ?? t.noTitle}</h5>
              <div className="triage-open__columns">
                {proposal ? (
                  <Reasoning
                    row={row}
                    proposal={proposal}
                    labels={t}
                    onOpenLink={onOpenLink}
                  />
                ) : null}
                <YourTask
                  row={row}
                  detail={triage.state.details[itemId]}
                  labels={t}
                  onRetry={() => triage.readDetail(itemId)}
                />
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Every row of the group with what is proposed for it, in the group's order, then the rows that are not in it and why. */
function GroupList({
  triage,
  look,
  labels: t,
}: {
  triage: Triage;
  look: GroupLook;
  labels: TriageLabels;
}) {
  const id = useId();
  const now = new Date();
  const line = (row: TriageRow, first: boolean, why?: string) => (
    <li key={row.item_id}>
      <button
        type="button"
        className="triage-group__row"
        tabIndex={first ? 0 : -1}
        data-care={takesAway(row.proposal?.verdict) || undefined}
        onClick={() => {
          triage.group.close();
          triage.stand(row.item_id, true, true);
        }}
      >
        <span className="triage-row__title">{row.task.title ?? t.noTitle}</span>
        {row.proposal ? (
          <span className="triage-row__claude">
            <ByClaude labels={t} />{" "}
            <strong>{proposalPhrase(row.proposal, t, now)}</strong>
            {row.proposal.short ? <> {row.proposal.short}</> : null}
          </span>
        ) : null}
        {why ? <span className="triage-row__meta">{why}</span> : null}
      </button>
    </li>
  );
  return (
    <>
      <section className="triage-group__part" aria-labelledby={id}>
        <h4 id={id}>{t.groupListTitle(look.rows.length)}</h4>
        <p className="triage-quiet">{t.groupListHint}</p>
        <KeyScope roving layer={false}>
          <ol aria-labelledby={id}>
            {look.rows.map((row, at) => line(row, at === 0))}
          </ol>
        </KeyScope>
      </section>
      {look.leftOut.length > 0 ? (
        <section className="triage-group__part" aria-labelledby={`${id}-out`}>
          <h4 id={`${id}-out`}>{t.leftOutTitle(look.leftOut.length)}</h4>
          <p className="triage-quiet">{t.leftOutHint}</p>
          <KeyScope roving layer={false}>
            <ul aria-labelledby={`${id}-out`}>
              {look.leftOut.map((row, at) =>
                line(row, at === 0, whyLeftOut(row, t)),
              )}
            </ul>
          </KeyScope>
        </section>
      ) : null}
    </>
  );
}

/** The server approved nothing: which rows were in the way and why, and what the owner can do now. */
function Stopped({
  look,
  labels: t,
  children,
}: {
  look: GroupLook;
  labels: TriageLabels;
  children: ReactNode;
}) {
  const { stopped, rows } = look;
  return (
    <>
      <p>
        {stopped.length > 0 ? t.groupStopped(stopped.length) : t.groupMoved}
      </p>
      {stopped.length > 0 ? (
        <ul className="triage-stopped">
          {stopped.map(({ itemId, why }) => (
            <li key={itemId}>
              <span className="triage-row__title">
                {rows.find((row) => row.item_id === itemId)?.task.title ??
                  t.noTitle}
              </span>
              <span className="triage-quiet">
                {t.stoppedWhy[why] ?? t.stoppedOther}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="triage-quiet">{t.groupStoppedHint}</p>
      <div className="triage-group__actions">{children}</div>
    </>
  );
}
