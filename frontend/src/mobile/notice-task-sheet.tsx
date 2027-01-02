/**
 * The task form over the review of collected notifications (ADR-017): the share sheet's Task, filled from one entry.
 * It saves the way the share sheet does. Once the task is made the entry is marked on the phone; the entry and the
 * original stay.
 */
import type { AppLocale } from "@/features/mcp-apps/app-locale";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import type { SidekickAttentionPlugin } from "./attention-native";
import { useHiddenFromRecents } from "./hidden-from-recents";
import type { NoticeTask } from "./notice-task";
import { ShareSheet } from "./share-sheet";

export function NoticeTaskSheet({
  attention,
  task,
  transport,
  locale,
  onClose,
  onSaving,
  onDirty,
  onMade,
}: {
  attention: SidekickAttentionPlugin;
  task: NoticeTask;
  transport: RoomTransport;
  locale: AppLocale;
  onClose: () => void;
  onSaving: (saving: boolean) => void;
  onDirty: (dirty: boolean) => void;
  /** The task was saved or waits in the outbox, and the phone has noted what it could. */
  onMade: () => void;
}) {
  useHiddenFromRecents(attention);
  return (
    <ShareSheet
      transport={transport}
      share={{ title: task.title, text: "" }}
      notice={{ context: task.context }}
      locale={locale}
      onClose={onClose}
      onSaving={onSaving}
      onDirty={onDirty}
      onSaved={() => {
        // A mark that could not be made leaves the task as saved; only the review does not say so.
        attention
          .noteTaskMade({ id: task.id, revision: task.revision })
          .then(onMade, onMade);
      }}
    />
  );
}
