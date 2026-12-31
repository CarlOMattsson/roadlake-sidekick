import { MessageBox } from "../mcp-apps/ui/message-box";
import { useAskClaude } from "../mcp-apps/use-ask-claude";
import { useArrival } from "../mcp-apps/ui/use-arrival";
import { breakable } from "./breakable";
import { decisionOf } from "./card-meta";
import { changeFacts, noticeBody } from "./change-notice";
import { draftNotice } from "./draft-state";
import {
  draftForm,
  isHandedOver,
  modeOf,
  type ServerDraft,
} from "./server-draft";
import { hiddenIn } from "./hidden-text";
import { momentText } from "./sources";
import type { CommunicationsLabels } from "./labels";
import type { Draft, ItemDetail } from "./transport";
import type { DraftEditorApi } from "./use-draft-editor";
import type { News } from "./use-open-item";
import { useSettled } from "../mcp-apps/ui/use-settled";

/** What the draft needs of the view around it. */
export type DraftSurroundings = {
  item?: ItemDetail;
  /** The last try to read the matter again failed: nothing is approved on a copy that may be old. */
  behind?: boolean;
  /** The owner came back and what happened meanwhile is being read, or could not be (use-open-item.ts). */
  news?: News;
  onReload?: () => void;
  onOpenLink?: (url: string) => Promise<boolean>;
  sendMessage?: (text: string) => Promise<boolean>;
};

/**
 * The answer to a decision was lost: until a check or a read tells, the way on is to look again, never to decide again.
 * Surely not recorded, the same decision can be sent again. Shown over the reply, and in the matter it belongs to.
 */
export function LostDecision({
  labels,
  draft,
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
}) {
  const t = labels.approval;
  const { uncertain } = draft;
  if (!uncertain) return null;
  const action = decisionOf(uncertain.action);
  if (uncertain.state === "not_done")
    return (
      <MessageBox
        severity="info"
        title={t.notDone}
        action={{ label: labels.retry, onClick: draft.retryDecision }}
      >
        {t.notRecorded}
      </MessageBox>
    );
  return (
    <MessageBox
      severity="warning"
      title={t.unchecked[action]}
      action={{
        label: t.checkStatus,
        onClick: draft.checkDecision,
        busy: uncertain.checking,
        busyLabel: t.checkingStatus,
      }}
    >
      {uncertain.checkFailed
        ? t.checkFailed
        : uncertain.state === "in_progress"
          ? t.stillSaving
          : t.uncheckedBody[action]}
    </MessageBox>
  );
}

/**
 * What the owner must know before the text is read: that the copy may be old, that it is not the one they were about to
 * approve or had approved, or that an earlier attempt stands in the way.
 */
export function DraftNotices({
  labels,
  draft,
  server,
  behind = false,
  news,
  onReload,
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  server: ServerDraft;
} & DraftSurroundings) {
  const t = labels.approval;
  const { uncertain } = draft;
  const { unseen } = draft.editor;
  const notice =
    draftNotice(draft.editor, server) ?? (unseen ? "changed" : null);
  // Nothing was approved, or another text stands where the owner was about to approve: they are brought to the notice,
  // again for each new one. Behind another message it waits until that one has gone.
  const arrival = useArrival<HTMLDivElement>(
    !behind &&
      !uncertain &&
      (unseen
        ? `${server.id}/${server.digest}`
        : notice === "interrupted" && "interrupted"),
  );
  const form = draftForm(server.state);
  const decidable = ["draft", "ready", "approved"].includes(form);
  const settled = useSettled(`${server.id}/${server.digest}`);
  if (uncertain) return <LostDecision labels={labels} draft={draft} />;
  if (behind) {
    // What the owner approved may have been done meanwhile: the way on is to look, not to ask Claude for it again.
    const away = news !== undefined && isHandedOver(server.state);
    return (
      <MessageBox
        severity="warning"
        title={t.behind}
        action={
          onReload && {
            label: away ? t.checkStatus : labels.retry,
            onClick: onReload,
            busy: news === "fetching",
            busyLabel: t.checkingStatus,
          }
        }
      >
        {away ? t.behindAway : t.behindBody}
      </MessageBox>
    );
  }
  if (notice)
    return (
      <div ref={arrival} tabIndex={-1} className="comm-arrival">
        {decidable ? (
          <MessageBox
            severity="warning"
            title={t[notice]}
            action={
              unseen
                ? {
                    label: t.seenChange,
                    onClick: () => {
                      if (!settled()) return;
                      // The button goes: the focus stays with what it was about.
                      arrival.current?.focus({ preventScroll: true });
                      draft.seen(server);
                    },
                  }
                : undefined
            }
          >
            {notice === "lapsed"
              ? t.lapsedBody(
                  momentText(server.lapsedAt ?? "", labels.dateLocale),
                )
              : breakable(
                  noticeBody(labels, notice, changeFacts(draft.editor, server)),
                )}
          </MessageBox>
        ) : (
          // It has left, or is leaving: nothing to approve, only to read.
          <MessageBox severity="warning" title={t.leftOther}>
            {t.leftOtherBody}
          </MessageBox>
        )}
      </div>
    );
  if (!decidable) return null;
  const outcomes = server.deliveries.map((one) => one.outcome);
  if (outcomes.includes("sent"))
    return (
      <MessageBox severity="warning" title={t.earlierSentTitle}>
        {t.earlierSentBody}
      </MessageBox>
    );
  if (outcomes.includes("drafted"))
    return (
      <MessageBox
        severity="warning"
        title={t.earlierDraftedTitle(t.services[server.provider ?? "other"])}
      >
        {t.earlierDraftedBody}
      </MessageBox>
    );
  if (outcomes.includes("unknown") || outcomes.includes("pending"))
    return (
      <MessageBox severity="warning" title={t.earlierTitle}>
        {t.earlierBody(t.services[server.provider ?? "other"])}
      </MessageBox>
    );
  const hidden = form === "ready" ? hiddenIn(server.body) : [];
  if (hidden.length > 0)
    return (
      <MessageBox severity="warning" title={t.hidden}>
        {t.hiddenReview(hidden.join(", "))}
      </MessageBox>
    );
  return null;
}

