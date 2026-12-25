/**
 * The answer of the interruptions screen (attention-screen.tsx): two figures that say what each of them counts, then
 * the apps by how often they interrupted, each with a bar against the first. An app opens in place to its channels,
 * with the evidence of the week and the way to Android's own settings; the one worth changing first is already open.
 * The suggestions are words only.
 */
import { useId, useState } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { ChevronDownIcon, LeaveIcon } from "@/features/mcp-apps/ui/icons";
import { Segmented } from "@/features/mcp-apps/ui/segmented";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import type { AttentionLabels } from "./attention-labels";
import {
  REPORTED_SOURCES,
  type AttentionOverview,
  type AttentionSource,
  type SidekickAttentionPlugin,
} from "./attention-native";
import {
  rankApps,
  worstToChange,
  type AttentionPeriod,
  type RankedApp,
} from "./attention-ranking";

/** How many apps answer "what disturbs most" before the rest are asked for. */
const FIRST_APPS = 5;

export type AttentionListProps = {
  attention: SidekickAttentionPlugin;
  overview: AttentionOverview;
  labels: AttentionLabels;
  locale: AppLocale;
  /** The one filled button of the screen is the worst channel's, unless something above the list needs it more. */
  leads: boolean;
};

export function AttentionList({
  attention,
  overview,
  labels,
  locale,
  leads,
}: AttentionListProps) {
  const [period, setPeriod] = useState<AttentionPeriod>("week");
  const [all, setAll] = useState(false);
  /** The apps the owner opened or closed; the others stand as the screen has them. */
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const totals = overview[period];
  const apps = rankApps(overview, period);
  const worst = worstToChange(apps);
  const loud = apps.filter((app) => app.interruptions > 0);
  const shown = all ? apps : loud.slice(0, FIRST_APPS);
  const capped = overview.sources.length >= REPORTED_SOURCES;
  return (
    <>
      <Segmented
        label={labels.periodLabel}
        options={[
          { value: "today", label: labels.today },
          { value: "week", label: labels.week },
        ]}
        value={period}
        onChange={setPeriod}
      />
      <dl className="mobile-attention__totals" data-testid="attention-totals">
        <Figure
          name={labels.interruptions(totals.interruptions)}
          value={totals.interruptions}
          meaning={labels.interruptionsMeaning}
          strong
        />
        <Figure
          name={labels.received(totals.received)}
          value={totals.received}
          meaning={labels.receivedMeaning}
        />
      </dl>
      <h3 className="mobile-settings__section">{labels.sourcesHeading}</h3>
      {loud.length === 0 ? (
        <p className="mobile-settings__text">{labels.noneLoud[period]}</p>
      ) : null}
      {shown.length > 0 ? (
        <ol className="mobile-attention__apps">
          {shown.map((app) => (
            <App
              key={app.app}
              attention={attention}
              app={app}
              period={period}
              most={apps[0]!.interruptions}
              open={chosen[app.app] ?? app === worst}
              onToggle={(open) =>
                setChosen((before) => ({ ...before, [app.app]: open }))
              }
              leads={leads && app === worst}
              labels={labels}
              locale={locale}
            />
          ))}
        </ol>
      ) : null}
      {apps.length > Math.min(loud.length, FIRST_APPS) ? (
        <Button
          variant="quiet"
          className="mobile-attention__link"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? labels.showFewer : labels.showAll(apps.length, capped)}
        </Button>
      ) : null}
      {capped ? (
        <p className="mobile-settings__meta">
          {labels.capped(REPORTED_SOURCES)}
        </p>
      ) : null}
      {loud.length > 0 ? (
        <p className="mobile-settings__meta">
          {worst ? labels.adviceBasis : labels.noAdvice}
        </p>
      ) : null}
      {totals.protected > 0 ? (
        <p className="mobile-settings__meta">
          {labels.protected(totals.protected)}
        </p>
      ) : null}
    </>
  );
}

/** "133 avbrott" and under it what that is: the number and its name are read as one. */
function Figure({
  name,
  value,
  meaning,
  strong = false,
}: {
  name: string;
  value: number;
  meaning: string;
  strong?: boolean;
}) {
  return (
    <div data-strong={strong || undefined}>
      <dt>{name}</dt>
      <dd className="mobile-attention__number">{value}</dd>
      <dd className="mobile-settings__meta">{meaning}</dd>
    </div>
  );
}

