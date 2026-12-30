/**
 * The answer of the interruptions screen (attention-screen.tsx): two figures that say what each of them counts, then
 * the apps by how often they interrupted, each with a bar against the first and where it stands. An app opens in place
 * to its channels, with the evidence of the week; a channel leads to what can be done about it (attention-choices.tsx).
 */
import { useId, useState } from "react";

import { Button } from "@/features/mcp-apps/ui/button";
import {
  ChevronDownIcon,
  ChevronRightIcon,
} from "@/features/mcp-apps/ui/icons";
import { Segmented } from "@/features/mcp-apps/ui/segmented";
import type { AttentionLabels } from "./attention-labels";
import { channelName, dayOf } from "./attention-names";
import {
  REPORTED_SOURCES,
  type AttentionOverview,
  type AttentionSource,
} from "./attention-native";
import {
  rankApps,
  standingOf,
  type AttentionPeriod,
  type RankedApp,
  type Standing,
} from "./attention-ranking";

/** How many apps answer "what disturbs most" before the rest are asked for. */
const FIRST_APPS = 5;

export function AttentionList({
  overview,
  labels,
  now,
  onChoose,
}: {
  overview: AttentionOverview;
  labels: AttentionLabels;
  now: number;
  /** Opens what can be done about a source. */
  onChoose: (source: AttentionSource) => void;
}) {
  const [period, setPeriod] = useState<AttentionPeriod>("week");
  const [all, setAll] = useState(false);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const totals = overview[period];
  const apps = rankApps(overview, period, now);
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
              key={app.id}
              app={app}
              period={period}
              most={apps[0]!.interruptions}
              open={opened[app.id] === true}
              onToggle={(open) =>
                setOpened((before) => ({ ...before, [app.id]: open }))
              }
              labels={labels}
              now={now}
              onChoose={onChoose}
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
  app,
  period,
  most,
  open,
  onToggle,
  labels,
  now,
  onChoose,
}: {
  app: RankedApp;
  period: AttentionPeriod;
  most: number;
  open: boolean;
  onToggle: (open: boolean) => void;
  labels: AttentionLabels;
  now: number;
  onChoose: (source: AttentionSource) => void;
}) {
  const panelId = useId();
  const silence = app.suggested.length > 0;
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
                  app.suggested.map((one) =>
                    app.sources.length > 1 || one.channel
                      ? channelName(one, labels)
                      : undefined,
                  ),
                )
              : standingText(app.standing, now, labels)}
          </span>
        </button>
      </h4>
      <div id={panelId} className="mobile-attention__channels" hidden={!open}>
        {app.sources.map((source) => (
          <Channel
            key={source.id}
            source={source}
            period={period}
            // One line for the app and one for each channel, unless the app's only channel would say the same again.
            standing={
              app.sources.length > 1 ? standingOf(source, now) : undefined
            }
            labels={labels}
            now={now}
            onChoose={onChoose}
          />
        ))}
      </div>
    </li>
  );
}

/** A channel is one row to press: its name, what it did this week and where it stands. */
function Channel({
  source,
  period,
  standing,
  labels,
  now,
  onChoose,
}: {
  source: AttentionSource;
  period: AttentionPeriod;
  standing: Standing | undefined;
  labels: AttentionLabels;
  now: number;
  onChoose: (source: AttentionSource) => void;
}) {
  return (
    <button
      type="button"
      className="mobile-attention__channel"
      onClick={() => onChoose(source)}
    >
      <span className="mobile-attention__words">
        <span className="mobile-attention__channel-name">
          {channelName(source, labels)}
        </span>{" "}
        <span className="mobile-attention__advice">
          {labels.evidence(source.week, source.opened, period === "today")}
        </span>{" "}
        {standing ? (
          <span className="mobile-attention__advice">
            {standingText(standing, now, labels)}
          </span>
        ) : null}
      </span>
      <ChevronRightIcon />
    </button>
  );
}

/** Why nothing is suggested: the owner's rule, a change made not long ago, or what the counts say. */
function standingText(
  standing: Standing,
  now: number,
  labels: AttentionLabels,
): string {
  switch (standing.kind) {
    case "suggest":
      return labels.couldSilence([]);
    case "rule":
      return labels.guide.outcomes[standing.outcome].state;
    case "opened":
      return labels.guide.openedOn(dayOf(standing.at, now, labels));
    case "leave":
      return labels.leaveAlone(labels.reasons[standing.reason]);
  }
}
