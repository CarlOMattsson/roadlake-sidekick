import { useEffect, useRef, useState } from "react";

import type { RoomTarget } from "../mcp-apps/room-types";
import { PlusIcon } from "../mcp-apps/ui/icons";
import { DraftCard, DraftPane } from "./draft-pane";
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
}: {
  api: CommunicationsTransport;
  id: string;
  labels: CommunicationsLabels;
  locale: string;
  layout: Layout;
  onRows: (rows: readonly ItemRow[]) => void;
  /** A write of the owner's was saved: the queue polls at once. */
  onWritten: () => void;
  /** Back to the queue (one column only). */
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
}) {
  const open = useOpenItem(api, id, onRows);
  const draft = useDraftEditor({
    api,
    itemId: id,
    read: open.read,
    reload: open.reload,
    onSaved: onWritten,
  });
  const [drafting, setDrafting] = useState((showDraft ?? 0) > 0);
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
      if (!outcome.changed.has(id) && !outcome.removed.has(id)) return;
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
  if (one && drafting)
    return (
      <div className="comm-pane comm-pane--draft" data-pane="draft">
        <DraftPane
          labels={labels}
          draft={draft}
          onBack={() => setDrafting(false)}
        />
      </div>
    );

  // One column: the draft is a card between the note and the chips (design 2.5), or the row that starts one.
  const card =
    one && item ? (
      server ? (
        <DraftCard
          labels={labels}
          draft={server}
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
          open={open}
          api={api}
          onBack={one ? onClose : undefined}
          onNavigate={onNavigate}
          onOpenLink={onOpenLink}
          sendMessage={sendMessage}
          narrow={one}
          onWritten={onWritten}
          draft={card}
        >
          {layout === "two" ? (
            <DraftPane labels={labels} draft={draft} />
          ) : null}
        </ItemPane>
      </div>
      {layout === "three" ? (
        <div className="comm-pane comm-pane--draft" data-pane="draft">
          {item ? <DraftPane labels={labels} draft={draft} /> : null}
        </div>
      ) : null}
    </>
  );
}
