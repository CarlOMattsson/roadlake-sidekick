import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";

import { endHandover } from "../mcp-apps/handover";
import { buttonClass } from "../mcp-apps/ui/button";
import { ConfirmationNote } from "../mcp-apps/ui/confirmation-note";
import { CopyInstruction } from "../mcp-apps/ui/copy-instruction";
import { holdsWrites } from "../mcp-apps/uncertain-writes";
import { approvesAgain, changeFacts, changeSummary } from "./change-notice";
import { claudeHandover, viaOf, type CopyText } from "./claude-handover";
import { DraftLetter, OutLink } from "./draft-letter";
import {
  ThreadWarning,
  Outcome,
  type DraftSurroundings,
} from "./draft-notices";
import { draftForm, missingFor, type ServerDraft } from "./server-draft";
import { hiddenIn } from "./hidden-text";
import type { CommunicationsLabels } from "./labels";
import type { Decision } from "./transport";
import { useAskClaude } from "./use-ask-claude";
import type { DraftEditorApi } from "./use-draft-editor";

/**
 * A tap this soon after the text or the state on screen changed was aimed at what stood there before, or is the second
 * half of a double tap: it decides nothing.
 */
const SETTLE_MS = 600;

/** Where the owner can go from the review besides deciding. */
type ReviewChoices = {
  /** Back to writing: this draft, or a new one after the one that was sent. */
  onWrite: () => void;
  /** Asks whether to discard the draft, as its ⋯ does. */
  onDiscard: () => void;
};

/** Whether `what` has stood unchanged long enough for a tap to be about it. */
function useSettled(what: string): () => boolean {
  const since = useRef(0);
  useLayoutEffect(() => {
    since.current = performance.now();
  }, [what]);
  return () => performance.now() - since.current >= SETTLE_MS;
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
  // A handover to Claude ends once the draft has left the state it was copied for: an approved reply sent, under way,
  // taken back or changed; a draft at the service sent or thrown away.
  const handover = `reply:${server.id}`;
  const checkHandover = `reply-check:${server.id}`;
  useEffect(() => {
    if (form !== "approved") endHandover(handover);
    if (form !== "drafted") endHandover(checkHandover);
  }, [form, handover, checkHandover]);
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
  /** What approving again covers, over the hint, when a change took the earlier approval. */
  let summary: string | null = null;
  /** The one sentence over the hint the owner must not miss: what the button does and does not do. */
  let lead: string | null = null;
  let actions: ReactNode[] = [];
  /** The instruction to copy where the next step is Claude's and this view cannot ask it. */
  let instruction: CopyText | null = null;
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
        hint = again ? words.approveAgainHint(via) : words.approveHint(via);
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
      actions = [
        ask(url ? "secondary" : "primary", t.askCheck, told.askCheck),
        url ? (
          <OutLink key="open" url={url} labels={labels} onOpenLink={onOpenLink}>
            {t.openDrafted(via.service)}
          </OutLink>
        ) : null,
      ];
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
  if (asked) {
    lead = null;
    summary = null;
    hint = t.asked;
  }
  return (
    <>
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
    </>
  );
}

/**
 * A draft that is no longer being written (ADR-015 §3, §4): the reply exactly as it would go, where it stands, and the
 * owner's decision after it. The owner approves, takes it back, or opens it again; nothing is sent from here.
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
  // The decision follows the letter in natural order, never fixed to the screen: it cannot be reached (and so approved)
  // without having scrolled past the letter's text. Only a long list of files after the text has a way past it.
  return (
    <>
      <Outcome labels={labels} server={server} />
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
          draftForm(server.state) === "ready"
            ? () => {
                actionsRef.current?.focus({ preventScroll: true });
                actionsRef.current?.scrollIntoView?.({ block: "end" });
              }
            : undefined
        }
      />
      {/* A question that was asked, and the time a tap must wait, belong to one state. */}
      <ReviewFoot
        key={server.state}
        {...around}
        actionsRef={actionsRef}
        onWrite={onWrite}
        onDiscard={onDiscard}
      />
    </>
  );
}
