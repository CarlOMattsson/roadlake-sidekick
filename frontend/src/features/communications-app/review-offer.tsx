import { useEffect, useId, useRef } from "react";

import { PlusIcon } from "../mcp-apps/ui/icons";
import type { CommunicationsLabels } from "./labels";
import type { ReviewOffer as Offer } from "./use-review-offer";

/**
 * The offer to create the recurring review (design 2.8), or the confirmation after it was made. In the first-use state
 * it is a line on what it does and a button (`variant="button"`); in a queue with matters it is an action row, last in
 * the queue, with + in the ring's column and what it does on its meta line (`variant="row"`). Nothing at all while it
 * is not known whether one exists, where the host cannot save one, and when one exists already. After the save the
 * control is gone, so the confirmation takes the focus: the keyboard user is not left on nothing.
 */
export function ReviewOffer({
  labels,
  offer,
  variant,
}: {
  labels: CommunicationsLabels;
  offer: Offer;
  variant: "button" | "row";
}) {
  const done = useRef<HTMLParagraphElement>(null);
  const metaId = useId();
  const finished = offer.phase === "done";
  useEffect(() => {
    if (finished) done.current?.focus();
  }, [finished]);
  if (offer.phase === "none" || offer.phase === "checking") return null;
  const creating = offer.phase === "creating";
  const failed =
    offer.phase === "failed" ? (
      <p className="comm-row-error" role="alert">
        {labels.reviewFailed}
      </p>
    ) : null;
  if (finished)
    return (
      <div className={`comm-review comm-review--${variant}`}>
        <p className="comm-hint" role="status" tabIndex={-1} ref={done}>
          {labels.reviewDone}
        </p>
      </div>
    );
  if (variant === "row")
    return (
      <div className="comm-review comm-review--row">
        <button
          type="button"
          className="comm-action"
          disabled={creating}
          aria-busy={creating || undefined}
          aria-describedby={metaId}
          onClick={offer.create}
        >
          <span className="comm-lead" aria-hidden="true">
            <PlusIcon />
          </span>
          <span className="sk-row-text">
            <span className="sk-row-primary">
              {creating ? labels.reviewCreating : labels.reviewButton}
            </span>
            <span className="sk-row-secondary" id={metaId}>
              {labels.reviewRowMeta}
            </span>
          </span>
        </button>
        {failed}
      </div>
    );
  return (
    <div className="comm-review comm-review--button">
      <p className="comm-hint">{labels.reviewAsk}</p>
      <button
        type="button"
        className="sk-btn sk-btn--secondary"
        disabled={creating}
        aria-busy={creating || undefined}
        onClick={offer.create}
      >
        {creating ? labels.reviewCreating : labels.reviewButton}
      </button>
      {failed}
    </div>
  );
}
