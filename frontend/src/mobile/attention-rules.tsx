/**
 * What the owner has decided, folded on the interruptions screen: the rules with the one switch that pauses them, their
 * latest changes with the way to take the last one back, and the settings opened in Android from here. Each part shows
 * only when there is something in it.
 */
import { useState, type ReactNode } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { LeaveIcon } from "@/features/mcp-apps/ui/icons";
import { Notice } from "@/features/mcp-apps/ui/notice";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import { Switch } from "@/features/mcp-apps/ui/switch";
import { AttentionFold } from "./attention-fold";
import type { AttentionLabels } from "./attention-labels";
import { dayOf } from "./attention-names";
import type {
  AttentionDone,
  AttentionOverview,
  AttentionRuleChange,
  SidekickAttentionPlugin,
} from "./attention-native";
import { useAttentionAction } from "./use-attention-action";

type Props = {
  attention: SidekickAttentionPlugin;
  overview: AttentionOverview;
  labels: AttentionLabels;
  locale: AppLocale;
  now: number;
  reload: () => Promise<unknown>;
};

export function AttentionRules(props: Props) {
  return (
    <>
      <Rules {...props} />
      <Opened {...props} />
    </>
  );
}

function Rules({ attention, overview, labels, locale, now, reload }: Props) {
  const { guide } = labels;
  const { items, changes, paused, problem } = overview.rules;
  const [failure, run] = useAttentionAction();
  // The button that was pressed goes with its row: what it did is said here, and the way back stands beside it.
  const [said, setSaid] = useState<string>();
  const idle =
    overview.digest.state === "off" &&
    items.some((rule) => rule.outcome === "digest");
  if (problem) return <Notice tone="warning">{guide.rulesUnread}</Notice>;
  if (items.length === 0 && changes.length === 0 && !paused) return null;

  const change = (action: () => Promise<AttentionDone>, words?: string) =>
    run(() =>
      action().then(({ done }) => {
        if (!done) throw new Error("refused");
        setSaid(words);
        return reload();
      }),
    );
  const undo = () => change(() => attention.undoRule(), guide.ruleUndone);
  return (
    <AttentionFold summary={guide.rulesSummary(items.length, paused)}>
      {said ? <Notice tone="success">{said}</Notice> : null}
      {failure ? (
        <ErrorNotice
          locale={locale}
          message={labels[failure]}
          placement="row"
        />
      ) : null}
      <div className="mobile-attention__switch">
        <span className="mobile-attention__words">
          <span className="mobile-attention__entry-name">
            {guide.pauseRules}
          </span>
          <span className="mobile-settings__meta">{guide.pauseMeaning}</span>
        </span>
        <Switch
          checked={paused}
          label={guide.pauseRules}
          onChange={(next) =>
            change(() => attention.pauseRules({ paused: next }))
          }
        />
      </div>
      {idle ? (
        <p className="mobile-settings__meta">{labels.collect.rulesIdle}</p>
      ) : null}
      {items.length > 0 ? (
        <ul className="mobile-attention__entries">
          {items.map((rule) => (
            <Entry
              key={rule.id}
              name={guide.ruleTarget(rule)}
              meta={guide.outcomes[rule.outcome].state}
            >
              <Button
                variant="quiet"
                aria-label={guide.removeRuleFor(guide.ruleTarget(rule))}
                onClick={() =>
                  change(
                    () => attention.removeRule({ id: rule.id }),
                    guide.ruleRemoved,
                  )
                }
              >
                {guide.remove}
              </Button>
            </Entry>
          ))}
        </ul>
      ) : null}
      {changes.length > 0 ? (
        <>
          <h4 className="mobile-attention__entry-name">
            {guide.changesHeading}
          </h4>
          <ul className="mobile-attention__gaps">
            {changes.map((one, index) => (
              <li key={`${one.at}-${index}`}>
                <span className="mobile-attention__when">
                  {guide.ruleTarget(one)}
                </span>
                <span className="mobile-settings__meta">
                  {changeText(one, now, labels)}
                </span>
              </li>
            ))}
          </ul>
          <Button variant="secondary" onClick={undo}>
            {guide.undoLatest}
          </Button>
        </>
      ) : null}
    </AttentionFold>
  );
}

/** "11 januari. Skyddad av dig, förut: Släpps alltid fram". */
function changeText(
  { at, outcome, before }: AttentionRuleChange,
  now: number,
  labels: AttentionLabels,
): string {
  const { change, outcomes } = labels.guide;
  return `${dayOf(at, now, labels)}. ${change(
    outcome && outcomes[outcome].state,
    before && outcomes[before].state,
  )}`;
}

/** The way back: what was opened in Android, by name and day, and the same setting again. */
function Opened({ attention, overview, labels, locale, now, reload }: Props) {
  const { guide } = labels;
  const [failure, run] = useAttentionAction();
  const { opened, openedProblem } = overview;
  if (openedProblem)
    return <Notice tone="warning">{guide.openedUnread}</Notice>;
  if (opened.length === 0) return null;
  return (
    <AttentionFold summary={guide.openedSummary(opened.length)}>
      <p className="mobile-settings__meta">{guide.openedHelp}</p>
      {failure ? (
        <ErrorNotice
          locale={locale}
          message={labels[failure]}
          placement="row"
        />
      ) : null}
      <ul className="mobile-attention__entries">
        {opened.map((entry) => {
          const name = guide.target(entry);
          return (
            <Entry
              key={entry.id}
              name={name}
              meta={dayOf(entry.at, now, labels)}
            >
              <Button
                variant="quiet"
                className="mobile-attention__out"
                aria-label={guide.changeInAndroidFor(name)}
                onClick={() => run(() => attention.openAgain({ id: entry.id }))}
              >
                {guide.openAgain}
                <LeaveIcon />
              </Button>
              <Button
                variant="quiet"
                aria-label={guide.forgetFor(name)}
                onClick={() =>
                  run(() =>
                    attention
                      .forgetOpened({ id: entry.id })
                      .then(({ done }) => {
                        if (!done) throw new Error("refused");
                        return reload();
                      }),
                  )
                }
              >
                {guide.remove}
              </Button>
            </Entry>
          );
        })}
      </ul>
    </AttentionFold>
  );
}

function Entry({
  name,
  meta,
  children,
}: {
  name: string;
  meta: string;
  children: ReactNode;
}) {
  return (
    <li>
      <span className="mobile-attention__words">
        <span className="mobile-attention__entry-name">{name}</span>
        <span className="mobile-settings__meta">{meta}</span>
      </span>
      <span className="mobile-attention__entry-actions">{children}</span>
    </li>
  );
}
