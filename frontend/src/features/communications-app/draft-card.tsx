import { copiedAt, useHandoverOf } from "../mcp-apps/handover";
import { ChevronRightIcon } from "../mcp-apps/ui/icons";
import { holdsWrites, type UncertainWrite } from "../mcp-apps/uncertain-writes";
import { checkHandoverOf, handoverOf } from "./claude-handover";
import type { DraftEditor } from "./draft-state";
import { DraftStatus } from "./draft-status";
import type { CommunicationsLabels } from "./labels";
import { draftForm, type ServerDraft } from "./server-draft";
import type { News } from "./use-open-item";

/**
 * The reply draft as a card in the matter (design 2.5, one column): the surface that tells the text that can leave
 * Sidekick from the text about the matter. The recipient always stands over the text, the text in three lines, and the
 * foot says its state and who wrote last ("**To review** · Claude wrote 09:12 ›"), or how long an approval holds
 * and what became of the reply. The whole card opens the draft; it has no button of its own, so nothing is approved on
 * three lines of a text.
 */
export function DraftCard({
  labels,
  draft,
  notice,
  uncertain,
  news,
  resolved = false,
  unsaved = false,
  onOpen,
}: {
  labels: CommunicationsLabels;
  draft: ServerDraft;
  /** An approval that ran out while this screen watched (DraftEditor.notice); one a change took the draft says itself. */
  notice?: DraftEditor["notice"];
  /** A decision about the reply whose answer was lost: the foot says so, and the card offers no review meanwhile. */
  uncertain?: UncertainWrite;
  /** The owner came back and the latest is not known yet (use-open-item.ts). */
  news?: News;
  /** A resolved matter is nobody's move. */
  resolved?: boolean;
  /** Changed recipients or subject wait in the draft's form: what stands here is not what the owner wrote last. */
  unsaved?: boolean;
  onOpen: () => void;
}) {
  const form = draftForm(draft.state);
  const copied = useHandoverOf(
    form === "drafted" ? checkHandoverOf(draft) : handoverOf(draft),
  );
  // Whose move it is once approved, as far as it is known: asked for already, it is not asked for again.
  const next =
    resolved ||
    news ||
    holdsWrites(uncertain) ||
    (form !== "approved" && form !== "drafted")
      ? null
      : copied
        ? labels.approval.handed(copiedAt(copied.at, labels.dateLocale))
        : form === "drafted"
          ? labels.approval.turnDrafted(
              labels.approval.services[draft.provider ?? "other"],
            )
          : labels.mode[draft.mode].turn;
  const [first, ...others] = draft.recipients;
  const ready = form === "ready" && !holdsWrites(uncertain) && !unsaved;
  // The name is enough on the card: the address stands in full where the reply is approved.
  const name = first?.replace(/(?<=\S)\s*<[^<>]*>$/, "");
  const recipient = name
    ? `${name}${others.length > 0 ? ` +${others.length}` : ""}`
    : draft.provider === null
      ? draft.label.trim()
      : "";
  // What the approval is about besides the text, while it is still ahead: that it becomes a draft, and that files go along.
  const ahead = ["draft", "ready", "approved"].includes(form)
    ? [
        draft.mode === "provider_draft"
          ? labels.mode[draft.mode].deliveryShort
          : null,
        draft.files.length > 0 ? labels.files.count(draft.files.length) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  return (
    <button
      type="button"
      className="comm-paper comm-draft-card"
      data-form={form}
      onClick={onOpen}
    >
      <span className="comm-hidden">
        {form === "sent" ? labels.reply : labels.draft}:{" "}
      </span>
      <span
        className={
          recipient ? "comm-paper__kick" : "comm-paper__kick comm-paper__none"
        }
      >
        {recipient
          ? labels.draftTo(recipient)
          : draft.replyTarget
            ? labels.approval.toThread
            : labels.draftNoRecipient}
      </span>
      <span className="comm-paper__body comm-paper__body--clamp">
        {draft.erased
          ? labels.approval.textErased
          : draft.body.trim()
            ? draft.body
            : labels.draftNoText}
      </span>
      {ahead ? <span className="comm-paper__kick">{ahead}</span> : null}
      <span className="comm-paper__foot">
        <DraftStatus
          draft={draft}
          labels={labels}
          words={labels.wrote}
          notice={notice}
          uncertain={uncertain}
          news={news}
        />
        {ready ? null : <ChevronRightIcon />}
      </span>
      {next ? <span className="comm-paper__next">{next}</span> : null}
      {unsaved ? (
        <span className="comm-paper__next">{labels.approval.headUnsaved}</span>
      ) : null}
      {/* A reply waiting for the owner is the matter's main business: the card says what a tap does. */}
      {ready ? (
        <span className="comm-paper__cta">
          {labels.reviewDraft}
          <ChevronRightIcon />
        </span>
      ) : null}
    </button>
  );
}
