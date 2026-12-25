/**
 * What the owner can do about the counting, last on the interruptions screen (attention-screen.tsx): a test notification
 * for the watch, stopping (which keeps the counts and asks nothing), taking back Android's access, and, under a heading
 * of its own, deleting the counts, which asks first.
 */
import { useEffect, useId, useRef, useState } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { Notice } from "@/features/mcp-apps/ui/notice";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import type { AttentionLabels } from "./attention-labels";
import type {
  AttentionOverview,
  SidekickAttentionPlugin,
} from "./attention-native";
import { useAttentionAction } from "./use-attention-action";

export type AttentionActionsProps = {
  attention: SidekickAttentionPlugin;
  status: AttentionOverview["status"];
  /** False when the phone keeps no counts and no gaps: then there is nothing to delete. */
  kept: boolean;
  labels: AttentionLabels;
  locale: AppLocale;
  /** Reads the counts again and moves the focus to the state line at the top, which says what is true now. */
  settle: () => Promise<unknown>;
  onDeleted: () => void;
  /** Android's settings for Sidekick's own notifications. */
  onNotificationSettings?: () => void;
};

export function AttentionActions({
  attention,
  status,
  kept,
  labels,
  locale,
  settle,
  onDeleted,
  onNotificationSettings,
}: AttentionActionsProps) {
  const [failure, run] = useAttentionAction();
  const counting = status === "collecting" || status === "connecting";
  return (
    <>
      {status === "access_revoked" ? null : (
        <h3 className="mobile-settings__section">{labels.countingHeading}</h3>
      )}
      {counting ? (
        <>
          <p className="mobile-settings__meta">{labels.stopMeaning}</p>
          <div className="mobile-settings__actions">
            <Button
              variant="secondary"
              onClick={() => run(() => attention.stop().then(settle))}
            >
              {labels.stop}
            </Button>
          </div>
        </>
      ) : null}
      {status === "access_revoked" ? null : (
        <Button
          variant="quiet"
          className="mobile-attention__link"
          onClick={() => run(() => attention.openAccessSettings())}
        >
          {labels.accessSettings}
        </Button>
      )}
      {failure ? (
        <ErrorNotice
          locale={locale}
          message={labels[failure]}
          placement="row"
        />
      ) : null}
      <WatchTest
        attention={attention}
        labels={labels}
        locale={locale}
        onNotificationSettings={onNotificationSettings}
      />
      {kept ? (
        <DeleteAll
          attention={attention}
          status={status}
          labels={labels}
          locale={locale}
          onDeleted={() => {
            onDeleted();
            void settle();
          }}
        />
      ) : null}
    </>
  );
}

/** One plain notification of Sidekick's own, to see whether it reaches the watch. */
function WatchTest({
  attention,
  labels,
  locale,
  onNotificationSettings,
}: Pick<
  AttentionActionsProps,
  "attention" | "labels" | "locale" | "onNotificationSettings"
>) {
  const [outcome, setOutcome] = useState<"sent" | "blocked">();
  const [failure, run] = useAttentionAction();
  return (
    <>
      <h3 className="mobile-settings__section">{labels.watchHeading}</h3>
      <p className="mobile-settings__meta">{labels.watchMeaning}</p>
      <div className="mobile-settings__actions">
        <Button
          variant="secondary"
          onClick={() => {
            setOutcome(undefined);
            run(async () => {
              const result = await attention.sendTestNotification();
              setOutcome(result.sent ? "sent" : "blocked");
            });
          }}
        >
          {labels.sendTest}
        </Button>
      </div>
      {outcome === "sent" ? (
        <Notice tone="success">{labels.testSent}</Notice>
      ) : null}
      {outcome === "blocked" ? (
        <Notice
          action={
            onNotificationSettings ? (
              <Button variant="secondary" onClick={onNotificationSettings}>
                {labels.openNotificationSettings}
              </Button>
            ) : undefined
          }
        >
          {labels.testBlocked}
        </Notice>
      ) : null}
      {failure ? (
        <ErrorNotice
          locale={locale}
          message={labels[failure]}
          placement="row"
        />
      ) : null}
    </>
  );
}

/**
 * Deletes every count. The first press asks and the confirm button takes the focus, described by the question; Avbryt
 * gives it back, as when the phone is disconnected (settings-panel.tsx).
 */
export function DeleteAll({
  attention,
  status,
  labels,
  locale,
  onDeleted,
}: Pick<AttentionActionsProps, "attention" | "status" | "labels" | "locale"> & {
  onDeleted: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const questionId = useId();
  useEffect(() => {
    if (confirming) confirm.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      opener.current?.focus();
    }
  }, [confirming]);

  function close() {
    restoreFocus.current = true;
    setConfirming(false);
  }

  function deleteAll() {
    if (busy) return;
    setBusy(true);
    const refused = () => {
      setBusy(false);
      setFailed(true);
      close();
    };
    attention.deleteAll().then((result) => {
      if (!result.deleted) return refused();
      setBusy(false);
      setConfirming(false);
      onDeleted();
    }, refused);
  }

  return (
    <>
      <h3 className="mobile-settings__section">{labels.deleteHeading}</h3>
      {confirming ? (
        <div className="mobile-settings__confirm mobile-attention__confirm">
          <div id={questionId} className="mobile-settings__question">
            <p className="mobile-settings__text">{labels.deleteQuestion}</p>
            {status === "access_revoked" ||
            status === "access_missing" ? null : (
              <p className="mobile-settings__text">
                {status === "paused"
                  ? labels.deleteKeepsStopped
                  : labels.deleteKeepsCounting}
              </p>
            )}
          </div>
          <div className="mobile-settings__actions">
            <button
              ref={confirm}
              type="button"
              className="sk-btn sk-btn--danger mobile-settings__unpair"
              aria-describedby={questionId}
              aria-disabled={busy || undefined}
              aria-busy={busy || undefined}
              onClick={deleteAll}
            >
              {labels.deleteConfirm}
            </button>
            <Button
              variant="quiet"
              aria-disabled={busy || undefined}
              onClick={() => {
                if (!busy) close();
              }}
            >
              {labels.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mobile-settings__actions">
          <button
            ref={opener}
            type="button"
            className="sk-btn sk-btn--secondary mobile-settings__unpair-open"
            onClick={() => {
              setFailed(false);
              setConfirming(true);
            }}
          >
            {labels.deleteAll}
          </button>
        </div>
      )}
      {failed ? (
        <ErrorNotice
          locale={locale}
          message={labels.deleteFailed}
          placement="row"
        />
      ) : null}
    </>
  );
}
