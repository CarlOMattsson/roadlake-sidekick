import type { ServerDraft } from "./draft-state";
import type { CommunicationsLabels } from "./labels";
import type { ItemDetail } from "./transport";

/** An instruction to copy: the sentence the owner reads, and the code copied after it, said by its label. */
export type CopyText = {
  text: string;
  reference?: { code: string; note: string };
};

/**
 * What Claude is told about a reply when the next step is Claude's: the sentence to copy, and the asks the app sends
 * where it can. After each comes a code for Claude alone: the matter's id, and for an approved reply the start of the
 * approved version's digest, so a subject or a person shared by two matters is no guess, and an old copy names a
 * version that is no longer approved instead of the reply as it is now. Without the matter's id nothing is added.
 */
export function claudeHandover(
  server: ServerDraft,
  item: ItemDetail | undefined,
  labels: CommunicationsLabels,
) {
  const t = labels.approval;
  const matter = item?.id;
  const approved = matter ? t.approvedCode(matter, server.digest) : null;
  const withCode = (text: string, code: string | null) =>
    code ? `${text} ${code}` : text;
  return {
    /** The instruction to copy, naming the reply by `subject`, its thread and the account it goes out through. */
    copy: (subject: string): CopyText => ({
      text: t.sendInstruction(subject, {
        thread: server.replyTarget !== null,
        via: sendingAccount(server, labels),
      }),
      reference: approved
        ? { code: approved, note: t.approvedCodeNote }
        : undefined,
    }),
    askSend: withCode(t.askSendText, approved),
    askCheck: withCode(t.askCheckText, matter ? t.matterCode(matter) : null),
  };
}

/** "Gmail · Privat": the service and account a reply goes out through, as its From line says; null when not named. */
function sendingAccount(
  server: ServerDraft,
  labels: CommunicationsLabels,
): string | null {
  const { provider, account } = server;
  if (!provider || provider === "other" || provider === "manual") return null;
  const service = labels.source.names[provider];
  return account ? `${service} · ${account}` : service;
}
