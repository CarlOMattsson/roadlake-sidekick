/**
 * The interruptions screen (ADR-017, shadow mode): one screen over the settings, opened from their "Avbrott" row. It
 * reads `overview()` from the phone's own counts. First the state, with the one thing to do about it when there is one
 * (AttentionState), then the one source to silence next (attention-next.tsx) and which apps disturb most
 * (attention-list.tsx), and last what the owner has decided (attention-rules.tsx), the gaps, what is read and kept, the
 * counting itself (attention-actions.tsx) and deleting (attention-delete.tsx). What can be done about one source is a
 * step in (attention-choices.tsx), and so is what was collected (attention-collected.tsx). Nothing here changes a notification, and nothing of the report reaches the transport,
 * the server or a log.
 *
 * Without access it is the disclosure instead (attention-intro.tsx), and only its button opens Android's setting.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { BackHeader } from "@/features/mcp-apps/ui/back-header";
import { AppFrame } from "@/features/mcp-apps/ui/layout";
import { ChevronRightIcon } from "@/features/mcp-apps/ui/icons";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import { useRead } from "@/features/mcp-apps/ui/use-read";
import { AttentionActions } from "./attention-actions";
import { AttentionChoices } from "./attention-choices";
import { AttentionCollected } from "./attention-collected";
import type { NoticeTask } from "./notice-task";
import { AttentionDelete } from "./attention-delete";
import { AttentionFold } from "./attention-fold";
import { AttentionFacts, AttentionIntro } from "./attention-intro";
import { attentionLabelsFor, type AttentionLabels } from "./attention-labels";
import { AttentionList } from "./attention-list";
import { momentOf, nextDigest } from "./attention-names";
import type {
  AttentionGap,
  AttentionOverview,
  AttentionSource,
  SidekickAttentionPlugin,
} from "./attention-native";
import { AttentionNext } from "./attention-next";
import { AttentionRules } from "./attention-rules";
import {
  AttentionState,
  RulesLostNotice,
  SaidNotice,
  StoreNotice,
  type Said,
} from "./attention-state";
import { settingsLabelsFor } from "./settings-labels";
import "./settings-panel.css";
import "./attention-screen.css";

export type AttentionScreenProps = {
  attention: SidekickAttentionPlugin;
  locale: AppLocale;
  /** Changes when the app comes back to the foreground: the owner may have been in Android's settings. */
  refreshKey: number;
  /** "‹ Inställningar" and system Back. */
  onBack: () => void;
  /** Tells the app what system Back does first: it leaves the step in, when there is one, and says so with true. */
  registerBack?: (handler: (() => boolean) | undefined) => void;
  /** Opens with what was collected in front: the digest's notification was pressed. */
  startCollected?: boolean;
  /** Opens Android's settings for Sidekick's own notifications, for a test that was not allowed. */
  onNotificationSettings?: () => void;
  /** Opens the task form with one collected notification. */
  onCreateTask?: (task: NoticeTask) => void;
};

