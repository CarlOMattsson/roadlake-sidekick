import { useEffect, useRef, type ReactNode, type RefObject } from "react";

import { buttonClass } from "../mcp-apps/ui/button";
import { ConfirmationNote } from "../mcp-apps/ui/confirmation-note";
import { CopyInstruction } from "../mcp-apps/ui/copy-instruction";
import { holdsWrites } from "../mcp-apps/uncertain-writes";
import { approvesAgain, changeFacts, changeSummary } from "./change-notice";
import {
  checkHandoverOf,
  claudeHandover,
  handoverOf,
  viaOf,
  type CopyText,
} from "./claude-handover";
import { DraftLetter, OutLink } from "./draft-letter";
import {
  ThreadWarning,
  Outcome,
  type DraftSurroundings,
} from "./draft-notices";
import {
  draftForm,
  isHandedOver,
  missingFor,
  type ServerDraft,
} from "./server-draft";
import { hiddenIn } from "./hidden-text";
import { useSettled } from "./use-settled";
import type { CommunicationsLabels } from "./labels";
import type { Decision } from "./transport";
import { useAskClaude } from "./use-ask-claude";
import type { DraftEditorApi } from "./use-draft-editor";

/** Where the owner can go from the review besides deciding. */
type ReviewChoices = {
  /** Back to writing: this draft, or a new one after the one that was sent. */
  onWrite: () => void;
  /** Asks whether to discard the draft, as its ⋯ does. */
  onDiscard: () => void;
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
function ReviewFoot({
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
  actionsRef,
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  server: ServerDraft;
  /** The owner's buttons: brought into view with a line that appears over them, and past a long list of files. */
  actionsRef: RefObject<HTMLDivElement | null>;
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
  const settled = useSettled(`${server.digest}/${server.state}`);
  const question = useAskClaude(sendMessage);
  const asked = question.state === "asked";
  // A decision whose answer was lost holds every choice that writes, until a check tells.
  const open = holdsWrites(draft.uncertain);
  const held = saving || deciding !== null || stale || behind || open;
  // A line that appears over the buttons pushes them down: after the phone's own dialog they are brought back into
  // view with the line, moving the page as little as it must.
  const shown = Boolean((confirmation || refused || failed) && !held);
  useEffect(() => {
    if (shown) actionsRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [shown, actionsRef]);
  // Until the read of this copy has come, it is not known what can be decided: the button waits instead of vanishing.
  const can = (decision: Decision) =>
    server.decisions?.includes(decision) ?? true;

  // Nothing is approved while the return is being read, nor before the owner has said they saw what changed.
  const unapprovable = news === "fetching" || draft.editor.unseen;
  const decide = (
    decision: Decision,
    variant: "primary" | "secondary",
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
        held={question.state === "asking" || news !== undefined}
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
  /** What approving again covers, over the hint, when a change took the earlier approval. */
  let summary: string | null = null;
  /** The one sentence over the hint the owner must not miss: what the button does and does not do. */
  let lead: string | null = null;
  let actions: ReactNode[] = [];
  /** The instruction to copy where the next step is Claude's and this view cannot ask it. */
  let instruction: CopyText | null = null;
  /** The next step itself, before every word about it. */
  let first: ReactNode = null;
  const told = claudeHandover(server, item, labels);
  // The reply is named by its subject, or its matter's title: all Claude needs to find it.
  const subject = server.subject?.trim() || item?.title?.trim();
  switch (form) {
    case "ready": {
      const missing = missingFor(server);
      actions = [write];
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
        actions.push(
          decide(
            "approve",
            "primary",
            again ? words.approveAgain : words.approve,
            t.approving,
          ),
        );
      }
      break;
    }
    case "approved": {
      lead = words.approvedLead;
      if (!question.ask && subject) {
        hint = words.askHintAbout(subject, via);
        instruction = told.copy(subject);
      } else hint = words.askHint(via);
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
      if (!question.ask && subject) instruction = told.copyCheck(subject);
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
    case "uncertain":
      actions = [
        can("reopen")
          ? decide("reopen", "secondary", t.reopen, t.reopening)
          : null,
        ask("primary", t.askCheck, told.askCheck),
      ];
      break;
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
  return (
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
          {summary}
        </p>
      ) : null}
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
        <CopyInstruction
          {...instruction}
          locale={labels.dateLocale}
          handover={form === "drafted" ? checkHandover : handover}
          held={news !== undefined}
        />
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
      <div
        className="comm-draft__actions"
        ref={actionsRef}
        role="group"
        aria-label={labels.files.decision}
        tabIndex={-1}
      >
        {actions}
      </div>
    </div>
  );
}

/**
 * A draft that is no longer being written (ADR-015 §3, §4): the reply exactly as it would go, where it stands, and the
 * owner's decision. The owner approves, takes it back, or opens it again; nothing is sent from here.
 *
 * Before the approval the decision follows the letter. After it the letter has been read: what became of it and the next
 * step come first, and the letter stands under them as the version that was approved, which is all Sidekick can show (the
 * text may be changed at the service).
 */
export function DraftReview({
  onWrite,
  onDiscard,
  ...around
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  server: ServerDraft;
} & ReviewChoices &
  DraftSurroundings) {
  const { labels, server, item, onOpenLink } = around;
  const actionsRef = useRef<HTMLDivElement>(null);
  const change = changeFacts(around.draft.editor, server);
  const ready = draftForm(server.state) === "ready";
  /* A question that was asked, and the time a tap must wait, belong to one state. */
  const foot = (
    <ReviewFoot
      key={server.state}
      {...around}
      actionsRef={actionsRef}
      onWrite={onWrite}
      onDiscard={onDiscard}
    />
  );
  // The decision follows the letter in natural order, never fixed to the screen: it cannot be reached (and so approved)
  // without having scrolled past the letter's text. Only a long list of files after the text has a way past it.
  return (
    <>
      <Outcome labels={labels} server={server} />
      {ready ? null : foot}
      {ready ? null : (
        <p className="comm-draft__version">{labels.approval.approvedVersion}</p>
      )}
      <ThreadWarning labels={labels} server={server} item={item} />
      <DraftLetter
        draft={server}
        item={item}
        labels={labels}
        onOpenLink={onOpenLink}
        changed={change.parts}
        recipientsChanged={change.recipients}
        filesChanged={change.files}
        onSkipFiles={
          ready
            ? () => {
                actionsRef.current?.focus({ preventScroll: true });
                actionsRef.current?.scrollIntoView?.({ block: "end" });
              }
            : undefined
        }
      />
      {ready ? foot : null}
    </>
  );
}
