import { useEffect, useRef, useState } from "react";

import type { RoomTarget } from "../mcp-apps/room-types";
import { PlusIcon } from "../mcp-apps/ui/icons";
import { useBackClaim } from "../mcp-apps/unsaved-guard";
import { useEndReplyHandovers } from "./claude-handover";
import { DraftCard } from "./draft-card";
import { DraftContext } from "./draft-context";
import { LostDecision } from "./draft-notices";
import { DraftPane } from "./draft-pane";
import { draftForm, sentDraft } from "./server-draft";
import { LostHead } from "./head-edit";
import { ItemPane } from "./item-pane";
import type { CommunicationsLabels } from "./labels";
import { turnOf, type PollOutcome } from "./queue-state";
import type { UnsavedDraft } from "./trashed-matter";
import type { CommunicationsTransport, ItemRow } from "./transport";
import { useDraftEditor, type DraftEditorApi } from "./use-draft-editor";
import { recipientsIn } from "./use-head-form";
import { useOpenItem } from "./use-open-item";

export type Layout = "one" | "two" | "three";

/** What the room tells the open matter after a poll, and what the matter tells the model-context line. */
export type PollListener = (outcome: PollOutcome | "reread") => void;
export type OpenFacts = {
  id: string;
  version: number;
  draft: { id: string; version: number; digest: string } | null;
};

/** What of the reply is not saved, for a matter that takes its fields away (the trash). */
function unsavedOf({ editor, head }: DraftEditorApi): UnsavedDraft {
  // Written for a draft that can no longer take it, or still waiting in the form.
  const written = head.lost ?? (head.dirty ? head.form : null);
  return {
    reply: editor.dirty ? editor.body : undefined,
    recipients: written ? recipientsIn(written.to).join("\n") : undefined,
    subject: written?.subject.trim(),
  };
}

/**
 * The open matter and its draft, mounted once per matter (the room keys it by id), so a draft's unsaved text never
 * follows the owner to another matter. One column: the matter, and the draft as its own layer above it. Two panes: the
 * draft under the matter. Three: the draft in its own pane beside it.
 */
