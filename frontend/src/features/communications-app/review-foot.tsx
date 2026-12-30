import { useState, type ReactNode, type RefObject } from "react";

import { buttonClass } from "../mcp-apps/ui/button";
import { ConfirmationNote } from "../mcp-apps/ui/confirmation-note";
import { CopyInstruction } from "../mcp-apps/ui/copy-instruction";
import { holdsWrites } from "../mcp-apps/uncertain-writes";
import { breakable } from "./breakable";
import { approvesAgain, changeFacts, changeSummary } from "./change-notice";
import {
  checkHandoverOf,
  claudeHandover,
  handoverOf,
  viaOf,
  type CopyText,
} from "./claude-handover";
import { AskRewrite } from "./ask-rewrite";
import { OutLink } from "./draft-letter";
import type { DraftSurroundings } from "./draft-notices";
import {
  draftForm,
  isHandedOver,
  missingFor,
  threadUrl,
  type ServerDraft,
} from "./server-draft";
import { hiddenIn } from "./hidden-text";
import { useSettled } from "../mcp-apps/ui/use-settled";
import type { CommunicationsLabels } from "./labels";
import type { Decision } from "./transport";
import { useAskClaude } from "../mcp-apps/use-ask-claude";
import type { DraftEditorApi } from "./use-draft-editor";

