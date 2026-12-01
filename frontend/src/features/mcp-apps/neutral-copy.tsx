import { Notice } from "./ui/notice";

/**
 * Whether this instance is a restored test copy: SIDEKICK_NEUTRAL_COPY, which the backend writes into the app document
 * as `<meta name="sidekick-neutral-copy" content="on">`. Push, server AI, memory sending and scheduled backups are
 * forced off there, so the shell says so in one calm line. Without the meta (the default, or a host such as the phone
 * that does not declare it) nothing is drawn.
 */
export function neutralCopyShown(doc: Document = document): boolean {
  return (
    doc.querySelector<HTMLMetaElement>('meta[name="sidekick-neutral-copy"]')
      ?.content === "on"
  );
}

/** The one calm line of the shell on a test copy; nothing on the live instance. */
export function NeutralCopyLine({ text }: { text: string }) {
  return neutralCopyShown() ? (
    <Notice className="sk-neutral-copy">{text}</Notice>
  ) : null;
}