export function AttentionScreen({
  attention,
  locale,
  refreshKey,
  onBack,
  registerBack,
  startCollected = false,
  onNotificationSettings,
  onCreateTask,
}: AttentionScreenProps) {
  const labels = attentionLabelsFor(locale);
  const root = useRef<HTMLElement>(null);
  const read = useCallback(() => attention.overview(), [attention]);
  const [overview, retry, replace] = useRead(read, refreshKey);
  /** Reads again in place, after something here changed what there is to show. */
  const reload = useCallback(
    () => attention.overview().then(replace, () => retry()),
    [attention, replace, retry],
  );
  useEffect(() => {
    root.current?.focus();
  }, []);
  // What was just done, on the state line at the top, with the way back when there is one.
  const [said, setSaid] = useState<Said>();
  // One step in: a source by its id, or what was collected. What opened it gets the focus back.
  const [step, setStep] = useState<Step | undefined>(
    startCollected ? "collected" : undefined,
  );
  const opener = useRef<HTMLElement | null>(null);
  const enter = useCallback((into: Step) => {
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setSaid(undefined);
    setStep(into);
  }, []);
  const ready = overview.phase === "ready" ? overview.value : undefined;
  const collected = step === "collected" && ready?.supported === true;
  const chosen =
    typeof step === "object"
      ? ready?.sources.find((source) => source.id === step.source)
      : undefined;
  useEffect(() => {
    if (step !== undefined || !opener.current) return;
    opener.current.focus();
    opener.current = null;
  }, [step]);
  const inStep = collected || chosen !== undefined;
  useLayoutEffect(() => {
    if (!inStep) return undefined;
    registerBack?.(() => {
      setStep(undefined);
      return true;
    });
    return () => registerBack?.(undefined);
  }, [inStep, registerBack]);
  /** Out of the step after something was done there: the focus goes to what is said about it. */
  function leaveWith(done: Said) {
    opener.current = null;
    setStep(undefined);
    setSaid(done);
  }
  return (
    <AppFrame mode="full">
      <section
        ref={root}
        className="mobile-settings mobile-attention"
        aria-label={labels.title}
        tabIndex={-1}
        lang={locale}
        hidden={inStep}
      >
        <BackHeader
          label={settingsLabelsFor(locale).title}
          onBack={onBack}
          title={labels.title}
        />
        {overview.phase === "reading" ? (
          <p role="status" className="mobile-settings__meta">
            {labels.loading}
          </p>
        ) : overview.phase === "failed" ? (
          <ErrorNotice
            locale={locale}
            message={labels.failed}
            placement="row"
            onRetry={retry}
          />
        ) : (
          <Content
            attention={attention}
            overview={overview.value}
            labels={labels}
            locale={locale}
            reload={reload}
            said={said}
            onSaid={setSaid}
            onEnter={enter}
            onBack={onBack}
            onNotificationSettings={onNotificationSettings}
          />
        )}
      </section>
      {ready && inStep ? (
        <section
          className="mobile-settings mobile-attention"
          aria-label={labels.title}
          lang={locale}
        >
          {chosen ? (
            <AttentionChoices
              attention={attention}
              source={chosen}
              labels={labels}
              locale={locale}
              paused={ready.rules.paused}
              history={ready.digest.state !== "off"}
              reload={reload}
              onBack={() => setStep(undefined)}
              onChanged={(text) => leaveWith({ text, undo: true })}
            />
          ) : (
            <AttentionCollected
              attention={attention}
              overview={ready}
              labels={labels}
              locale={locale}
              reload={reload}
              onBack={() => setStep(undefined)}
              onTurnedOff={(text) => leaveWith({ text })}
              onNotificationSettings={onNotificationSettings}
              onCreateTask={onCreateTask}
            />
          )}
        </section>
      ) : null}
    </AppFrame>
  );
}

type Step = "collected" | { source: string };

type ContentProps = Pick<
  AttentionScreenProps,
  "attention" | "locale" | "onBack" | "onNotificationSettings"
> & {
  overview: AttentionOverview;
  labels: AttentionLabels;
  reload: () => Promise<unknown>;
  said: Said | undefined;
  onSaid: (said: Said | undefined) => void;
  onEnter: (into: Step) => void;
};

