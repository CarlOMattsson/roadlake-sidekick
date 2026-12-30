/**
 * The owner's yes to keeping the text of notifications, before anything is kept (ADR-017 section 9): what is stored,
 * where, for how long and what is not, and one button that says what it does. Access to notifications is not that yes.
 */
import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import { AttentionFacts } from "./attention-intro";
import type { AttentionLabels } from "./attention-labels";
import type { SidekickAttentionPlugin } from "./attention-native";
import { useAttentionAction } from "./use-attention-action";

export function AttentionConsent({
  attention,
  labels,
  locale,
  onTurnedOn,
}: {
  attention: SidekickAttentionPlugin;
  labels: AttentionLabels;
  locale: AppLocale;
  onTurnedOn: () => Promise<unknown>;
}) {
  const [failure, run] = useAttentionAction();
  const { collect } = labels;
  return (
    <div className="mobile-attention__consent">
      <p className="mobile-settings__text">{collect.consentIntro}</p>
      <AttentionFacts facts={collect.consentFacts} />
      <div className="mobile-settings__actions">
        <Button
          variant="primary"
          onClick={() =>
            run(() =>
              attention.setHistory({ on: true }).then(({ done }) => {
                if (!done) throw new Error("refused");
                return onTurnedOn();
              }),
            )
          }
        >
          {collect.turnOn}
        </Button>
      </div>
      {failure ? (
        <ErrorNotice
          locale={locale}
          message={labels[failure]}
          placement="row"
        />
      ) : null}
    </div>
  );
}
