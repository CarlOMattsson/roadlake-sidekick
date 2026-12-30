import { useRef } from "react";

import { changeFacts } from "./change-notice";
import { DraftLetter } from "./draft-letter";
import {
  Outcome,
  ThreadWarning,
  type DraftSurroundings,
} from "./draft-notices";
import type { CommunicationsLabels } from "./labels";
import { ReviewFoot, type ReviewChoices } from "./review-foot";
import { draftForm, type ServerDraft } from "./server-draft";
import type { DraftEditorApi } from "./use-draft-editor";
import { useReadThrough } from "./use-read-through";

/**
 * The reply as the letter draws it: what has been in view is known of this and nothing else. The digest alone will not
 * do: an answer to a write brings the new one before a read has brought the recipients it stands for.
 */
function asShown(server: ServerDraft): string {
  const { id, digest, provider, account, mode, recipients } = server;
  const { subject, replyTarget, body, files } = server;
  const head = [provider, account, mode, recipients, subject, replyTarget];
  return JSON.stringify([id, digest, head, body, files]);
}

/**
 * A draft that is no longer being written (ADR-015 §3, §4): the reply exactly as it would go, where it stands, and the
 * owner's decision. The owner approves, takes it back, or opens it again; nothing is sent from here.
 *
 * Before the approval the decision stands at the foot of the screen and says what it is about. It approves only once every
 * recipient, line and file of this very version has been in view; until then the same button leads on through the letter.
 * After the approval what became of the reply and the next step come first, and the letter stands under them as the
 * version that was approved, which is all Sidekick can show (the text may be changed at the service).
 */
export function DraftReview({
  onWrite,
  onDiscard,
  onReviewAgain,
  ...around
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  server: ServerDraft;
} & ReviewChoices &
  DraftSurroundings) {
  const { labels, server, item, onOpenLink } = around;
  const letter = useRef<HTMLDivElement>(null);
  const decide = useRef<HTMLDivElement>(null);
  const { editor } = around.draft;
  const ready = draftForm(server.state) === "ready";
  const { read, next, inFlow } = useReadThrough(
    letter,
    decide,
    asShown(server),
    ready && !editor.stale && !around.behind,
  );
  const change = changeFacts(editor, server);
  /* A question that was asked, and the time a tap must wait, belong to one state. */
  const foot = (
    <ReviewFoot
      key={server.state}
      {...around}
      decideRef={decide}
      read={read}
      inFlow={inFlow}
      onRead={next}
      onWrite={onWrite}
      onDiscard={onDiscard}
      onReviewAgain={onReviewAgain}
    />
  );
  return (
    <>
      <Outcome labels={labels} server={server} />
      {ready ? null : foot}
      {ready ? null : (
        <p className="comm-draft__version">{labels.approval.approvedVersion}</p>
      )}
      <ThreadWarning labels={labels} server={server} item={item} />
      <DraftLetter
        ref={letter}
        draft={server}
        item={item}
        labels={labels}
        onOpenLink={onOpenLink}
        changed={change.parts}
        recipientsChanged={change.recipients}
        filesChanged={change.files}
      />
      {ready ? foot : null}
    </>
  );
}
