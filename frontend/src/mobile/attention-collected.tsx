/**
 * What was collected for the digest, one step in from the interruptions screen; the digest's notification leads here.
 * First what keeps it from working, when something does, then the notifications by app with the way to that app, then
 * the two times and deleting. The text comes from the phone's own store, is drawn here and is sent nowhere from here;
 * "Skapa uppgift" reads the entry again and hands it to the task form, where the owner decides what is saved. While
 * collecting is off the owner's yes is all there is.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { BackHeader } from "@/features/mcp-apps/ui/back-header";
import { Button } from "@/features/mcp-apps/ui/button";
import { LeaveIcon } from "@/features/mcp-apps/ui/icons";
import { Notice } from "@/features/mcp-apps/ui/notice";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import { useMounted } from "@/features/mcp-apps/ui/use-mounted";
import { useRead } from "@/features/mcp-apps/ui/use-read";
import { AttentionConsent } from "./attention-consent";
import { ConfirmDelete } from "./attention-delete";
import type { AttentionLabels } from "./attention-labels";
import { momentOf, nextDigest } from "./attention-names";
import type {
  AttentionCollected as Collected,
  AttentionCollectedGroup,
  AttentionOverview,
  SidekickAttentionPlugin,
} from "./attention-native";
import { AttentionTimes } from "./attention-times";
import { useHiddenFromRecents } from "./hidden-from-recents";
import { noticeTask, type NoticeTask } from "./notice-task";
import { useAttentionAction } from "./use-attention-action";

/** A group shows this many before "Visa alla". */
const SHOWN = 3;

type Shared = {
  attention: SidekickAttentionPlugin;
  overview: AttentionOverview;
  labels: AttentionLabels;
  locale: AppLocale;
  reload: () => Promise<unknown>;
  onNotificationSettings?: () => void;
  /** Opens the task form with one collected notification. Absent: nothing offers it. */
  onCreateTask?: (task: NoticeTask) => void;
};

export function AttentionCollected({
  onBack,
  onTurnedOff,
  ...shared
}: Shared & { onBack: () => void; onTurnedOff: (said: string) => void }) {
  const { attention, overview, labels, locale, reload } = shared;
  const { collect } = labels;
  const root = useRef<HTMLDivElement>(null);
  const off = overview.digest.state === "off";
  useEffect(() => {
    root.current?.focus();
    root.current?.scrollIntoView?.({ block: "start" });
  }, [off]);
  const title = off ? collect.offer : collect.title;
  return (
    <div
      ref={root}
      className="mobile-attention__choices"
      role="group"
      aria-label={title}
      tabIndex={-1}
    >
      <BackHeader label={labels.title} onBack={onBack} title={title} />
      {off ? (
        <>
          {overview.digest.rulesLost ? (
            <Notice tone="warning">{labels.guide.rulesLost}</Notice>
          ) : null}
          <AttentionConsent
            attention={attention}
            labels={labels}
            locale={locale}
            onTurnedOn={reload}
          />
        </>
      ) : (
        <Review {...shared} onTurnedOff={onTurnedOff} />
      )}
    </div>
  );
}

function Review({
  onTurnedOff,
  ...shared
}: Shared & { onTurnedOff: (said: string) => void }) {
  const { attention, overview, labels, locale, reload } = shared;
  const { collect } = labels;
  const collects = overview.rules.items.some(
    (rule) => rule.outcome === "digest",
  );
  // The overview is read again when the app comes back, and the list with it.
  const read = useCallback(() => {
    void overview;
    return attention.digest();
  }, [attention, overview]);
  // Before the text is asked for, so that no picture of it is taken.
  useHiddenFromRecents(attention);
  const [collected, retry] = useRead<Collected>(read);
  const { onCreateTask } = shared;
  const mounted = useMounted();
  // The one a task was wanted from was no longer there.
  const [gone, setGone] = useState(false);
  const goneNotice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!gone) return;
    goneNotice.current?.focus();
    goneNotice.current?.scrollIntoView?.({ block: "nearest" });
  }, [gone]);
  // Read again at the press: the list on screen may be older than what the phone still keeps.
  async function readForTask(id: string) {
    setGone(false);
    const now = await attention.collectedEntry({ id }).catch(() => undefined);
    if (!mounted.current) return;
    const group = now?.readable ? now.groups[0] : undefined;
    if (group?.items[0]) {
      onCreateTask?.(noticeTask(group.app, group.items[0]));
    } else {
      setGone(true);
      void reload();
    }
  }
  const createTask = onCreateTask && ((id: string) => void readForTask(id));
  const [deleted, setDeleted] = useState(false);
  return (
    <>
      <Standing {...shared} />
      {gone ? (
        <div ref={goneNotice} tabIndex={-1}>
          <ErrorNotice
            locale={locale}
            message={collect.taskGone}
            placement="row"
          />
        </div>
      ) : null}
      {deleted ? (
        <Notice tone="success">{collect.collectedDeleted}</Notice>
      ) : null}
      {collected.phase === "reading" ? (
        <p role="status" className="mobile-settings__meta">
          {labels.loading}
        </p>
      ) : collected.phase === "failed" || !collected.value.readable ? (
        <ErrorNotice
          locale={locale}
          message={collect.unreadable}
          placement="row"
          onRetry={retry}
        />
      ) : collected.value.groups.length === 0 ? (
        overview.rules.paused ? null : (
          <p className="mobile-settings__text">
            {collects ? collect.empty : collect.noRules}
          </p>
        )
      ) : (
        <>
          <ul className="mobile-attention__apps">
            {collected.value.groups.map((group) => (
              <Group
                key={group.items[0]?.id}
                attention={attention}
                group={group}
                labels={labels}
                locale={locale}
                onCreateTask={createTask}
              />
            ))}
          </ul>
          <p className="mobile-settings__meta">{collect.originals}</p>
        </>
      )}
      <AttentionTimes
        attention={attention}
        digest={overview.digest}
        labels={labels}
        locale={locale}
        reload={reload}
      />
      <h3 className="mobile-settings__section">{labels.deleteHeading}</h3>
      <ConfirmDelete
        label={collect.deleteCollected}
        question={[collect.deleteCollectedQuestion, collect.staysOn]}
        labels={labels}
        locale={locale}
        onDelete={() => attention.deleteHistory().then((it) => it.done)}
        onDeleted={() => {
          setDeleted(true);
          void reload();
        }}
      />
      <ConfirmDelete
        label={collect.turnOff}
        question={[
          collect.turnOffQuestion,
          collects ? collect.rulesStayIdle : undefined,
        ]}
        labels={labels}
        locale={locale}
        onDelete={() =>
          attention.setHistory({ on: false }).then((it) => it.done)
        }
        onDeleted={() => onTurnedOff(collect.turnedOff)}
      />
    </>
  );
}

