/** One measured category that is on: its latest value, and the ways to pause, delete or stop. */
import { Button } from "@/features/mcp-apps/ui/button";
import {
  sourceName,
  valueText,
  whenText,
} from "@/features/start-app/health/words";
import { ConfirmDelete } from "./attention-delete";
import type { HealthCategory } from "./health-native";
import {
  HealthStep,
  useHealthAction,
  type HealthSetupContext,
} from "./health-parts";

export function CategoryStep({
  context,
  category,
  back,
  onBack,
}: {
  context: HealthSetupContext;
  category: HealthCategory;
  back: string;
  onBack: () => void;
}) {
  const { plugin, overview, reload, t, words, locale } = context;
  const { busy, run, notice } = useHealthAction(context, reload);
  const status = overview.status.categories.find(
    (item) => item.category === category,
  );
  if (!status) return null;
  const { latest, state, storage } = status;
  const paused = storage === "paused";
  const problem = paused
    ? undefined
    : {
        not_allowed: t.notAllowedText,
        no_data: t.noDataText,
        failed: t.readFailedText,
        unavailable: undefined,
        off: undefined,
        ready: undefined,
      }[state];
  return (
    <HealthStep
      title={words.category[category]}
      back={back}
      onBack={onBack}
      locale={locale}
    >
      <p role="status" className="mobile-settings__meta">
        {paused ? t.states.paused : t.states.on}
      </p>
      {latest ? (
        <p className="mobile-settings__text">
          {`${valueText(category, latest.value, words)} ${whenText({ category, day: latest.day }, new Date(), words)} · ${sourceName(latest.source)}`}
        </p>
      ) : null}
      {problem ? (
        <div className="mobile-health__notice">
          <p className="mobile-settings__text">{problem}</p>
          {state === "failed" ? null : (
            <Button
              variant="secondary"
              onClick={() => run(() => plugin.openSettings())}
            >
              {t.openHealthConnect}
            </Button>
          )}
        </div>
      ) : null}
      <div className="mobile-settings__actions">
        <Button
          variant="secondary"
          aria-disabled={busy || undefined}
          onClick={() =>
            run(() =>
              plugin.pause({ purpose: category, paused: !paused }).then(reload),
            )
          }
        >
          {paused ? t.resume : t.pause}
        </Button>
      </div>
      {notice}
      {/* A permission taken back says it in its own notice above. */}
      {!paused && state === "not_allowed" ? null : (
        <p className="mobile-settings__meta">
          {paused ? t.pausedMeans : t.pauseMeans}
        </p>
      )}
      <div className="mobile-health__delete">
        <p className="mobile-settings__meta">{t.deletedElsewhere}</p>
        <ConfirmDelete
          label={t.deleteData}
          question={[t.deleteDataQuestion, t.backups]}
          labels={t}
          locale={locale}
          onDelete={() => plugin.deleteData({ category }).then(() => true)}
          onDeleted={() => void reload()}
        />
        <ConfirmDelete
          label={t.withdraw}
          question={[t.withdrawQuestion, t.backups]}
          labels={t}
          locale={locale}
          onDelete={() =>
            plugin.withdraw({ purpose: category }).then(() => true)
          }
          onDeleted={() => void reload().then(onBack)}
        />
      </div>
    </HealthStep>
  );
}
