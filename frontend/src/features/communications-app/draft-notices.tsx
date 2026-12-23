import { MessageBox } from "../mcp-apps/ui/message-box";
import { useArrival } from "../mcp-apps/ui/use-arrival";
import { decisionOf } from "./card-meta";
import { changeFacts, noticeBody } from "./change-notice";
import { draftNotice } from "./draft-state";
import { draftForm, type ServerDraft } from "./server-draft";
import { hiddenIn } from "./hidden-text";
import type { CommunicationsLabels } from "./labels";
import type { ItemDetail } from "./transport";
import type { DraftEditorApi } from "./use-draft-editor";

/** What the draft needs of the view around it. */
export type DraftSurroundings = {
  item?: ItemDetail;
  /** The last try to read the matter again failed: nothing is approved on a copy that may be old. */
  behind?: boolean;
  onReload?: () => void;
  onOpenLink?: (url: string) => Promise<boolean>;
  sendMessage?: (text: string) => Promise<boolean>;
};

/**
 * What the owner must know before the text is read: that the copy may be old, that it is not the one they were about to
 * approve or had approved, or that an earlier attempt stands in the way.
 */
export function DraftNotices({
  labels,
  draft,
  server,
  behind = false,
  onReload,
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  server: ServerDraft;
} & DraftSurroundings) {
  const t = labels.approval;
  const { uncertain } = draft;
  const notice = draftNotice(draft.editor, server);
  const arrival = useArrival<HTMLDivElement>(notice === "interrupted");
  const form = draftForm(server.state);
  // The answer to a decision was lost: until a check or a read tells, the way on is to look again, never to decide
  // again. Surely not recorded, the same decision can be sent again.
  if (uncertain) {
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
  if (behind)
    return (
      <MessageBox
        severity="warning"
        title={t.behind}
        action={
          onReload ? { label: labels.retry, onClick: onReload } : undefined
        }
      >
        {t.behindBody}
      </MessageBox>
    );
  if (notice) {
    const box = (
      <MessageBox severity="warning" title={t[notice]}>
        {noticeBody(labels, notice, changeFacts(draft.editor, server))}
      </MessageBox>
    );
    // Nothing was approved: the owner, at the buttons under the letter, is brought to what changed first.
    return notice === "interrupted" ? (
      <div ref={arrival} tabIndex={-1} className="comm-arrival">
        {box}
      </div>
    ) : (
      box
    );
  }
  if (!["draft", "ready", "approved"].includes(form)) return null;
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
