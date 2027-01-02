/**
 * What a collected notification offers the task form (share-sheet.tsx), and what of it the saved task's note holds.
 * The title is a suggestion the owner may edit. The text goes along only when the owner says so, and then as they left
 * it. The note of a task made this way always starts by saying that it came from a notification, since the title may
 * hold the notification's words however much it was edited.
 */
import type { AttentionCollectedItem } from "./attention-native";

/** A collected notification as the task form takes it; `id` and `revision` are what it was read from. */
export type NoticeTask = {
  id: string;
  revision: string;
  title: string;
  context: string;
};

export const NOTICE_TITLE_MAX = 200;
export const NOTICE_CONTEXT_MAX = 1_000;

/** At most `max` units, never half a character. */
function cut(text: string, max: number): string {
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}

export function noticeTask(
  app: string,
  { id, revision, title, lines }: AttentionCollectedItem,
): NoticeTask {
  const suggested = (title ?? lines[0] ?? "").replace(/\s+/g, " ").trim();
  return {
    id,
    revision,
    title: cut(suggested, NOTICE_TITLE_MAX).trim(),
    context: cut(
      [app, title, ...lines].filter(Boolean).join("\n"),
      NOTICE_CONTEXT_MAX,
    ),
  };
}

/** The note of the task: the chosen text under the marker, otherwise the line that says where the task came from. */
export function noticeNote(
  labels: { noticeMarker: string; noticeMadeNote: string },
  { include, context }: { include: boolean; context: string },
): string {
  const text = include ? context.trim() : "";
  return text ? `${labels.noticeMarker}\n${text}` : labels.noticeMadeNote;
}