function Content({
  attention,
  overview,
  labels,
  locale,
  reload,
  said,
  onSaid,
  onEnter,
  onBack,
  onNotificationSettings,
}: ContentProps) {
  const [now] = useState(() => Date.now());
  const state = useRef<HTMLDivElement>(null);
  const toState = useRef(false);
  const settle = useCallback(() => {
    toState.current = true;
    return reload();
  }, [reload]);
  // What was pressed may be gone with the new answer: the focus goes to the line that says what is true now.
  useEffect(() => {
    if (!toState.current) return;
    toState.current = false;
    state.current?.focus({ preventScroll: true });
    state.current?.scrollIntoView?.({ block: "center" });
  }, [overview]);
  // Something was done one step in: it is said at the top, over counts and rules that are read again.
  useEffect(() => {
    if (said) void settle();
  }, [said, settle]);

  if (!overview.supported)
    return <p className="mobile-settings__text">{labels.unsupported}</p>;

  const { status, week, digest } = overview;
  const history = digest.state !== "off";
  const choose = (source: AttentionSource) => onEnter({ source: source.id });
  const collected = (
    <button
      type="button"
      className="mobile-settings__row"
      onClick={() => onEnter("collected")}
    >
      <span className="mobile-attention__words">
        {history ? labels.collect.title : labels.collect.offer}{" "}
        <span className="mobile-settings__meta">
          {!history
            ? labels.collect.offerMeaning
            : digest.state === "unavailable"
              ? labels.collect.unreadable
              : labels.collect.row(digest.waiting, nextDigest(digest, labels))}
        </span>
      </span>
      <ChevronRightIcon />
    </button>
  );
  const counted = week.received + week.interruptions + week.protected > 0;
  const shared = { attention, overview, labels, locale };
  const remove = (
    <AttentionDelete
      {...shared}
      counts={
        history ||
        counted ||
        overview.gaps.length > 0 ||
        overview.full ||
        overview.storeProblem
      }
      onDeleted={(text) => onSaid({ text })}
    />
  );
  const rules = (
    <AttentionRules
      {...shared}
      now={now}
      reload={() => {
        // "Ångra" at the top would take back this change and not the one it stands beside.
        onSaid(undefined);
        return reload();
      }}
    />
  );
  return (
    <>
      <div ref={state} className="mobile-attention__state" tabIndex={-1}>
        {digest.rulesLost ? (
          <RulesLostNotice {...shared} settle={settle} />
        ) : null}
        {said ? (
          <SaidNotice
            attention={attention}
            said={said}
            labels={labels}
            locale={locale}
            onSaid={onSaid}
          />
        ) : null}
        {status === "access_missing" ? (
          <StoreNotice {...shared} reload={reload} />
        ) : (
          <AttentionState
            {...shared}
            now={now}
            settle={settle}
            reload={reload}
          />
        )}
      </div>
      {status === "access_missing" ? (
        <>
          <AttentionIntro
            attention={attention}
            labels={labels}
            locale={locale}
            history={history}
            onCancel={onBack}
          />
          {/* What is left from an earlier access can still be looked at and deleted. */}
          {history ? collected : null}
          {rules}
          {remove}
        </>
      ) : (
        <>
          {history ? collected : null}
          {counted ? (
            <>
              <AttentionNext
                {...shared}
                now={now}
                leads={status === "collecting" && !overview.full}
                reload={reload}
                onChoose={choose}
              />
              <AttentionList
                overview={overview}
                labels={labels}
                now={now}
                onChoose={choose}
              />
            </>
          ) : overview.storeProblem || status === "connecting" ? null : (
            <p className="mobile-settings__text">
              {status === "collecting" ? labels.empty : labels.nothingCounted}
            </p>
          )}
          <div className="mobile-attention__folds">
            {history || status === "access_revoked" ? null : collected}
            {rules}
            <Gaps gaps={overview.gaps} labels={labels} />
            <AttentionFold summary={labels.aboutHeading}>
              <AttentionFacts facts={labels.facts} history={history} />
            </AttentionFold>
          </div>
          <AttentionActions
            attention={attention}
            status={status}
            labels={labels}
            locale={locale}
            settle={settle}
            onNotificationSettings={onNotificationSettings}
          />
          {remove}
        </>
      )}
    </>
  );
}

function Gaps({
  gaps,
  labels,
}: {
  gaps: AttentionGap[];
  labels: AttentionLabels;
}) {
  if (gaps.length === 0) return null;
  return (
    <AttentionFold summary={labels.gapsSummary(gaps.length)}>
      <p className="mobile-settings__meta">{labels.gapsHelp}</p>
      <ul className="mobile-attention__gaps">
        {[...gaps].reverse().map((gap) => (
          <li key={gap.from}>
            <span className="mobile-attention__when">
              {gap.to === undefined
                ? labels.gapOngoing(momentOf(gap.from, labels))
                : `${momentOf(gap.from, labels)} – ${gapEnd(gap.from, gap.to, labels)}`}
            </span>
            <span className="mobile-settings__meta">
              {labels.gapReasons[gap.reason]}
            </span>
          </li>
        ))}
      </ul>
    </AttentionFold>
  );
}

/** The end of a gap: the time alone on the day it began. */
function gapEnd(from: number, to: number, labels: AttentionLabels): string {
  return new Date(from).toDateString() === new Date(to).toDateString()
    ? new Intl.DateTimeFormat(labels.dateLocale, {
        hour: "2-digit",
        minute: "2-digit",
      }).format(to)
    : momentOf(to, labels);
}
