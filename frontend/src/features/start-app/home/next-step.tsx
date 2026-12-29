import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";

import { copyTime } from "../../mcp-apps/app-timezone";
import { roomEnabled } from "../../mcp-apps/enabled-rooms";
import type { RoomTarget } from "../../mcp-apps/room-types";
import { buttonClass } from "../../mcp-apps/ui/button";
import { ChevronRightIcon } from "../../mcp-apps/ui/icons";
import { ErrorNotice, SkeletonRows } from "../../mcp-apps/ui/states";
import { StatusGlyph } from "../../mcp-apps/ui/status-glyph";
import {
  holdsWrites,
  useUncertainWrite,
} from "../../mcp-apps/uncertain-writes";
import type { HomeLabels } from "./labels";
import {
  cardPlan,
  fromCard,
  hasStaleDraft,
  kickerText,
  reasonText,
  unreadText,
  unsentLine,
  type NextStepItem,
} from "./next-step-model";
import {
  NEXT_RECORD,
  type NextStepState,
  type OpenDraft,
} from "./use-next-step";
import "./next-step.css";

/**
 * "Nästa steg" on Start: one card at a time, at most three in a round. A card says what to do (the headline), why now
 * (from the server's closed code) and has one main action: open the Task in Work, open the matter in Communications,
 * or read the matter's draft here. A draft is only read on this page: it is changed and decided in Communications, and
 * nothing here sends, approves or marks anything. "Visa nästa" (named "Visa nästa förslag"; "Hoppa över" on the last
 * card of the round) takes the card out of the round in the app's memory and writes nothing; the receipt bar offers
 * Ångra.
 *
 * The card is compact: the headline, the reason on one line, then the main action
 * and the skip side by side. A Task of today shown here is not listed again under "Idag och försenat" (home-blocks.tsx),
 * so the card carries that row's ring. It is the seed of a guide that helps prioritise: one move at a time, its reason,
 * and the way on.
 *
 * The states are told apart: nothing needs the owner, everything is deferred, a source could not be read, the draft
 * is out of date, and the round is gone through. Without the part (the session reads neither Tasks nor
 * Communications) nothing is drawn.
 *
 * The headline, its reason and each state stand in one polite live region, so a screen reader is told the card that
 * came, not the queue. After a skip the focus stays on the same button of the next card; when no card follows, and
 * after "Ny omgång", it goes to the heading.
 */