function App({
  attention,
  app,
  period,
  most,
  open,
  onToggle,
  leads,
  labels,
  locale,
}: {
  attention: SidekickAttentionPlugin;
  app: RankedApp;
  period: AttentionPeriod;
  most: number;
  open: boolean;
  onToggle: (open: boolean) => void;
  leads: boolean;
  labels: AttentionLabels;
  locale: AppLocale;
}) {
  const panelId = useId();
  const silence = app.couldSilence.length > 0;
  return (
    <li className="mobile-attention__app" data-silence={silence || undefined}>
      <h4 className="mobile-attention__name">
        <button
          type="button"
          className="mobile-attention__open"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => onToggle(!open)}
        >
          <span className="mobile-attention__line">
            <span className="mobile-attention__label">{app.app}</span>{" "}
            <span className="mobile-attention__count">
              {app.interruptions}{" "}
              <span className="mobile-attention__unit">
                {labels.interruptions(app.interruptions)}
              </span>
            </span>
            <ChevronDownIcon />
          </span>
          <span className="mobile-attention__track" aria-hidden="true">
            <span
              style={{
                width: `${most > 0 ? (app.interruptions / most) * 100 : 0}%`,
              }}
            />
          </span>{" "}
          <span className="mobile-attention__advice">
            {silence
              ? labels.couldSilence(
                  app.couldSilence.map(
                    (one) =>
                      one.channel ??
                      (app.sources.length > 1
                        ? labels.otherChannel
                        : undefined),
                  ),
                )
              : app.leaveAlone
                ? labels.leaveAlone(labels.reasons[app.leaveAlone])
                : null}
          </span>
        </button>
      </h4>
      <div id={panelId} className="mobile-attention__channels" hidden={!open}>
        {silence ? (
          <p className="mobile-settings__meta">{labels.silenceHow}</p>
        ) : null}
        {app.sources.map((source) => (
          <Channel
            key={source.id}
            attention={attention}
            source={source}
            period={period}
            alone={app.sources.length === 1}
            mixed={silence}
            leads={leads && source === app.couldSilence[0]}
            labels={labels}
            locale={locale}
          />
        ))}
      </div>
    </li>
  );
}

function Channel({
  attention,
  source,
  period,
  alone,
  mixed,
  leads,
  labels,
  locale,
}: {
  attention: SidekickAttentionPlugin;
  source: AttentionSource;
  period: AttentionPeriod;
  /** The app's only channel: its advice already stands in the app's row. */
  alone: boolean;
  /** Another of the app's channels could be silenced: this one says why it is not among them. */
  mixed: boolean;
  leads: boolean;
  labels: AttentionLabels;
  locale: AppLocale;
}) {
  const [outcome, setOutcome] = useState<"opened" | "failed">();
  const silence = source.advice === "could_collect";
  const channel =
    source.channel ??
    (source.conversation
      ? labels.conversations
      : alone
        ? undefined
        : labels.otherChannel);

  function openSettings() {
    setOutcome(undefined);
    attention.openSourceSettings({ id: source.id }).then(
      (result) => setOutcome(result.opened ? "opened" : "failed"),
      () => setOutcome("failed"),
    );
  }

  return (
    <div className="mobile-attention__channel">
      <div className="mobile-attention__words">
        {channel && !(alone && silence) ? <h5>{channel}</h5> : null}
        <p className="mobile-settings__meta">
          {labels.evidence(source.week, source.opened, period === "today")}
        </p>
        {mixed && source.advice !== "could_collect" ? (
          <p className="mobile-settings__meta">
            {labels.leaveAlone(labels.reasons[source.advice])}
          </p>
        ) : null}
        {source.conversation ? (
          <p className="mobile-settings__meta">
            {labels.conversationsTogether}
          </p>
        ) : null}
      </div>
      <Button
        variant={silence ? (leads ? "primary" : "secondary") : "quiet"}
        className="mobile-attention__out"
        aria-label={labels.channelSettingsFor(
          source.channel ? `${source.app}, ${source.channel}` : source.app,
        )}
        onClick={openSettings}
      >
        {labels.channelSettings}
        <LeaveIcon />
      </Button>
      {outcome === "opened" ? (
        <p role="status" className="mobile-settings__meta">
          {labels.changedNote}
        </p>
      ) : null}
      {outcome === "failed" ? (
        <ErrorNotice
          locale={locale}
          message={labels.settingsFailed}
          placement="row"
        />
      ) : null}
    </div>
  );
}
