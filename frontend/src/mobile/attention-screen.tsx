/**
 * The interruptions screen (ADR-017, shadow mode): one screen over the settings, opened from their "Avbrott" row. It
 * reads `overview()` from the phone's own counts. First the state, with the one thing to do about it when there is one
 * (AttentionState), then which apps disturb most and the way to Android's settings for them (attention-list.tsx), and
 * last the gaps, what is read and kept, and the counting itself (attention-actions.tsx). Nothing here changes a
 * notification, and nothing of the report reaches the transport, the server or a log.
 *
 * Without access it is the disclosure instead (attention-intro.tsx), and only its button opens Android's setting.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { BackHeader } from "@/features/mcp-apps/ui/back-header";
import { Button } from "@/features/mcp-apps/ui/button";
import { AppFrame } from "@/features/mcp-apps/ui/layout";
import { Notice } from "@/features/mcp-apps/ui/notice";
import { ErrorNotice, errorLabelsFor } from "@/features/mcp-apps/ui/states";
import { useRead } from "@/features/mcp-apps/ui/use-read";
import { AttentionActions, DeleteAll } from "./attention-actions";
import { AttentionFold } from "./attention-fold";
import { AttentionFacts, AttentionIntro } from "./attention-intro";
import { attentionLabelsFor, type AttentionLabels } from "./attention-labels";
import { AttentionList } from "./attention-list";
import type {
  AttentionGap,
  AttentionOverview,
  SidekickAttentionPlugin,
} from "./attention-native";
import { settingsLabelsFor } from "./settings-labels";
import { useAttentionAction } from "./use-attention-action";
import "./settings-panel.css";
import "./attention-screen.css";

export type AttentionScreenProps = {
  attention: SidekickAttentionPlugin;
  locale: AppLocale;
  /** Changes when the app comes back to the foreground: the owner may have been in Android's settings. */
  refreshKey: number;
  /** "‹ Inställningar" and system Back. */
  onBack: () => void;
  /** Opens Android's settings for Sidekick's own notifications, for a test that was not allowed. */
  onNotificationSettings?: () => void;
};

const CONNECT_REREAD_MS = 2_000;
/** Android usually binds the listener within a second or two; after this many reads the screen says what to try. */
const CONNECT_REREADS = 4;
const WEEK_MS = 7 * 86_400_000;

export function AttentionScreen({
  attention,
  locale,
  refreshKey,
  onBack,
  onNotificationSettings,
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
  return (
    <AppFrame mode="full">
      <section
        ref={root}
        className="mobile-settings mobile-attention"
        aria-label={labels.title}
        tabIndex={-1}
        lang={locale}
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
            onBack={onBack}
            onNotificationSettings={onNotificationSettings}
          />
        )}
      </section>
    </AppFrame>
  );
}

type ContentProps = Pick<
  AttentionScreenProps,
  "attention" | "locale" | "onBack" | "onNotificationSettings"
> & {
  overview: AttentionOverview;
  labels: AttentionLabels;
  reload: () => Promise<unknown>;
};

function Content({
  attention,
  overview,
  labels,
  locale,
  reload,
  onBack,
  onNotificationSettings,
}: ContentProps) {
  const [deleted, setDeleted] = useState(false);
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

  if (!overview.supported)
    return <p className="mobile-settings__text">{labels.unsupported}</p>;

  const { status, week } = overview;
  const counted = week.received + week.interruptions + week.protected > 0;
  return (
    <>
      <div ref={state} className="mobile-attention__state" tabIndex={-1}>
        {deleted && !counted ? (
          <Notice tone="success">{labels.deleted}</Notice>
        ) : null}
        {status === "access_missing" ? (
          <StoreNotice
            overview={overview}
            labels={labels}
            locale={locale}
            reload={reload}
          />
        ) : (
          <AttentionState
            attention={attention}
            overview={overview}
            labels={labels}
            locale={locale}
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
            onCancel={onBack}
          />
          {/* Counts from an earlier access that cannot be read can still be deleted. */}
          {overview.storeProblem ? (
            <DeleteAll
              attention={attention}
              status={status}
              labels={labels}
              locale={locale}
              onDeleted={() => {
                setDeleted(true);
                void settle();
              }}
            />
          ) : null}
        </>
      ) : (
        <>
          {counted ? (
            <AttentionList
              attention={attention}
              overview={overview}
              labels={labels}
              locale={locale}
              leads={status === "collecting" && !overview.full}
            />
          ) : overview.storeProblem || status === "connecting" ? null : (
            <p className="mobile-settings__text">
              {status === "collecting" ? labels.empty : labels.nothingCounted}
            </p>
          )}
          <div className="mobile-attention__folds">
            <Gaps gaps={overview.gaps} labels={labels} />
            <AttentionFold summary={labels.aboutHeading}>
              <AttentionFacts labels={labels} />
            </AttentionFold>
          </div>
          <AttentionActions
            attention={attention}
            status={status}
            kept={
              counted ||
              overview.gaps.length > 0 ||
              overview.full ||
              overview.storeProblem
            }
            labels={labels}
            locale={locale}
            settle={settle}
            onDeleted={() => setDeleted(true)}
            onNotificationSettings={onNotificationSettings}
          />
        </>
      )}
    </>
  );
}

