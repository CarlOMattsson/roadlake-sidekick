/**
 * What the interruptions screen says before Android's own setting opens (ADR-017 section 9): what is read, kept, left
 * alone and sent, what Android's warning will say, and two ways on, on to Android or back. The same facts stay
 * on the screen, folded, once access is given.
 */
import { useState } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import { AttentionFold } from "./attention-fold";
import type { AttentionLabels } from "./attention-labels";
import type { SidekickAttentionPlugin } from "./attention-native";
import { useAttentionAction } from "./use-attention-action";

export function AttentionIntro({
  attention,
  labels,
  locale,
  onCancel,
}: {
  attention: SidekickAttentionPlugin;
  labels: AttentionLabels;
  locale: AppLocale;
  onCancel: () => void;
}) {
  const [failure, run] = useAttentionAction();
  // Back from Android and still without access: the restricted setting is the likely reason, so its help stands open.
  const [tried, setTried] = useState(false);
  return (
    <>
      <p className="mobile-settings__text">{labels.intro}</p>
      <AttentionFacts labels={labels} />
      <p className="mobile-settings__text">{labels.androidWarns}</p>
      <div className="mobile-settings__actions mobile-attention__pair">
        <Button
          variant="primary"
          onClick={() => {
            setTried(true);
            run(() => attention.openAccessSettings());
          }}
        >
          {labels.openAccess}
        </Button>
        <Button
          variant="quiet"
          className="mobile-attention__link"
          onClick={onCancel}
        >
          {labels.notNow}
        </Button>
      </div>
      {failure ? (
        <ErrorNotice
          locale={locale}
          message={labels[failure]}
          placement="row"
        />
      ) : null}
      <AttentionFold summary={labels.restrictedQuestion} open={tried}>
        <p className="mobile-settings__text">{labels.restrictedSteps}</p>
        <Button
          variant="secondary"
          onClick={() => run(() => attention.openAppInfo())}
        >
          {labels.openAppInfo}
        </Button>
      </AttentionFold>
    </>
  );
}

export function AttentionFacts({ labels }: { labels: AttentionLabels }) {
  return (
    <dl className="mobile-attention__facts">
      {labels.facts.map((fact) => (
        <div key={fact.heading}>
          <dt>{fact.heading}</dt>
          <dd>{fact.text}</dd>
        </div>
      ))}
    </dl>
  );
}
