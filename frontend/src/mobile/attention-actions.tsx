/**
 * What the owner can do about the counting, last on the interruptions screen (attention-screen.tsx): a test notification
 * for the watch, stopping (which keeps the counts and asks nothing), and taking back Android's access.
 */
import { useState } from "react";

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
  labels: AttentionLabels;
  locale: AppLocale;
  /** Reads the counts again and moves the focus to the state line at the top, which says what is true now. */
  settle: () => Promise<unknown>;
  /** Android's settings for Sidekick's own notifications. */
  onNotificationSettings?: () => void;
};

export function AttentionActions({
  attention,
  status,
  labels,
  locale,
  settle,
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