export function NextStepBlock({
  next,
  t,
  now,
  onNavigate,
  onRetry,
  failed,
  ring,
  pace,
}: {
  next: NextStepState;
  t: HomeLabels;
  now: Date;
  onNavigate?: (target: RoomTarget) => void;
  onRetry: () => void;
  /** The line of a part that could not be read at all (get_start's `unavailable`). */
  failed: ReactNode;
  /** Today's pace, the row under the heading; absent where it cannot be read or chosen. */
  pace?: ReactNode;
  /**
   * The ring of the card's Task when it is a task of today: the same tick as the row it stands for (use-task-done.ts),
   * since that row leaves "Idag och försenat" while the card shows it. Absent for any other card.
   */
  ring?: {
    label: string;
    busy: boolean;
    /** The Task's record: an Ångra of the tick finds the card by it (`data-sk-record`, ui/reveal.ts). */
    record: string;
    onComplete: () => void;
  };
}) {
  const ids = useId();
  const words = t.nextStep;
  const { part, view, open } = next;
  const heading = useRef<HTMLHeadingElement>(null);
  const draft = useRef<HTMLDivElement>(null);
  const readButton = useRef<HTMLButtonElement>(null);

  // A draft that opens takes the focus, so it is read from its top; closed, the focus is back on its button.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) draft.current?.focus();
    if (!open && wasOpen.current) readButton.current?.focus();
    wasOpen.current = Boolean(open);
  }, [open]);

  // A press whose button left with it (the last card's skip, "Ny omgång"): the focus goes to the heading instead of
  // to nothing. After a skip that brought another card the focus stays on the same button.
  const pressed = useRef<"skip" | "restart" | null>(null);
  useLayoutEffect(() => {
    const press = pressed.current;
    pressed.current = null;
    if (press === "restart" || (press === "skip" && view?.kind !== "card"))
      heading.current?.focus();
  });

  // A decision about the card's matter whose answer was lost (in Communications, this session or an earlier one on the
  // phone): the card says so and opens the matter, where its status is checked, as its row there does.
  const shown = view?.kind === "card" ? view.item : undefined;
  const awaiting = holdsWrites(
    useUncertainWrite(
      "decide_communication_draft",
      shown?.open_in.communications?.matter_id,
    ),
  );

  if (!part || !view) return <>{failed}</>;

  const card = view.kind === "card" ? view : undefined;
  const ways = {
    work: Boolean(onNavigate),
    communications: Boolean(onNavigate) && roomEnabled("communications"),
    read: Boolean(next.openDraft),
  };
  const go = (target: RoomTarget | undefined) => {
    if (target && onNavigate) onNavigate(target);
  };
  const agenda = onNavigate ? (
    <button
      type="button"
      className="sk-btn--open start-home-open"
      onClick={() => onNavigate({ room: "work", view: "agenda" })}
    >
      <span>{t.openAgenda}</span>
      <ChevronRightIcon />
    </button>
  ) : null;
  const unread = unreadText(part, view.kind !== "unread", t);

  let body: ReactNode = null;
  let actions: ReactNode = null;
  if (card) {
    const item = card.item;
    const plan = cardPlan(item, ways, awaiting);
    const reason = reasonText(item, now, t, awaiting);
    const unsent = unsentLine(item, t, awaiting);
    const openTask = () =>
      go(fromCard(item, "task", reason.text, t, ways.communications, awaiting));
    const openMatter = () =>
      go(fromCard(item, "matter", reason.text, t, false, awaiting));
    // While another card follows in the round the skip is "Visa nästa"; on the last card it is "Hoppa över".
    const followed = card.position < card.total;
    // The kind (Uppgift, Kommunikation) is said, not shown: the main button names it ("Öppna uppgiften").
    body = (
      <>
        <span className="start-visually-hidden">
          {words.announce(card.position, card.total)} {kickerText(item, t)}
          .{" "}
        </span>
        <h4 className="sk-card__title start-next__title">{item.headline}</h4>
        <p className="start-next__why">
          <span className="start-next__why-label">{`${words.whyNow}:`}</span>{" "}
          <span data-tone={reason.late ? "overdue" : undefined}>
            {reason.text}
          </span>
        </p>
        {unsent ? <p className="sk-card__meta">{unsent}</p> : null}
      </>
    );
    actions = open ? (
      <>
        {ways.communications ? (
          <button
            key="communications"
            type="button"
            className={buttonClass("primary")}
            onClick={openMatter}
          >
            {words.openInCommunications}
          </button>
        ) : null}
        <button
          key="close"
          type="button"
          className={buttonClass("quiet")}
          onClick={next.closeDraft}
        >
          {words.closeDraft}
        </button>
      </>
    ) : (
      <>
        {plan.primary === "read" ? (
          <button
            key="read"
            ref={readButton}
            type="button"
            className={buttonClass("primary", "sk-btn--compact")}
            onClick={() =>
              next.openDraft ? next.openDraft(item) : openMatter()
            }
          >
            {words.readDraft}
          </button>
        ) : plan.primary ? (
          <button
            key={plan.primary}
            type="button"
            className={buttonClass("primary", "sk-btn--compact")}
            onClick={plan.primary === "task" ? openTask : openMatter}
          >
            {plan.primary === "task" ? words.openTask : words.openMatter}
          </button>
        ) : null}
        {plan.other ? (
          <button
            key={`other-${plan.other}`}
            type="button"
            className={buttonClass("quiet", "sk-btn--compact")}
            onClick={plan.other === "task" ? openTask : openMatter}
          >
            {plan.other === "task" ? words.openTask : words.openMatter}
          </button>
        ) : null}
        <button
          key="skip"
          type="button"
          className={buttonClass("quiet", "sk-btn--compact")}
          aria-label={followed ? words.showNextName : words.skip}
          onClick={() => {
            pressed.current = "skip";
            next.skip(item);
          }}
        >
          {followed ? words.showNext : words.skipShort}
        </button>
      </>
    );
  } else if (view.kind === "unread") {
    actions = agenda;
  } else {
    body = (
      <p className="start-next__quiet">
        {view.kind === "done"
          ? words.roundDone
          : view.kind === "deferred"
            ? words.allDeferred
            : words.nothing}
      </p>
    );
    actions = (
      <>
        {view.kind === "done" ? (
          <button
            type="button"
            className={buttonClass("secondary")}
            onClick={() => {
              pressed.current = "restart";
              next.restart();
            }}
          >
            {words.newRound}
          </button>
        ) : null}
        {agenda}
      </>
    );
  }

  return (
    <section
      className="start-home-block start-next"
      aria-labelledby={`${ids}-next`}
    >
      <div className="start-next__head">
        <h3
          className="start-inbox-section"
          id={`${ids}-next`}
          ref={heading}
          tabIndex={-1}
        >
          {words.heading}
        </h3>
        {card && card.total > 1 ? (
          <p className="start-next__progress" aria-hidden="true">
            <span className="start-next__marks">
              {Array.from({ length: card.total }, (_, index) => (
                <span
                  key={index}
                  className="start-next__mark"
                  data-on={index < card.position ? "" : undefined}
                />
              ))}
            </span>
            {words.position(card.position, card.total)}
          </p>
        ) : null}
      </div>
      {pace}
      {failed}
      {unread ? (
        <ErrorNotice
          locale={t.dateLocale}
          placement="row"
          message={unread}
          onRetry={onRetry}
        />
      ) : null}
      <div
        className={card ? "sk-card start-next__card" : "start-next__state"}
        data-open={open ? "" : undefined}
        data-ring={card && ring && !open ? "" : undefined}
        data-sk-record={card && ring && !open ? ring.record : undefined}
      >
        {card && ring && !open ? (
          <button
            type="button"
            className="sk-row-lead start-next__ring"
            aria-label={ring.label}
            disabled={ring.busy}
            onClick={ring.onComplete}
          >
            <StatusGlyph kind="task" status="todo" />
          </button>
        ) : null}
        <div className="start-next__live" aria-live="polite" aria-atomic="true">
          {body}
        </div>
        {card && !open && hasStaleDraft(card.item) ? (
          <p className="sk-notice sk-notice--warning start-next__warning">
            {words.staleDraft}
          </p>
        ) : null}
        {card && open ? (
          <DraftPreview
            boxRef={draft}
            open={open}
            item={card.item}
            outdated={next.outdated}
            t={t}
            onRetry={next.retryDraft}
          />
        ) : null}
        {actions ? (
          <div className="start-next__actions" data-sk-record={NEXT_RECORD}>
            {actions}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/**
 * The card's draft, read where it is: where it goes, its subject and its text as plain text, marked as a draft that is
 * not sent. A draft that changed since the page was read is not shown as the reply: the warning says so and the matter
 * in Communications has what applies. The group takes the focus when it opens.
 */
function DraftPreview({
  boxRef,
  open,
  item,
  outdated,
  t,
  onRetry,
}: {
  boxRef: RefObject<HTMLDivElement | null>;
  open: OpenDraft;
  item: NextStepItem;
  outdated: boolean;
  t: HomeLabels;
  onRetry: () => void;
}) {
  const words = t.nextStep;
  const { read } = open;
  const checked = item.checked_at ? Date.parse(item.checked_at) : Number.NaN;
  const draft = read.phase === "ready" ? read.draft : undefined;
  // What the approval is about besides the text; it is given in Communications, which shows each file.
  const way = [
    draft?.mode ? words.draftWay[draft.mode] : null,
    draft?.files ? words.draftFiles(draft.files) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      ref={boxRef}
      className="start-next__draft"
      role="group"
      aria-label={words.draftLabel}
      aria-busy={read.phase === "reading" || undefined}
      tabIndex={-1}
    >
      <p className="start-next__draft-head">
        <span className="start-next__draft-tag">{words.draftLabel}</span>
        {draft?.to ? <span>{words.draftTo(draft.to)}</span> : null}
      </p>
      {read.phase === "changed" || (outdated && read.phase === "ready") ? (
        <p className="sk-notice sk-notice--warning start-next__warning">
          {words.draftChanged}
        </p>
      ) : null}
      {read.phase === "reading" ? (
        <div className="sk-skeleton start-next__draft-wait">
          <span className="start-visually-hidden">{words.draftReading}</span>
          <SkeletonRows rows={2} glyph={false} />
        </div>
      ) : null}
      {read.phase === "failed" ? (
        <ErrorNotice
          locale={t.dateLocale}
          placement="row"
          message={words.draftFailed}
          onRetry={onRetry}
        />
      ) : null}
      {draft ? (
        <div className="start-next__letter">
          {draft.subject ? (
            <p className="start-next__subject">
              {words.draftSubject(draft.subject)}
            </p>
          ) : null}
          <p className="start-next__text">{draft.body}</p>
        </div>
      ) : null}
      {draft && way ? <p className="sk-card__meta">{way}</p> : null}
      <p className="sk-card__meta">
        {Number.isNaN(checked)
          ? words.draftHandOff
          : `${words.draftChecked(copyTime(checked, t.dateLocale))} · ${words.draftHandOff}`}
      </p>
    </div>
  );
}
