/** Puts text on the clipboard where the frame may; undefined where it has no clipboard to write to. */
export function clipboardWriter():
  ((text: string) => Promise<void>) | undefined {
  const clipboard =
    typeof navigator === "undefined" ? undefined : navigator.clipboard;
  return clipboard?.writeText ? (text) => clipboard.writeText(text) : undefined;
}
