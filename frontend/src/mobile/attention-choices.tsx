/**
 * What can be done about one source: a screen over the interruptions, one step in. Android's own setting comes first,
 * since only that makes the phone quieter; then the rules for what Sidekick does. A rule is shown with what it would
 * have covered in the past week, and what the counts cannot say, before it can be saved. Collecting asks first for the
 * owner's yes to keep text, since a rule that collects does nothing without it.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { BackHeader } from "@/features/mcp-apps/ui/back-header";
import { Button } from "@/features/mcp-apps/ui/button";
import { ChevronDownIcon, LeaveIcon } from "@/features/mcp-apps/ui/icons";
import { Segmented } from "@/features/mcp-apps/ui/segmented";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import { useRead } from "@/features/mcp-apps/ui/use-read";
import { AttentionConsent } from "./attention-consent";
import type { AttentionLabels } from "./attention-labels";
import type {
  AttentionPreview,
  AttentionRuleOutcome,
  AttentionSource,
  SidekickAttentionPlugin,
} from "./attention-native";
import { channelName } from "./attention-names";
import { useAttentionAction } from "./use-attention-action";
import { sourceName, useOpenSettings } from "./use-open-settings";

type Shared = {
  attention: SidekickAttentionPlugin;
  source: AttentionSource;
  labels: AttentionLabels;
  locale: AppLocale;
  /** The rules are paused: a new one waits too, unless it protects. */
  paused: boolean;
  /** The owner has said yes to keeping text. */
  history: boolean;
  reload: () => Promise<unknown>;
  /** A rule was saved or removed: `said` is what the screen behind says about it. */
  onChanged: (said: string) => void;
};

export function AttentionChoices({
  onBack,
  ...shared
}: Shared & { onBack: () => void }) {
  const { attention, source, labels, locale, reload } = shared;
  const { guide } = labels;
  const root = useRef<HTMLDivElement>(null);
  const [note, open] = useOpenSettings({ attention, labels, locale, reload });
  const [whole, setWhole] = useState(!source.ownChannel);
  const [chosen, setChosen] = useState<AttentionRuleOutcome>();
  useEffect(() => {
    root.current?.focus();
    root.current?.scrollIntoView?.({ block: "start" });
  }, []);
  // A whole app of which no channel is known can only be protected.
  const outcomes: AttentionRuleOutcome[] =
    whole && source.appChannels === 0
      ? ["protect"]
      : ["digest", "pass", "protect"];
  return (
    <div
      ref={root}
      className="mobile-attention__choices"
      role="group"
      aria-label={sourceName(source, labels)}
      tabIndex={-1}
    >
      <BackHeader label={labels.title} onBack={onBack} title={source.app} />
      <div>
        <p className="mobile-attention__why">{channelName(source, labels)}</p>
        <p className="mobile-settings__meta">
          {labels.evidence(source.week, source.opened, true)}
        </p>
      </div>
      <div className="mobile-settings__actions">
        <Button
          variant="primary"
          className="mobile-attention__out"
          onClick={() => open(source)}
        >
          {guide.changeInAndroid}
          <LeaveIcon />
        </Button>
      </div>
      {note}
      <p className="mobile-settings__meta">
        {source.ownChannel ? labels.silenceHow : labels.wholeAppHow}
      </p>
      <h3 className="mobile-settings__section">{guide.sidekickHeading}</h3>
      <p className="mobile-settings__meta">{guide.ruleMeaning}</p>
      {source.ownChannel ? (
        <Segmented
          label={guide.scopeLabel}
          options={[
            { value: "channel", label: guide.scopeChannel },
            { value: "app", label: guide.scopeApp },
          ]}
          value={whole ? "app" : "channel"}
          onChange={(scope) => setWhole(scope === "app")}
        />
      ) : (
        <p className="mobile-settings__meta">{guide.scopeAppOnly}</p>
      )}
      <ul className="mobile-attention__apps">
        {outcomes.map((outcome) => (
          <Choice
            key={outcome}
            {...shared}
            outcome={outcome}
            whole={whole}
            open={chosen === outcome}
            onToggle={() => setChosen(chosen === outcome ? undefined : outcome)}
          />
        ))}
      </ul>
    </div>
  );
}