/** Where the owner can go from the review besides deciding. */
export type ReviewChoices = {
  /** Back to writing: this draft, or a new one after the one that was sent. */
  onWrite: () => void;
  /** Asks whether to discard the draft, as its ⋯ does. */
  onDiscard: () => void;
  /** Opens a reply that did not go again, straight to its review. */
  onReviewAgain: () => void;
};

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
export function ReviewFoot({
  labels,
  draft,
  server,
  item,
  behind = false,
  news,
  onOpenLink,
  sendMessage,
  onWrite,
  onDiscard,
  onReviewAgain,
  decideRef,
  read,
  onRead,
  inFlow,
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  server: ServerDraft;
  /** The decision at the foot of the screen. */
  decideRef: RefObject<HTMLDivElement | null>;
  /** All of the letter has been in view (use-read-through.ts): only then does the decision approve. */
  read: boolean;
  /** Brings what has not been in view yet. */
  onRead: () => void;
  /** The window is too low to keep the decision at its foot: it stands after the letter. */
  inFlow: boolean;
} & ReviewChoices &
  DraftSurroundings) {
  const t = labels.approval;
  const words = labels.mode[server.mode];
  const via = viaOf(server, labels);
  const { saving, failed, deciding, stale, refused, confirmation } =
    draft.editor;
  const form = draftForm(server.state);
  const handover = handoverOf(server);
  const checkHandover = checkHandoverOf(server);
  // A change took an earlier approval: approving now is a new decision, and the words say so.
  const again = approvesAgain(draft.editor, server);
  // Something in the reply is not shown here (the server's word, or its refusal): it is not approved from this app.
  const outdated = server.needsUpdate || draft.editor.outdated;
  const settled = useSettled(`${server.digest}/${server.state}/${read}`);
  const question = useAskClaude(sendMessage);
  const [reopening, setReopening] = useState(false);
  const asked = question.state === "asked";
  // A decision whose answer was lost holds every choice that writes, until a check tells.
  const open = holdsWrites(draft.uncertain);
  // One on its way holds what is asked of Claude too: an approval being taken back is not one to send on.
  const writing = saving || deciding !== null || open;
  const held = writing || stale || behind;
  // Until the read of this copy has come, it is not known what can be decided: the button waits instead of vanishing.
  const can = (decision: Decision) =>
    server.decisions?.includes(decision) ?? true;

  // Nothing is approved while the return is being read, nor before the owner has said they saw what changed.
  const unapprovable = news === "fetching" || draft.editor.unseen;
  const decide = (
    decision: Decision,
    variant: "primary" | "secondary" | "quiet",
    word: string,
    doing: string,
  ) => (
    <DecideButton
      key={decision}
      variant={variant}
      held={held || (decision === "approve" && unapprovable)}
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
        held={question.state === "asking" || news !== undefined || writing}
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
      held={writing}
      busy={saving}
      onPress={() => {
        if (settled()) onWrite();
      }}
    >
      {labels.backToEditing}
    </DecideButton>
  );

  /** The decision itself, at the foot of the screen while the letter is read. */
  let decision: ReactNode = null;
  let hint: string | null = null;
  /** What approving again covers, over the hint, when a change took the earlier approval. */
  let summary: string | null = null;
  /** The one sentence over the hint the owner must not miss: what the button does and does not do. */
  let lead: string | null = null;
  let actions: ReactNode[] = [];
  /** The step to hand to Claude where this view cannot ask it, and its name. */
  let instruction: (CopyText & { action: string }) | null = null;
  /** The next step itself, before every word about it. */
  let first: ReactNode = null;
  /** The way that is there and not the one to take first. */
  let last: ReactNode = null;
  const told = claudeHandover(server, item, labels);
  // The reply is named by its subject, or its matter's title: all Claude needs to find it.
  const subject = server.subject?.trim() || item?.title?.trim();
  switch (form) {
    case "ready": {
      const missing = missingFor(server);
      actions = [
        write,
        server.erased ? null : (
          <AskRewrite
            key="rewrite"
            labels={labels}
            item={item}
            sendMessage={sendMessage}
          />
        ),
      ];
      if (item?.state === "resolved") hint = t.resolved;
      else if (outdated) {
        lead = t.outdatedLead;
        hint = t.outdatedHint;
      } else if (missing.length > 0) {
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
        lead = words.approveLead;
        if (again)
          summary = changeSummary(labels, changeFacts(draft.editor, server));
        hint = draft.editor.unseen
          ? t.unseenHint
          : again
            ? words.approveAgainHint(via)
            : words.approveHint(via);
        // One button, in one place: it leads on through the letter, and approves only once all of it has been in view.
        decision = (
          <DecideButton
            variant={read ? "primary" : "secondary"}
            held={read ? held || unapprovable : stale || behind}
            busy={deciding === "approve"}
            onPress={() => {
              if (!read) onRead();
              else if (settled()) draft.decide("approve");
            }}
          >
            {deciding === "approve"
              ? t.approving
              : !read
                ? t.readOn
                : again
                  ? words.approveAgain
                  : words.approve}
          </DecideButton>
        );
      }
      break;
    }
    case "approved": {
      if (!question.ask && subject)
        instruction = { ...told.copy(subject), action: words.ask };
      else hint = words.askHint(via);
      actions = [
        // Taking an approval back needs no proof of who asks: without one it goes as a plain change of the draft.
        can("revoke") ? (
          decide("revoke", "quiet", t.revoke, t.revoking)
        ) : (
          <DecideButton
            key="revoke"
            variant="quiet"
            held={held}
            busy={saving}
            onPress={() => {
              if (settled()) draft.save("ready_for_review");
            }}
          >
            {t.revoke}
          </DecideButton>
        ),
        ask("primary", words.ask, told.askApproved),
      ];
      break;
    }
    case "sending":
      hint = words.pendingHint(via.service);
      break;
    case "drafted": {
      // It waits there for the owner, for as long as they like: nothing to try again, and nothing to decide here.
      const url = server.deliveries[0]?.message?.url;
      hint = t.draftedNext;
      if (!question.ask && subject)
        instruction = { ...told.copyCheck(subject), action: t.askCheck };
      if (url)
        first = (
          <div className="comm-draft__first">
            <OutLink url={url} labels={labels} onOpenLink={onOpenLink} button>
              {t.openDrafted(via.service)}
            </OutLink>
          </div>
        );
      actions = [ask(url ? "secondary" : "primary", t.askCheck, told.askCheck)];
      break;
    }
    case "uncertain": {
      // To look comes first, by the owner's own eyes or Claude's. Opening the reply again is the last way, and asks first.
      const url = threadUrl(server);
      if (!question.ask && subject)
        instruction = { ...told.copyCheck(subject), action: t.askCheck };
      if (url)
        first = (
          <div>
            <OutLink url={url} labels={labels} onOpenLink={onOpenLink}>
              {t.openThread(via.service)}
            </OutLink>
          </div>
        );
      actions = [ask("primary", t.askCheck, told.askCheck)];
      if (can("reopen"))
        last = reopening ? (
          <div
            className="comm-ask"
            role="group"
            data-key-layer=""
            aria-label={t.reopenAnyway}
          >
            <p className="comm-hint" data-lead="">
              {t.reopenTwice}
            </p>
            <div className="comm-actions">
              {decide("reopen", "secondary", t.reopenAnyway, t.reopening)}
              <button
                type="button"
                className="sk-btn sk-btn--quiet sk-btn--compact"
                onClick={() => setReopening(false)}
              >
                {labels.cancel}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="sk-btn sk-btn--quiet sk-btn--compact comm-draft__last"
            aria-disabled={held || undefined}
            onClick={() => {
              if (!held) setReopening(true);
            }}
          >
            {t.reopenAnyway}
          </button>
        );
      break;
    }
    case "failed":
      if (server.erased) {
        hint = t.reopenErased;
        actions = [
          <DecideButton
            key="discard"
            variant="secondary"
            held={held}
            busy={saving}
            onPress={onDiscard}
          >
            {labels.discard}
          </DecideButton>,
        ];
        break;
      }
      hint = !can("reopen")
        ? t.notHere
        : server.deliveries[0]?.error_code === "attachment_too_large"
          ? t.reopenSmaller
          : t.reopenHint;
      actions = [
        can("reopen") ? (
          <DecideButton
            key="again"
            variant="primary"
            held={held}
            busy={deciding === "reopen"}
            onPress={() => {
              if (!settled()) return;
              onReviewAgain();
              draft.decide("reopen");
            }}
          >
            {deciding === "reopen" ? t.reopening : t.reviewAgain}
          </DecideButton>
        ) : null,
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
  if (news === "unknown" && isHandedOver(server.state)) {
    // Claude may have done it already: until that is known, nothing says that it is not, or asks for it again.
    lead = null;
    hint = null;
    instruction = null;
  }
  if (asked) {
    lead = null;
    summary = null;
    hint = t.asked;
  }
  // Whom the decision is about, beside the button; empty until there is anyone.
  const what = [
    server.recipients.length > 0 && t.summaryTo(server.recipients.length),
    server.files.length > 0 && labels.files.count(server.files.length),
  ]
    .filter(Boolean)
    .join(" · ");
  // What went wrong with a decision stands where the owner decides, so it is seen without looking for it.
  const wrong = (
    <>
      {confirmation && !held ? (
        <ConfirmationNote refusal={confirmation} locale={labels.dateLocale} />
      ) : null}
      {refused && !held && !draft.uncertain ? (
        <p className="comm-row-error" role="alert">
          {t[`${refused}Failed`]}
        </p>
      ) : null}
    </>
  );
  return (
    <>
      <div
        className="comm-draft__foot"
        aria-busy={
          (news === "fetching" &&
            (form === "ready" || isHandedOver(server.state))) ||
          undefined
        }
      >
        {first}
        {summary ? (
          <p className="comm-hint" data-lead="">
            {breakable(summary)}
          </p>
        ) : null}
        {hint || (lead && !decision) ? (
          <p
            className="comm-hint"
            data-lead={lead && !decision ? "" : undefined}
            role={asked ? "status" : undefined}
          >
            {lead && !decision ? (
              <strong className="comm-hint__lead">{lead} </strong>
            ) : null}
            {hint}
          </p>
        ) : null}
        {instruction && !asked ? (
          <CopyInstruction
            {...instruction}
            locale={labels.dateLocale}
            handover={form === "approved" ? handover : checkHandover}
            held={news !== undefined || writing}
          />
        ) : null}
        {failed && !saving ? (
          <p className="comm-row-error" role="alert">
            {labels.saveFailed}
          </p>
        ) : null}
        {decision ? null : wrong}
        {question.state === "failed" ? (
          <p className="comm-row-error" role="alert">
            {t.askFailed}
          </p>
        ) : null}
        <div className="comm-draft__actions">{actions}</div>
        {last}
      </div>
      {decision ? (
        <div
          className="comm-decide"
          data-flow={inFlow || undefined}
          ref={decideRef}
          role="group"
          aria-label={labels.files.decision}
        >
          {wrong}
          <p className="comm-decide__what">
            <strong className="comm-hint__lead">{lead}</strong>
            {what ? <span>{what}</span> : null}
          </p>
          {decision}
        </div>
      ) : null}
    </>
  );
}
