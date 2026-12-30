/**
 * The top of the interruptions screen: what was just done, whether the phone counts, and when it does not, why, since
 * when and the one button that helps.
 */
import { useEffect, useState, type ReactNode } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { Notice } from "@/features/mcp-apps/ui/notice";
import { ErrorNotice, errorLabelsFor } from "@/features/mcp-apps/ui/states";
import type { AttentionLabels } from "./attention-labels";
import { dayOf, momentOf } from "./attention-names";
import type {
  AttentionOverview,
  SidekickAttentionPlugin,
} from "./attention-native";
import { WEEK_MS } from "./attention-ranking";
import { useAttentionAction } from "./use-attention-action";

const CONNECT_REREAD_MS = 2_000;
/** Android usually binds the listener within a second or two; after this many reads the screen says what to try. */
const CONNECT_REREADS = 4;

/** `undo`: it was a change of a rule, which can be taken back. */
export type Said = { text: string; undo?: boolean };

type StateProps = {
  attention: SidekickAttentionPlugin;
  overview: AttentionOverview;
  labels: AttentionLabels;
  locale: AppLocale;
  reload: () => Promise<unknown>;
};

/** What was just done, with "Ångra" when it was a rule. */
export function SaidNotice({
  attention,
  said,
  labels,
  locale,
  onSaid,
}: Pick<StateProps, "attention" | "labels" | "locale"> & {
  said: Said;
  onSaid: (said: Said) => void;
}) {
  const [failure, run] = useAttentionAction();
  const { guide } = labels;
  return (
    <>
      <Notice
        tone="success"
        action={
          said.undo ? (
            <Button
              variant="secondary"
              onClick={() =>
                run(() =>
                  attention.undoRule().then(({ done }) => {
                    if (!done) throw new Error("refused");
                    onSaid({ text: guide.ruleUndone });
                  }),
                )
              }
            >
              {guide.undo}
            </Button>
          ) : undefined
        }
      >
        {said.text}
      </Notice>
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

/** The rules are gone and what they protected with them: said until the owner has read it. */
export function RulesLostNotice({
  attention,
  labels,
  locale,
  settle,
}: Pick<StateProps, "attention" | "labels" | "locale"> & {
  settle: () => Promise<unknown>;
}) {
  const [failure, run] = useAttentionAction();
  const { guide } = labels;
  return (
    <>
      <Notice
        tone="warning"
        className="mobile-attention__lost"
        action={
          <Button
            variant="secondary"
            onClick={() =>
              run(() =>
                attention.rulesLostSeen().then(({ done }) => {
                  if (!done) throw new Error("refused");
                  return settle();
                }),
              )
            }
          >
            {guide.rulesLostSeen}
          </Button>
        }
      >
        {guide.rulesLost}
      </Notice>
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

/** Whether the phone counts, in one line; when it does not, why, since when, and the one button that helps. */
export function AttentionState({
  attention,
  overview,
  labels,
  locale,
  now,
  settle,
  reload,
}: StateProps & {
  now: number;
  settle: () => Promise<unknown>;
}) {
  const [failure, run] = useAttentionAction();
  const { status, since } = overview;
  const open = overview.gaps.find((gap) => gap.to === undefined);
  const stoppedAt = open ? momentOf(open.from, labels) : undefined;
  let line: ReactNode = null;
  if (status === "collecting")
    line = (
      <p role="status" className="mobile-settings__meta" data-state={status}>
        {labels.collecting(
          since === undefined ? undefined : dayOf(since, now, labels),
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

export function StoreNotice({
  overview,
  labels,
  locale,
  reload,
}: Pick<StateProps, "overview" | "labels" | "locale" | "reload">) {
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
