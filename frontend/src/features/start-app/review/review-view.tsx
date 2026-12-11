import { useEffect, useRef, type ReactNode, type Ref } from "react";

import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import { BackMenu } from "../../mcp-apps/ui/back-menu";
import { buttonClass } from "../../mcp-apps/ui/button";
import { Card } from "../../mcp-apps/ui/card";
import { FlipCard } from "../../mcp-apps/ui/flip-card";
import { OpenLink } from "../../mcp-apps/ui/open-link";
import { Progress } from "../../mcp-apps/ui/progress";
import {
  ReceiptBar,
  useReceipt,
  type ReceiptState,
} from "../../mcp-apps/ui/receipt";
import { reviewLabelsFor } from "../../mcp-apps/ui/review-labels";
import {
  EmptyState,
  ErrorNotice,
  SkeletonRows,
} from "../../mcp-apps/ui/states";
import { TurnOn } from "../../mcp-apps/ui/turn-on";
import type { ReviewViewLabels } from "./labels";
import type { ReviewCounts } from "./model";
import { isReviewOff, type ReviewTransport } from "./transport";
import { useReview, type ReviewState } from "./use-review";
import "./review.css";

type ReviewProps = {
  api: ReviewTransport;
  t: ReviewViewLabels;
  initial?: ReviewCounts;
};

/**
 * The day's review in full (Start's `review` view): how many cards are left, then one card at a time, its answer behind
 * one press and "Igen" or "Kunde" where that press was. The card takes the focus when it opens, so the keys work at
 * once (Space, 1, 2). ⋯ pauses a card that asks the wrong thing. The end is one calm line and the way home; nothing
 * counts days or asks for more.
 */
export function ReviewView({
  api,
  t,
  initial,
  onBack,
}: ReviewProps & { onBack?: () => void }) {
  const review = useReview(api, initial);
  const receipt = useReceipt();
  const { phase, counts } = review;
  const cardRef = useRef<HTMLDivElement>(null);
  const showsCard = phase === "card";
  useEffect(() => {
    if (showsCard) cardRef.current?.focus({ preventScroll: true });
  }, [showsCard]);

  return (
    <article className="sidekick-start start-review" aria-label={t.title}>
      {showsCard ? (
        <header className="start-review__head">
          <h2 className="start-review__title">{t.title}</h2>
          {api.suspend ? (
            <CardMenu
              suspend={api.suspend}
              cardId={review.card!.card_id}
              t={t}
              receipt={receipt}
              onChanged={review.reload}
            />
          ) : null}
        </header>
      ) : null}
      {showsCard && counts ? (
        <div className="start-review__progress" role="status">
          <Progress
            done={counts.done_today}
            total={counts.done_today + counts.due}
            label={t.left(counts.due)}
            layout="bar"
          />
        </div>
      ) : null}
      {showsCard ? (
        <CardFace review={review} t={t} density="full" ref={cardRef} />
      ) : (
        <ReviewRest api={api} t={t} review={review}>
          {onBack ? (
            <button
              type="button"
              className="sk-btn sk-btn--secondary"
              onClick={onBack}
            >
              {t.backHome}
            </button>
          ) : null}
        </ReviewRest>
      )}
      <LastAnswer review={review} t={t} />
      <ReceiptBar receipt={receipt} />
    </article>
  );
}

/** The review in the conversation: the same cards, small, so the day's round is done without leaving the chat. */
export function ReviewInlineCard({
  api,
  t,
  initial,
  onOpenFull,
}: ReviewProps & { onOpenFull?: () => void }) {
  const review = useReview(api, initial);
  const { phase, counts } = review;
  return (
    <div className="sidekick-start start-review-inline">
      <Card
        eyebrow={
          phase === "card" && counts
            ? `${t.title} · ${t.left(counts.due)}`
            : t.title
        }
        aria-label={t.title}
      >
        {phase === "card" ? (
          <CardFace review={review} t={t} density="inline" />
        ) : (
          <ReviewRest api={api} t={t} review={review} />
        )}
        <LastAnswer review={review} t={t} />
        {phase === "card" && onOpenFull ? (
          <OpenLink label={t.open} onOpen={onOpenFull} />
        ) : null}
      </Card>
    </div>
  );
}

