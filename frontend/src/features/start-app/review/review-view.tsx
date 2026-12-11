import { useEffect, useRef, type ReactNode, type Ref } from "react";

import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import { BackMenu } from "../../mcp-apps/ui/back-menu";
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
      {showsCard && api.suspend ? (
        <CardMenu
          suspend={api.suspend}
          cardId={review.card!.card_id}
          t={t}
          receipt={receipt}
          onChanged={review.reload}
        />
      ) : null}
      {showsCard ? <h2 className="start-review__title">{t.title}</h2> : null}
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
        review.answerFailed ? (
          <ErrorNotice
            locale={t.dateLocale}
            placement="row"
            message={t.answerFailed}
          />
        ) : undefined
      }
    />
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
  const done = counts?.done_today ?? 0;
  return (
    <div role="status">
      <EmptyState
        title={done > 0 ? t.done : t.none}
        hint={
          done === 0
            ? t.noneHint
            : // How many were known is only true of a day answered here from its first card.
              answered >= done
              ? t.doneKnew(answered, knew)
              : t.doneCards(done)
        }
      >
        {children}
      </EmptyState>
    </div>
  );
}

/** The card's ⋯, in the shell's Back row: "Pausa kortet", with Ångra. */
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
      label={t.cardActions}
      items={[{ label: t.pause, onChoose: () => void set(true) }]}
    />
  );
}
