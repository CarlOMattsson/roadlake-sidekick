import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

import { buttonClass } from "../mcp-apps/ui/button";
import { ConfirmationNote } from "../mcp-apps/ui/confirmation-note";
import { CopyInstruction } from "../mcp-apps/ui/copy-instruction";
import { MessageBox } from "../mcp-apps/ui/message-box";
import { holdsWrites } from "../mcp-apps/uncertain-writes";
import { decisionOf } from "./card-meta";
import { DraftLetter, OutLink } from "./draft-letter";
import {
  draftForm,
  draftNotice,
  missingFor,
  noticeParts,
  type DraftNotice,
  type DraftPart,
  type ServerDraft,
} from "./draft-state";
import { hiddenIn } from "./hidden-text";
import type { CommunicationsLabels } from "./labels";
import {
  recipientChange,
  recipientParts,
  type RecipientChange,
} from "./recipient-change";
import type { Decision, ItemDetail } from "./transport";
import { useAskClaude } from "./use-ask-claude";
import type { DraftEditorApi } from "./use-draft-editor";

/**
 * A tap this soon after the text or the state on screen changed was aimed at what stood there before, or is the second
 * half of a double tap: it decides nothing.
 */
const SETTLE_MS = 600;

/** What the draft needs of the view around it. */
export type DraftSurroundings = {
  item?: ItemDetail;
  /** The last try to read the matter again failed: nothing is approved on a copy that may be old. */
  behind?: boolean;
  onReload?: () => void;
  onOpenLink?: (url: string) => Promise<boolean>;
  sendMessage?: (text: string) => Promise<boolean>;
};