/** A reply that goes anywhere but to the matter's own thread, said over the letter until it is on its way. */
export function ThreadWarning({
  labels,
  server,
  item,
}: {
  labels: CommunicationsLabels;
  server: ServerDraft;
  item?: ItemDetail;
}) {
  const t = labels.approval;
  if (!server.replyTarget || server.replyTarget.is_matter_thread) return null;
  if (!["ready", "approved"].includes(draftForm(server.state))) return null;
  return (
    <MessageBox
      severity="warning"
      title={item?.source_reference ? t.otherThreadTitle : t.noThreadTitle}
    >
      {t.otherThreadBody}
    </MessageBox>
  );
}

/** A reply the owner discarded while nobody knew whether it went: discarding says nothing about that. */
export function DiscardedUnknown({
  labels,
  item,
  drafts,
  sendMessage,
}: {
  labels: CommunicationsLabels;
  item: ItemDetail;
  drafts: readonly Draft[];
  sendMessage?: (text: string) => Promise<boolean>;
}) {
  const t = labels.approval;
  const { ask, state } = useAskClaude(sendMessage);
  const draft = drafts.find(
    (one) =>
      one.state === "cancelled" &&
      one.deliveries.some((attempt) => attempt.outcome === "unknown"),
  );
  if (!draft) return null;
  const words = labels.mode[modeOf(draft) ?? "send"];
  return (
    <MessageBox
      severity="warning"
      title={words.uncertainTitle}
      action={
        ask && state !== "asked"
          ? {
              label: t.askCheck,
              busy: state === "asking",
              busyLabel: t.checkingStatus,
              onClick: () =>
                ask(`${words.askCheckText} ${t.matterCode(item.id)}`),
            }
          : undefined
      }
    >
      {t.discardedUnknownBody(
        t.services[draft.destination.provider ?? "other"],
      )}
      {state === "asked" ? ` ${t.asked}` : null}
    </MessageBox>
  );
}

/** What became of an attempt, where the state alone does not say what the owner must know. */
export function Outcome({
  labels,
  server,
}: {
  labels: CommunicationsLabels;
  server: ServerDraft;
}) {
  const t = labels.approval;
  const words = labels.mode[server.mode];
  const service = t.services[server.provider ?? "other"];
  const [attempt] = server.deliveries;
  switch (draftForm(server.state)) {
    case "uncertain":
      return (
        <MessageBox severity="warning" title={words.uncertainTitle}>
          {words.uncertainBody(service)}
        </MessageBox>
      );
    case "drafted":
      return (
        <MessageBox severity="info" title={t.draftedTitle(service)}>
          {server.mode === "send" ? `${t.draftedInstead} ` : null}
          {t.draftedBody}
          {server.files.length > 0
            ? ` ${t.draftedFiles(server.files.length)}`
            : null}
        </MessageBox>
      );
    case "sent":
      if (attempt?.drafted_at)
        return <p className="comm-hint">{t.sentFromDraft(service)}</p>;
      return server.mode === "provider_draft" ? (
        <MessageBox severity="warning" title={t.beyondTitle}>
          {t.beyondBody}
        </MessageBox>
      ) : null;
    case "failed": {
      const why = attempt?.error_code ?? "other";
      const discarded = why === "draft_discarded";
      return (
        // The owner's own no, or a draft they threw away, is no error.
        <MessageBox
          severity={discarded || why === "declined_by_user" ? "info" : "error"}
          title={discarded ? t.discardedTitle(service) : words.failedTitle}
        >
          {words.failedWhy[why](service)}
        </MessageBox>
      );
    }
    default:
      return null;
  }
}