/** Whether the phone counts, in one line; when it does not, why, since when, and the one button that helps. */
function AttentionState({
  attention,
  overview,
  labels,
  locale,
  settle,
  reload,
}: Omit<ContentProps, "onBack" | "onNotificationSettings"> & {
  settle: () => Promise<unknown>;
}) {
  const [failure, run] = useAttentionAction();
  const [now] = useState(() => Date.now());
  const { status, since } = overview;
  const open = overview.gaps.find((gap) => gap.to === undefined);
  const stoppedAt = open ? moment(open.from, labels) : undefined;
  let line: ReactNode = null;
  if (status === "collecting")
    line = (
      <p role="status" className="mobile-settings__meta" data-state={status}>
        {labels.collecting(
          since === undefined ? undefined : day(since, now, labels),
          since === undefined || now - since < WEEK_MS,
        )}
      </p>
    );
  else if (status === "connecting")
    // Counts that cannot be read look the same to the phone, and turning the access off and on does not help then.
    line = unread(overview) ? null : (
      <Connecting labels={labels} reload={reload}>
        <Button
          variant="secondary"
          onClick={() => run(() => attention.openAccessSettings())}
        >
          {labels.openAccess}
        </Button>
      </Connecting>
    );
  else if (status === "paused")
    line = (
      <Notice
        action={
          <Button
            variant="primary"
            onClick={() => run(() => attention.start().then(settle))}
          >
            {labels.startAgain}
          </Button>
        }
      >
        {labels.paused(stoppedAt)}
      </Notice>
    );
  else
    line = (
      <Notice
        tone="warning"
        action={
          <Button
            variant="primary"
            onClick={() => run(() => attention.openAccessSettings())}
          >
            {labels.giveAccessAgain}
          </Button>
        }
      >
        {labels.revoked(stoppedAt)}
      </Notice>
    );
  return (
    <>
      {line}
      {failure ? (
        <ErrorNotice
          locale={locale}
          message={labels[failure]}
          placement="row"
        />
      ) : null}
      <StoreNotice
        overview={overview}
        labels={labels}
        locale={locale}
        reload={reload}
      />
      {overview.full ? <Notice tone="warning">{labels.full}</Notice> : null}
    </>
  );
}

/** The phone could not open its counts at all: then it does not know when they began either. */
function unread({ storeProblem, since }: AttentionOverview): boolean {
  return storeProblem && since === undefined;
}

function StoreNotice({
  overview,
  labels,
  locale,
  reload,
}: Pick<ContentProps, "overview" | "labels" | "locale" | "reload">) {
  if (!overview.storeProblem) return null;
  return (
    <Notice
      tone="warning"
      action={
        <Button variant="secondary" onClick={() => void reload()}>
          {errorLabelsFor(locale).retry}
        </Button>
      }
    >
      {unread(overview) ? labels.storeUnread : labels.storeUnsaved}
    </Notice>
  );
}

/** Android binds the listener a moment after access is given: reads again a few times, then says what to try. */
function Connecting({
  labels,
  reload,
  children,
}: {
  labels: AttentionLabels;
  reload: () => Promise<unknown>;
  children: ReactNode;
}) {
  const [reads, setReads] = useState(0);
  const slow = reads >= CONNECT_REREADS;
  useEffect(() => {
    if (slow) return undefined;
    const timer = setTimeout(() => {
      setReads((count) => count + 1);
      void reload();
    }, CONNECT_REREAD_MS);
    return () => clearTimeout(timer);
  }, [reads, slow, reload]);
  return (
    <Notice action={slow ? children : undefined}>
      {slow ? labels.connectingSlow : labels.connecting}
    </Notice>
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
                ? labels.gapOngoing(moment(gap.from, labels))
                : `${moment(gap.from, labels)} – ${gapEnd(gap.from, gap.to, labels)}`}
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

/** "4 januari", with the year when it is another than this one. */
function day(millis: number, now: number, labels: AttentionLabels): string {
  const sameYear =
    new Date(millis).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(labels.dateLocale, {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(millis);
}

/** "sön 10 jan. 13:00": the date too, since an ongoing stop may be older than a week. */
function moment(millis: number, labels: AttentionLabels): string {
  return new Intl.DateTimeFormat(labels.dateLocale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(millis);
}

/** The end of a gap: the time alone on the day it began. */
function gapEnd(from: number, to: number, labels: AttentionLabels): string {
  return new Date(from).toDateString() === new Date(to).toDateString()
    ? new Intl.DateTimeFormat(labels.dateLocale, {
        hour: "2-digit",
        minute: "2-digit",
      }).format(to)
    : moment(to, labels);
}