/** Whether `what` has stood unchanged long enough for a tap to be about it. */
function useSettled(what: string): () => boolean {
  const since = useRef(0);
  useLayoutEffect(() => {
    since.current = performance.now();
  }, [what]);
  return () => performance.now() - since.current >= SETTLE_MS;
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
  onReload,
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  server: ServerDraft;
} & DraftSurroundings) {
  const t = labels.approval;
  const { uncertain } = draft;
  const notice = draftNotice(draft.editor, server);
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
  if (notice)
    return (
      <MessageBox severity="warning" title={t[notice]}>
        {noticeBody(
          labels,
          notice,
          noticeParts(draft.editor, server),
          recipientChange(draft.editor, server),
        )}
      </MessageBox>
    );
  if (!["draft", "ready", "approved"].includes(form)) return null;
  const outcomes = server.deliveries.map((one) => one.outcome);
  if (outcomes.includes("sent"))
    return (
      <MessageBox severity="warning" title={t.earlierSentTitle}>
        {t.earlierSentBody}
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

/** A recipient as a notice names it: the name when the address carries one. */
function recipientName(value: string): string {
  const { name, address } = recipientParts(value);
  return name ?? address;
}

/**
 * What the notice says under its title: what changed, when the two copies tell, and what to do now. Recipients added or
 * removed since the approval are named, when this screen saw who; a fresh read only knows that they changed.
 */
function noticeBody(
  labels: CommunicationsLabels,
  notice: DraftNotice,
  changes: readonly DraftPart[],
  recipients: RecipientChange | null,
): string {
  const t = labels.approval;
  if (notice === "lapsed" || changes.length === 0) return t[`${notice}Body`];
  const list = (words: readonly string[]) =>
    new Intl.ListFormat(labels.dateLocale).format(words);
  const parts = (of: readonly DraftPart[]) =>
    list(of.map((part) => t.partNames[part]));
  if (notice === "changed")
    return `${t.changedWhat(parts(changes))} ${t.changedBody}`;
  if (recipients === null)
    return `${t.changedSince(parts(changes))} ${t.approveAgain}`;
  const rest = changes.filter((part) => part !== "recipients");
  return [
    recipients.added.length > 0
      ? t.recipientsAdded(list(recipients.added.map(recipientName)))
      : null,
    recipients.removed.length > 0
      ? t.recipientsRemoved(list(recipients.removed.map(recipientName)))
      : null,
    rest.length > 0 ? t.changedAlso(parts(rest)) : null,
    t.approveAgain,
  ]
    .filter(Boolean)
    .join(" ");
}

/** A reply that goes anywhere but to the matter's own thread, said over the letter until it is on its way. */
function ThreadWarning({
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

/** What became of an attempt that did not end in a sent reply. */
function Outcome({
  labels,
  server,
}: {
  labels: CommunicationsLabels;
  server: ServerDraft;
}) {
  const t = labels.approval;
  const service = t.services[server.provider ?? "other"];
  const form = draftForm(server.state);
  if (form === "uncertain")
    return (
      <MessageBox severity="warning" title={t.uncertainTitle}>
        {t.uncertainBody(service)}
      </MessageBox>
    );
  if (form !== "failed") return null;
  const why = server.deliveries[0]?.error_code ?? "other";
  return (
    // The owner's own no is no error.
    <MessageBox
      severity={why === "declined_by_user" ? "info" : "error"}
      title={t.failedTitle}
    >
      {t.failedWhy[why](service)}
    </MessageBox>
  );
}

/** A button that decides: held with aria-disabled while it cannot, so the focus stays on it. */
function DecideButton({
  variant,
  held,
  busy,
  onPress,
  children,
}: {
  variant: "primary" | "secondary" | "quiet";
  held: boolean;
  busy: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={buttonClass(variant, "sk-btn--compact")}
      aria-disabled={held || undefined}
      aria-busy={busy || undefined}
      onClick={() => {
        if (!held) onPress();
      }}
    >
      {children}
    </button>
  );
}

/** The sentence under the text and the owner's choices, for the state the draft is in. */
function ReviewFoot({
  labels,
  draft,
  server,
  item,
  behind = false,
  onOpenLink,
  sendMessage,
  onWrite,
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  server: ServerDraft;
  /** Back to writing: this draft, or a new one after the one that was sent. */
  onWrite: () => void;
} & DraftSurroundings) {
  const t = labels.approval;
  const { saving, failed, deciding, stale, refused, confirmation } =
    draft.editor;
  const form = draftForm(server.state);
  const connection = t.connections[server.provider ?? "other"];
  // A change took an earlier approval: approving now is a new decision, and the words say so.
  const again = draftNotice(draft.editor, server) === "withdrawn";
  const settled = useSettled(`${server.digest}/${server.state}`);
  const question = useAskClaude(sendMessage);
  const asked = question.state === "asked";
  // A decision whose answer was lost holds every choice that writes, until a check tells.
  const open = holdsWrites(draft.uncertain);
  const held = saving || deciding !== null || stale || behind || open;
  // A line that appears over the buttons pushes them down: after the phone's own dialog they are brought back into
  // view with the line, moving the page as little as it must.
  const actionsRef = useRef<HTMLDivElement>(null);
  const shown = Boolean((confirmation || refused || failed) && !held);
  useEffect(() => {
    if (shown) actionsRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [shown]);
  // Until the read of this copy has come, it is not known what can be decided: the button waits instead of vanishing.
  const can = (decision: Decision) =>
    server.decisions?.includes(decision) ?? true;

  const decide = (
    decision: Decision,
    variant: "primary" | "secondary",
    word: string,
    doing: string,
  ) => (
    <DecideButton
      key={decision}
      variant={variant}
      held={held}
      busy={deciding === decision}
      onPress={() => {
        if (settled()) draft.decide(decision);
      }}
    >
      {deciding === decision ? doing : word}
    </DecideButton>
  );
  const ask = (
    variant: "primary" | "secondary",
    word: string,
    text: string,
  ) => {
    const { ask: put } = question;
    return put && !asked ? (
      <DecideButton
        key="ask"
        variant={variant}
        held={question.state === "asking"}
        busy={question.state === "asking"}
        onPress={() => {
          if (settled()) put(text);
        }}
      >
        {word}
      </DecideButton>
    ) : null;
  };
  const write = (
    <DecideButton
      key="write"
      variant="quiet"
      held={saving || deciding !== null || open}
      busy={saving}
      onPress={() => {
        if (settled()) onWrite();
      }}
    >
      {labels.backToEditing}
    </DecideButton>
  );

  let hint: string | null = null;
  /** The one sentence over the hint the owner must not miss: what the button does and does not do. */
  let lead: string | null = null;
  let actions: ReactNode[] = [];
  /** The instruction to copy where the next step is Claude's and this view cannot ask it. */
  let instruction: string | null = null;
  switch (form) {
    case "ready": {
      const missing = missingFor(server);
      actions = [write];
      if (item?.state === "resolved") hint = t.resolved;
      else if (missing.length > 0) {
        const names = missing.map((one) => t.missingNames[one]);
        hint = `${t.missingTitle}. ${t.missing(
          new Intl.ListFormat(labels.dateLocale).format(names),
        )}`;
        actions.push(ask("secondary", t.askFill, t.askFillText));
      } else if (hiddenIn(server.body).length > 0) {
        // Why is said over the text, where the owner would look for it.
        actions.push(ask("primary", t.askRewrite, t.askRewriteText));
      } else if (!can("approve")) hint = t.notHere;
      else {
        lead = t.approveLead;
        hint = again
          ? t.approveAgainHint(connection)
          : t.approveHint(connection);
        actions.push(
          decide(
            "approve",
            "primary",
            again ? t.approveAgainButton : t.approve,
            t.approving,
          ),
        );
      }
      break;
    }
    case "approved": {
      lead = t.approvedLead;
      // The reply is named by its subject, or its matter's title: all Claude needs to find it.
      const subject = server.subject?.trim() || item?.title?.trim();
      if (!question.ask && subject) {
        hint = t.sendHintAbout(subject, connection);
        instruction = t.sendInstruction(subject);
      } else hint = t.sendHint(connection);
      actions = [
        // Taking an approval back needs no proof of who asks: without one it goes as a plain change of the draft.
        can("revoke") ? (
          decide("revoke", "secondary", t.revoke, t.revoking)
        ) : (
          <DecideButton
            key="revoke"
            variant="secondary"
            held={held}
            busy={saving}
            onPress={() => {
              if (settled()) draft.save("ready_for_review");
            }}
          >
            {t.revoke}
          </DecideButton>
        ),
        ask("primary", t.askSend, t.askSendText),
      ];
      break;
    }
    case "sending":
      hint = t.sendingHint(t.services[server.provider ?? "other"]);
      break;
    case "uncertain":
      actions = [
        can("reopen")
          ? decide("reopen", "secondary", t.reopen, t.reopening)
          : null,
        ask("primary", t.askCheck, t.askCheckText),
      ];
      break;
    case "failed":
      hint = can("reopen") ? t.reopenHint : t.notHere;
      actions = [
        can("reopen")
          ? decide("reopen", "primary", t.reopen, t.reopening)
          : null,
      ];
      break;
    case "sent": {
      const url = server.deliveries[0]?.message?.url;
      actions = [
        url ? (
          <OutLink key="open" url={url} labels={labels} onOpenLink={onOpenLink}>
            {t.openSent}
          </OutLink>
        ) : null,
        <button
          key="new"
          type="button"
          className="sk-btn sk-btn--quiet sk-btn--compact"
          onClick={onWrite}
        >
          {labels.writeDraft}
        </button>,
      ];
      break;
    }
    case "draft":
      break;
  }
  if (asked) {
    lead = null;
    hint = t.asked;
  }
  return (
    <>
      {hint ? (
        <p
          className="comm-hint"
          data-lead={lead ? "" : undefined}
          role={asked ? "status" : undefined}
        >
          {lead ? <strong className="comm-hint__lead">{lead}</strong> : null}
          {lead ? " " : null}
          {hint}
        </p>
      ) : null}
      {instruction && !asked ? (
        <CopyInstruction text={instruction} locale={labels.dateLocale} />
      ) : null}
      {failed && !saving ? (
        <p className="comm-row-error" role="alert">
          {labels.saveFailed}
        </p>
      ) : null}
      {confirmation && !held ? (
        <ConfirmationNote refusal={confirmation} locale={labels.dateLocale} />
      ) : null}
      {refused && !held && !draft.uncertain ? (
        <p className="comm-row-error" role="alert">
          {t[`${refused}Failed`]}
        </p>
      ) : null}
      {question.state === "failed" ? (
        <p className="comm-row-error" role="alert">
          {t.askFailed}
        </p>
      ) : null}
      <div className="comm-draft__actions" ref={actionsRef}>
        {actions}
      </div>
    </>
  );
}

/**
 * A draft that is no longer being written (ADR-015 §3, §4): the reply exactly as it would go, where it stands, and the
 * owner's decision after it. The owner approves, takes it back, or opens it again; nothing is sent from here.
 */
export function DraftReview({
  onWrite,
  ...around
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  server: ServerDraft;
  onWrite: () => void;
} & DraftSurroundings) {
  const { labels, server, item, onOpenLink } = around;
  // The decision follows the letter in natural order, never fixed to the screen: it cannot be reached (and so approved)
  // without having scrolled past the letter's end.
  return (
    <>
      <Outcome labels={labels} server={server} />
      <ThreadWarning labels={labels} server={server} item={item} />
      <DraftLetter
        draft={server}
        item={item}
        labels={labels}
        onOpenLink={onOpenLink}
        changed={noticeParts(around.draft.editor, server)}
        recipientsChanged={recipientChange(around.draft.editor, server)}
      />
      {/* A question that was asked, and the time a tap must wait, belong to one state. */}
      <ReviewFoot key={server.state} {...around} onWrite={onWrite} />
    </>
  );
}