function Choice({
  outcome,
  open,
  onToggle,
  ...rest
}: Shared & {
  outcome: AttentionRuleOutcome;
  whole: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const panelId = useId();
  const { guide } = rest.labels;
  const { name, help } = guide.outcomes[outcome];
  return (
    <li className="mobile-attention__app">
      <button
        type="button"
        className="mobile-attention__open"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span className="mobile-attention__line">
          <span className="mobile-attention__label">{name}</span>{" "}
          {rest.source.rule === outcome ? (
            <span className="mobile-attention__unit">{guide.inForce}</span>
          ) : null}
          <ChevronDownIcon />
        </span>{" "}
        <span className="mobile-attention__advice">{help}</span>
      </button>
      <div id={panelId} hidden={!open}>
        {!open ? null : outcome === "digest" && !rest.history ? (
          <AttentionConsent
            attention={rest.attention}
            labels={rest.labels}
            locale={rest.locale}
            onTurnedOn={rest.reload}
          />
        ) : (
          <Preview outcome={outcome} {...rest} />
        )}
      </div>
    </li>
  );
}

/** What the rule would have covered, and the button that saves exactly that rule. */
function Preview({
  attention,
  source,
  outcome,
  whole,
  labels,
  locale,
  paused,
  history,
  onChanged,
}: Shared & { outcome: AttentionRuleOutcome; whole: boolean }) {
  const { guide } = labels;
  const [failure, run] = useAttentionAction();
  const id = source.id;
  const read = useCallback(
    () =>
      attention.previewRule({ source: id, whole, outcome }).then((answer) => {
        if (!answer.available) throw new Error("unavailable");
        return answer;
      }),
    [attention, id, whole, outcome],
  );
  const [preview, retry] = useRead<AttentionPreview>(read);
  if (preview.phase === "reading")
    return (
      <p role="status" className="mobile-settings__meta">
        {labels.loading}
      </p>
    );
  if (preview.phase === "failed")
    return (
      <ErrorNotice
        locale={locale}
        message={guide.previewFailed}
        placement="row"
        onRetry={retry}
      />
    );
  const rule = preview.value;
  if (rule.protectedApp)
    return <p className="mobile-settings__text">{guide.shippedProtection}</p>;

  const change = (action: Promise<{ done: boolean }>, said: string) =>
    run(() =>
      action.then(({ done }) => {
        if (!done) throw new Error("refused");
        onChanged(said);
      }),
    );
  return (
    <div className="mobile-attention__preview">
      <h4>{guide.previewHeading}</h4>
      {[
        coveredText(rule, labels),
        unknownText(rule, labels),
        ruleText(rule, outcome, history, labels),
      ].map((text) => (text ? <p key={text}>{text}</p> : null))}
      {paused && outcome !== "protect" ? <p>{guide.whilePaused}</p> : null}
      {rule.current ? <p>{guide.alreadyThere}</p> : null}
      <div className="mobile-settings__actions">
        {rule.current ? (
          <Button
            variant="secondary"
            onClick={() =>
              change(attention.removeRule({ id: rule.id }), guide.ruleRemoved)
            }
          >
            {guide.removeRule}
          </Button>
        ) : (
          <Button
            variant="secondary"
            onClick={() =>
              change(attention.confirmRule({ id: rule.id }), guide.ruleSaved)
            }
          >
            {guide.saveRule}
          </Button>
        )}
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

const any = ({ received, interruptions }: AttentionPreview["applied"]) =>
  received + interruptions > 0;

/** The week under the rule. */
function coveredText(rule: AttentionPreview, { guide }: AttentionLabels) {
  return [
    guide.previewApplied(rule.applied),
    any(rule.leftAlone) ? guide.previewOthers(rule.leftAlone) : undefined,
  ]
    .filter(Boolean)
    .join(" ");
}

/** What the counts cannot say about it. */
function unknownText(rule: AttentionPreview, { guide }: AttentionLabels) {
  return [
    any(rule.unknown) ? guide.previewUnknown(rule.unknown) : undefined,
    ...rule.limits.map((limit) => guide.previewLimits[limit]),
  ]
    .filter(Boolean)
    .join(" ");
}

/** What the rule covers from now on. */
function ruleText(
  rule: AttentionPreview,
  outcome: AttentionRuleOutcome,
  history: boolean,
  { guide, collect }: AttentionLabels,
) {
  const { channels, replaces, current } = rule;
  return [
    channels && channels.count > 0
      ? guide.previewChannels(channels.names, channels.count)
      : undefined,
    channels ? guide.laterChannels[outcome] : undefined,
    outcome === "protect" ? guide.protectKeepsCounts : undefined,
    outcome === "protect" && history ? collect.protectDeletes : undefined,
    replaces && !current
      ? guide.replaces(guide.outcomes[replaces].state)
      : undefined,
  ]
    .filter(Boolean)
    .join(" ");
}
