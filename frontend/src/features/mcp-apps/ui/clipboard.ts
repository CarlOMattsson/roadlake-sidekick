/** Puts text on the clipboard where the frame may; undefined where it has no clipboard to write to. */
export function clipboardWriter():
  ((text: string) => Promise<void>) | undefined {
  const clipboard =
    typeof navigator === "undefined" ? undefined : navigator.clipboard;
  return clipboard?.writeText ? (text) => clipboard.writeText(text) : undefined;
}

/** What a share opened: Claude's own app with the text in it, the system's list of apps to choose in, or nothing. */
export type ShareOpened = "claude" | "list" | "none";

/** Hands text to another app. */
export type ShareText = (text: string) => Promise<ShareOpened>;

let share: ShareText | undefined;

/** The phone offers its share sheet here at start; a frame in Claude has none. */
export function offerShare(next: ShareText | undefined): void {
  share = next;
}

/** Hands text to Claude's own app where this device can; undefined elsewhere. */
export function claudeShare(): ShareText | undefined {
  return share;
}