/** When the next digest comes, or what keeps new ones from being collected or shown, each with what helps. */
function Standing({
  attention,
  overview,
  labels,
  locale,
  onNotificationSettings,
}: Shared) {
  const [failure, run] = useAttentionAction();
  const { collect } = labels;
  const { digest, status, rules } = overview;
  const accessOff = status === "access_missing" || status === "access_revoked";
  const stopped = accessOff || status === "paused" || rules.paused;
  return (
    <>
      {stopped ? null : (
        <p role="status" className="mobile-settings__meta">
          {collect.row(digest.waiting, nextDigest(digest, labels))}
        </p>
      )}
      {accessOff ? (
        <Notice
          tone="warning"
          action={
            <Button
              variant="secondary"
              onClick={() => run(() => attention.openAccessSettings())}
            >
              {labels.giveAccessAgain}
            </Button>
          }
        >
          {collect.accessOff}
        </Notice>
      ) : status === "paused" ? (
        <Notice>{collect.countingStopped}</Notice>
      ) : null}
      {rules.paused ? <Notice>{collect.rulesPaused}</Notice> : null}
      {digest.allowed ? null : (
        <Notice
          action={
            onNotificationSettings ? (
              <Button variant="secondary" onClick={onNotificationSettings}>
                {labels.openNotificationSettings}
              </Button>
            ) : undefined
          }
        >
          {collect.notAllowed}
        </Notice>
      )}
      {digest.full ? <Notice tone="warning">{collect.full}</Notice> : null}
      {digest.storeProblem ? (
        <Notice tone="warning">{collect.storeProblem}</Notice>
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

/** One app and channel: its latest notifications, and the way to the app. */
function Group({
  attention,
  group,
  labels,
  locale,
  onCreateTask,
}: Pick<Shared, "attention" | "labels" | "locale"> & {
  group: AttentionCollectedGroup;
  onCreateTask?: (id: string) => void;
}) {
  const said = useId();
  const [all, setAll] = useState(false);
  const [failure, run] = useAttentionAction({ unopened: "appFailed" });
  const { collect } = labels;
  const { app, channel, items } = group;
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <li className="mobile-attention__app mobile-attention__group">
      <div className="mobile-attention__switch">
        <div className="mobile-attention__words">
          <h3 className="mobile-attention__label">{app}</h3>
          <span className="mobile-settings__meta">
            {channel ? `${channel} · ` : ""}
            {collect.collectedCount(items.length)}
          </span>
        </div>
        <Button
          variant="quiet"
          className="mobile-attention__out mobile-attention__end"
          aria-label={collect.openFor(app)}
          onClick={() =>
            run(() => attention.openCollected({ id: items[0]!.id }))
          }
        >
          {collect.open}
          <LeaveIcon />
        </Button>
      </div>
      {failure ? (
        <ErrorNotice
          locale={locale}
          message={labels[failure]}
          placement="row"
        />
      ) : null}
      <ul className="mobile-attention__items">
        {shown.map((item) => (
          <li key={item.id}>
            <div id={`${said}-${item.id}`} className="mobile-attention__said">
              <span className="mobile-attention__item-title">
                {item.title ?? (item.lines.length === 0 ? collect.noText : "")}
              </span>
              {item.lines.map((line, index) => (
                <p key={index}>{line}</p>
              ))}
            </div>
            <span className="mobile-settings__meta">
              {momentOf(item.at, labels)}
              {item.taskMade ? ` · ${collect.taskMade}` : ""}
            </span>
            {onCreateTask ? (
              <Button
                variant="quiet"
                className="mobile-attention__link"
                aria-describedby={`${said}-${item.id}`}
                onClick={() => onCreateTask(item.id)}
              >
                {collect.createTask}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {all || items.length <= SHOWN ? null : (
        <Button
          variant="quiet"
          className="mobile-attention__link"
          aria-label={collect.showAllFor(
            items.length,
            channel ? `${app}, ${channel}` : app,
          )}
          onClick={() => setAll(true)}
        >
          {collect.showAll(items.length)}
        </Button>
      )}
    </li>
  );
}