export function OpenMatter({
  api,
  id,
  labels,
  locale,
  layout,
  onRows,
  onWritten,
  onClose,
  onNavigate,
  onOpenLink,
  sendMessage,
  listen,
  onFacts,
  showDraft,
  entered = false,
  onStep,
  refreshKey,
}: {
  api: CommunicationsTransport;
  id: string;
  labels: CommunicationsLabels;
  locale: string;
  layout: Layout;
  onRows: (rows: readonly ItemRow[]) => void;
  /** A write of the owner's was saved: the queue polls at once. */
  onWritten: () => void;
  /** Closes the matter: back to the queue. */
  onClose: () => void;
  onNavigate?: (target: RoomTarget) => void;
  /** Opens the matter's source through the host; resolves false when the host would not. */
  onOpenLink?: (url: string) => Promise<boolean>;
  sendMessage?: (text: string) => Promise<boolean>;
  /** Hands the room the matter's poll listener (undefined: none). */
  listen: (listener: PollListener | undefined) => void;
  onFacts: (facts: OpenFacts | undefined) => void;
  /** Counts the times an App Tool asked for this matter's draft in view (0: never); one column shows the draft layer. */
  showDraft?: number;
  /** The layer was opened on this matter from outside the room, and the shell's own Back leads out there. */
  entered?: boolean;
  /** Hands the room the step Back takes inside it now (undefined: none, Back leads out). */
  onStep: (step: (() => void) | undefined) => void;
  /** A new one: the app came back, or another room wrote. The matter is read again in place. */
  refreshKey?: number;
}) {
  const open = useOpenItem(api, id, onRows);
  const draft = useDraftEditor({
    api,
    itemId: id,
    read: open.read,
    clock: open.clock,
    reload: open.reload,
    onSaved: () => {
      open.overtake();
      onWritten();
    },
  });
  const [drafting, setDrafting] = useState((showDraft ?? 0) > 0);
  // The view the matter was opened on, the reply or the matter itself: Back leads out from there when `entered`.
  const [first] = useState(drafting);
  // The reply was opened from the queue: Back leads there, and the matter is a tap on its title away.
  const [direct, setDirect] = useState(drafting);
  // A poll said that the matter went to the trash, and none since that it came back.
  const [trashed, setTrashed] = useState(false);
  // Another ask for the draft (an App Tool's) shows it again, also after the owner went back to the matter.
  const [asked, setAsked] = useState(showDraft ?? 0);
  if ((showDraft ?? 0) !== asked) {
    setAsked(showDraft ?? 0);
    if ((showDraft ?? 0) > 0) setDrafting(true);
  }

  // A poll that names this matter: another version reads it again; a draft summary that is news does the same
  // through the editor. The owner's own saves come back with the version already held and read nothing. A new source
  // text or a check moves the matter's `changed_at` and no version: a change the draft does not explain reads it again.
  const held = useRef({ open, draft });
  useEffect(() => {
    held.current = { open, draft };
  });
  useEffect(() => {
    listen((outcome) => {
      // The queue's cursor went past what happened meanwhile, with no word of which matters it was about.
      if (outcome === "reread") {
        held.current.open.reload();
        return;
      }
      // The same, and it may be long ago: as when the owner comes back to the app, what stands is not to be acted on
      // until it has been read.
      if (outcome.resync) {
        held.current.open.refresh();
        return;
      }
      // The host answers again: what could not be read is read now.
      if (held.current.open.behind) {
        held.current.open.reload();
        return;
      }
      if (!outcome.changed.has(id) && !outcome.removed.has(id)) return;
      setTrashed(outcome.removed.has(id));
      const { open: now, draft: editor } = held.current;
      const row = outcome.queue.items.find((one) => one.id === id);
      const version = now.read?.item.version;
      if (outcome.removed.has(id)) now.dropSourceText();
      if (outcome.removed.has(id) || !row || row.version !== version) {
        now.reload();
        return;
      }
      const summary = outcome.drafts.get(id) ?? row.draft;
      if (
        row.changed_at !== now.read?.item.changed_at &&
        row.changed_at !== summary?.updated_at
      ) {
        now.reload();
        return;
      }
      editor.summary(summary && summary.state !== "cancelled" ? summary : null);
    });
    return () => listen(undefined);
  }, [id, listen]);

  // Where the host has no poll (the phone) nothing else tells what Claude did while the owner was away. What the owner
  // is writing stays: a newer draft becomes a conflict (draft-state.ts), a note or title being edited is the pane's own.
  const seenRefresh = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === seenRefresh.current) return;
    seenRefresh.current = refreshKey;
    held.current.open.refresh();
  }, [refreshKey]);

  const item = open.read?.item;
  const server = draft.editor.server;
  useEffect(() => {
    onFacts(
      item
        ? {
            id: item.id,
            version: item.version,
            draft: server
              ? {
                  id: server.id,
                  version: server.version,
                  digest: server.digest,
                }
              : null,
          }
        : undefined,
    );
  }, [item, server, onFacts]);
  useEffect(() => () => onFacts(undefined), [onFacts]);

  const one = layout === "one";
  // A matter that cannot be read has no draft to decide about: only where it went is said.
  const gone = open.phase === "gone";
  const sent = server || !open.read ? null : sentDraft(open.read.drafts);
  const current = server ?? sent;
  useEndReplyHandovers(current, open.read?.drafts, gone);
  const leaveDraft = () => {
    if (direct) onClose();
    else setDrafting(false);
  };
  // One step back inside the room. A matter entered from outside has two views, so the other one leads to the entry.
  const inDraft = drafting && !gone;
  const step = !one
    ? undefined
    : entered
      ? gone || drafting === first
        ? undefined
        : () => setDrafting(first)
      : inDraft
        ? leaveDraft
        : onClose;
  // Where that leads from the matter: the queue, or the reply it was entered on.
  const stepTo = !entered
    ? labels.back
    : current && draftForm(current.state) === "sent"
      ? labels.reply
      : labels.draft;
  // The phone's own Back takes the same step as the row at the top, and is the shell's where the row is.
  useBackClaim(step);
  useEffect(() => {
    onStep(step);
    return () => onStep(undefined);
  });
  const openMatter = () => {
    setDirect(false);
    setDrafting(false);
  };
  const pane = (layer: boolean) => (
    <DraftPane
      labels={labels}
      draft={draft}
      sent={sent}
      layer={layer}
      onBack={layer ? step : undefined}
      backLabel={direct && !entered ? labels.back : undefined}
      context={
        layer && item
          ? (decided) => (
              <DraftContext
                item={item}
                text={open.sourceText}
                labels={labels}
                brief={decided}
                onOpen={openMatter}
              />
            )
          : undefined
      }
      item={item}
      behind={open.behind}
      news={open.news}
      onReload={open.news ? open.refresh : open.reload}
      onOpenLink={onOpenLink}
      sendMessage={sendMessage}
    />
  );
  if (one && inDraft)
    return (
      <div className="comm-pane comm-pane--draft" data-pane="draft">
        {pane(true)}
      </div>
    );

  // One column: the draft is a card under what the matter is about, or the row that starts one. A decision whose answer
  // was lost is settled from here too.
  const card =
    one && item ? (
      current ? (
        <DraftCard
          labels={labels}
          draft={current}
          notice={server ? draft.editor.notice : null}
          uncertain={server ? draft.uncertain : undefined}
          news={open.news}
          resolved={item.state === "resolved"}
          unsaved={draft.head.dirty}
          onOpen={() => setDrafting(true)}
        />
      ) : (
        <button
          type="button"
          className="sk-action-row comm-action-row"
          onClick={() => setDrafting(true)}
        >
          <PlusIcon />
          {turnOf(item) === "others" ? labels.writeReminder : labels.writeDraft}
        </button>
      )
    ) : null;

  return (
    <>
      <div className="comm-pane comm-pane--item" data-pane="item">
        <ItemPane
          labels={labels}
          locale={locale}
          id={id}
          open={open}
          api={api}
          backRow={one ? { label: stepTo, onBack: step } : undefined}
          onClose={onClose}
          trashedElsewhere={trashed}
          onNavigate={onNavigate}
          onOpenLink={onOpenLink}
          sendMessage={sendMessage}
          narrow={one}
          onWritten={onWritten}
          draft={
            card && (
              <>
                {server ? <LostDecision labels={labels} draft={draft} /> : null}
                <LostHead labels={labels} lost={draft.head.lost} />
                {card}
              </>
            )
          }
          unsavedDraft={unsavedOf(draft)}
          draftWaits={server !== null && draftForm(server.state) !== "draft"}
        >
          {layout === "two" && !gone ? pane(false) : null}
        </ItemPane>
      </div>
      {layout === "three" ? (
        <div className="comm-pane comm-pane--draft" data-pane="draft">
          {item && !gone ? pane(false) : null}
        </div>
      ) : null}
    </>
  );
}
