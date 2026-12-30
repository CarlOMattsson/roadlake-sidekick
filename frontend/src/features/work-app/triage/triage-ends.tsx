import { useState } from "react";

import { buttonClass } from "../../mcp-apps/ui/button";
import { KeyScope } from "../../mcp-apps/ui/key-scope";
import { Notice } from "../../mcp-apps/ui/notice";
import { Progress } from "../../mcp-apps/ui/progress";
import { EmptyState } from "../../mcp-apps/ui/states";
import { useSettled } from "../../mcp-apps/ui/use-settled";
import type { TriageLabels } from "./triage-labels";
import { decidedIn } from "./triage-model";
import type { FinishTo, TriageRun } from "./triage-transport";

type Ask = { labels: TriageLabels; onSend?: (text: string) => void };

const ask = ({ labels: t, onSend }: Ask, example: string) => ({
  locale: t.dateLocale,
  example,
  ...(onSend ? { onSend: () => onSend(example) } : {}),
});

/** No run yet: what a review is, and what to say to Claude to have one. */
export function NoRun(props: Ask) {
  const { labels: t } = props;
  return (
    <EmptyState title={t.none} hint={t.noneHint} ask={ask(props, t.noneAsk)} />
  );
}

/** Claude is still going through the Tasks: how far it is, how to have it go on, and how to begin with what is ready. */
export function Investigating({
  run,
  busy,
  decides,
  onFinish,
  ...props
}: Ask & {
  run: TriageRun;
  busy: string | undefined;
  decides: boolean;
  onFinish: (to: FinishTo) => void;
}) {
  const { labels: t } = props;
  const done = run.task_total - run.not_investigated;
  return (
    <div className="triage-investigating">
      <EmptyState
        title={t.investigating}
        hint={t.investigatingHint}
        ask={ask(props, t.continueAsk)}
      />
      <Progress
        layout="bar"
        done={done}
        total={run.task_total}
        label={t.investigated(done, run.task_total)}
      />
      {decides && done > 0 ? (
        <div className="triage-investigating__early">
          <button
            type="button"
            className={buttonClass("secondary")}
            aria-busy={busy === "ready" || undefined}
            onClick={() => onFinish("ready")}
          >
            {busy === "ready" ? t.saving : t.finishEarly(run.not_investigated)}
          </button>
          <p className="triage-quiet">{t.finishEarlyHint}</p>
        </div>
      ) : null}
    </div>
  );
}

/** A run that has ended: how it went, the decisions to look at while the text is kept, and how to have a new one. */
export function Ended({
  run,
  shown,
  onShow,
  ...props
}: Ask & {
  run: TriageRun;
  /** The decisions are unfolded under it. */
  shown: boolean;
  /** Unfolds them; absent when there are none to read. */
  onShow?: () => void;
}) {
  const { labels: t } = props;
  const title =
    run.state === "cancelled"
      ? t.cancelled
      : run.state === "expired"
        ? t.expired
        : t.closed;
  const summary =
    decidedIn(run) > 0
      ? `${t.summary(run.approved, run.changed, run.rejected)}. `
      : "";
  return (
    <EmptyState
      title={run.text_erased ? `${title}. ${t.erased}` : title}
      hint={`${summary}${run.text_erased ? t.erasedHint : t.endedHint}`}
      ask={ask(props, t.newAsk)}
    >
      {onShow && !shown ? (
        <button
          type="button"
          className={buttonClass("secondary")}
          onClick={onShow}
        >
          {t.readDecisions}
        </button>
      ) : null}
    </EmptyState>
  );
}

/** Closing or cancelling leaves rows undecided for good: asked once, in place, with the safe answer in focus. */
export function FinishAsk({
  text,
  yes,
  labels: t,
  onYes,
  onNo,
}: {
  text: string;
  yes: string;
  labels: TriageLabels;
  onYes: () => void;
  onNo: () => void;
}) {
  // It comes up where something else stood: the second half of a double press ends nothing.
  const still = useSettled(text);
  const [focusNo] = useState(
    () => (element: HTMLButtonElement | null) => element?.focus(),
  );
  return (
    <KeyScope onEscape={onNo}>
      <Notice
        tone="warning"
        action={
          <span className="sk-unsaved__actions">
            <button
              type="button"
              className={buttonClass("danger")}
              onClick={() => {
                if (still()) onYes();
              }}
            >
              {yes}
            </button>
            <button
              type="button"
              ref={focusNo}
              className={buttonClass("secondary")}
              onClick={onNo}
            >
              {t.no}
            </button>
          </span>
        }
      >
        {text}
      </Notice>
    </KeyScope>
  );
}

/** The foot when nothing is left to decide in any chapter. */
export function AllDecided({
  run,
  busy,
  labels: t,
  onClose,
}: {
  run: TriageRun;
  busy: string | undefined;
  labels: TriageLabels;
  onClose: () => void;
}) {
  return (
    <>
      <p>
        <strong>{run.proposed === 0 ? t.everythingDone : t.chapterDone}</strong>
        <span className="triage-quiet">
          {[
            t.summary(run.approved, run.changed, run.rejected),
            run.proposed > 0 ? t.chapterStuck(run.proposed) : null,
          ]
            .filter((part) => part !== null)
            .join(". ")}
        </span>
      </p>
      <button
        type="button"
        className={buttonClass("primary")}
        aria-busy={busy === "closed" || undefined}
        onClick={onClose}
      >
        {busy === "closed" ? t.ending : t.close}
      </button>
    </>
  );
}