function CardFace({
  review,
  t,
  density,
  ref,
}: {
  review: ReviewState;
  t: ReviewViewLabels;
  density: "full" | "inline";
  ref?: Ref<HTMLDivElement>;
}) {
  const words = reviewLabelsFor(t.dateLocale);
  const { front, back } = review.card!;
  return (
    <FlipCard
      ref={ref}
      locale={t.dateLocale}
      density={density}
      front={{
        photo: front.photo ? { src: front.photo, alt: t.photoAlt } : undefined,
        text: front.text ?? (front.photo ? t.whoIsThis : undefined),
      }}
      back={{ title: back.title, meta: back.meta ?? undefined }}
      revealed={review.revealed}
      onReveal={review.reveal}
      busy={review.busy}
      grades={[
        { label: words.again, onChoose: () => review.grade("again") },
        {
          label: words.good,
          onChoose: () => review.grade("good"),
          primary: true,
        },
      ]}
      notice={
        review.resend ? (
          <ErrorNotice
            locale={t.dateLocale}
            placement="row"
            message={t.answerFailed}
            onRetry={review.resend}
          />
        ) : undefined
      }
    />
  );
}

/** The answer before, for a slip of the finger: what it was, and one press that gives it the other grade. */
function LastAnswer({
  review,
  t,
}: {
  review: ReviewState;
  t: ReviewViewLabels;
}) {
  const words = reviewLabelsFor(t.dateLocale);
  const { phase, last, settled, busy } = review;
  if ((phase !== "card" && phase !== "done") || !(last || settled)) return null;
  if (last?.resend)
    return (
      <ErrorNotice
        locale={t.dateLocale}
        placement="row"
        message={t.answerFailed}
        onRetry={last.resend}
      />
    );
  return (
    <div className="start-review__last">
      <span role="status">
        {last ? t.lastAnswer(words[last.grade]) : t.settled}
      </span>
      {last ? (
        <button
          type="button"
          className={buttonClass("quiet", "sk-btn--compact")}
          aria-disabled={busy || undefined}
          onClick={last.change}
        >
          {t.changeTo(words[last.grade === "good" ? "again" : "good"])}
        </button>
      ) : null}
    </div>
  );
}

/** What the review shows when it has no card: it loads, it failed, it is switched off, or the day is done. */
function ReviewRest({
  api,
  t,
  review,
  children,
}: {
  api: ReviewTransport;
  t: ReviewViewLabels;
  review: ReviewState;
  /** The way on from the end. */
  children?: ReactNode;
}) {
  const { phase, counts, answered, knew } = review;
  if (phase === "reading")
    return (
      <div aria-busy="true" className="start-review__wait">
        <SkeletonRows rows={3} glyph={false} />
      </div>
    );
  if (phase === "failed")
    return isReviewOff(review.cause) ? (
      <TurnOn
        locale={t.dateLocale}
        title={t.off}
        hint={t.offHint}
        action={t.turnOn}
        failed={t.turnOnFailed}
        enable={api.enable}
        onTurnedOn={review.reload}
      />
    ) : (
      <ErrorNotice
        locale={t.dateLocale}
        subject="start:review"
        cause={review.cause}
        onRetry={review.reload}
      />
    );
  const done = answered > 0 || (counts?.done_today ?? 0) > 0;
  return (
    <div role="status">
      <EmptyState
        title={!done ? t.none : counts?.later_today ? t.doneNow : t.done}
        hint={
          answered > 0
            ? t.doneKnew(answered, knew)
            : done
              ? undefined
              : t.noneHint
        }
      >
        {children}
      </EmptyState>
    </div>
  );
}

/** The card's ⋯, at the end of the title row in the card's own column: "Pausa kortet", with Ångra. */
function CardMenu({
  suspend,
  cardId,
  t,
  receipt,
  onChanged,
}: {
  suspend: NonNullable<ReviewTransport["suspend"]>;
  cardId: string;
  t: ReviewViewLabels;
  receipt: ReceiptState;
  onChanged: () => void;
}) {
  const key = useRef<PendingKey | undefined>(undefined);

  function set(suspended: boolean) {
    key.current = keyFor(key.current, `${cardId}:${suspended}`);
    return suspend(cardId, suspended, key.current.key).then(
      () => {
        if (suspended)
          receipt.show({
            message: t.paused,
            undo: { label: t.undo, onUndo: () => set(false) },
          });
        onChanged();
      },
      () => {
        receipt.show({ message: t.pauseFailed });
      },
    );
  }

  return (
    <BackMenu
      inPlace
      label={t.cardActions}
      items={[{ label: t.pause, onChoose: () => void set(true) }]}
    />
  );
}
