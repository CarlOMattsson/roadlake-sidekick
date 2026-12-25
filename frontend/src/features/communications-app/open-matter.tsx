import { useEffect, useRef, useState } from "react";

import type { RoomTarget } from "../mcp-apps/room-types";
import { PlusIcon } from "../mcp-apps/ui/icons";
import { useEndReplyHandovers } from "./claude-handover";
import { DraftCard } from "./draft-card";
import { DraftPane } from "./draft-pane";
import { draftForm, sentDraft } from "./server-draft";
import { ItemPane } from "./item-pane";
import type { CommunicationsLabels } from "./labels";
import type { PollOutcome } from "./queue-state";
import type { CommunicationsTransport, ItemRow } from "./transport";
import { useDraftEditor } from "./use-draft-editor";
import { useOpenItem } from "./use-open-item";

export type Layout = "one" | "two" | "three";

/** What the room tells the open matter after a poll, and what the matter tells the model-context line. */
export type PollListener = (
  outcome: Extract<PollOutcome, { resync: false }>,
) => void;
export type OpenFacts = {
  id: string;
  version: number;
  draft: { id: string; version: number; digest: string } | null;
};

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
  const pane = (onBack?: () => void) => (
    <DraftPane
      labels={labels}
      draft={draft}
      sent={sent}
      onBack={onBack}
      item={item}
      behind={open.behind}
      news={open.news}
      onReload={open.news ? open.refresh : open.reload}
      onOpenLink={onOpenLink}
      sendMessage={sendMessage}
    />
  );
  if (one && drafting && !gone)
    return (
      <div className="comm-pane comm-pane--draft" data-pane="draft">
        {pane(() => setDrafting(false))}
      </div>
    );

  // One column: the draft is a card between the note and the chips (design 2.5), or the row that starts one.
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
          onOpen={() => setDrafting(true)}
        />
      ) : (
        <button
          type="button"
          className="sk-action-row comm-action-row"
          onClick={() => setDrafting(true)}
        >
          <PlusIcon />
          {labels.writeDraft}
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
          onBack={one ? onClose : undefined}
          onClose={onClose}
          trashedElsewhere={trashed}
          onNavigate={onNavigate}
          onOpenLink={onOpenLink}
          sendMessage={sendMessage}
          narrow={one}
          onWritten={onWritten}
          draft={card}
          unsavedReply={draft.editor.dirty ? draft.editor.body : undefined}
          replySent={current !== null && draftForm(current.state) === "sent"}
          draftWaits={server !== null && draftForm(server.state) !== "draft"}
        >
          {layout === "two" && !gone ? pane() : null}
        </ItemPane>
      </div>
      {layout === "three" ? (
        <div className="comm-pane comm-pane--draft" data-pane="draft">
          {item && !gone ? pane() : null}
        </div>
      ) : null}
    </>
  );
}
