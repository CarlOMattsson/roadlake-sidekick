import { useEffect, useRef } from "react";

import { endHandover } from "../mcp-apps/handover";
import { draftForm, type ServerDraft } from "./server-draft";
import type { CommunicationsLabels } from "./labels";
import type { Via } from "./mode-labels";
import type { Draft, ItemDetail } from "./transport";

/** An instruction to copy: the sentence the owner reads, and the code copied after it, said by its label. */
export type CopyText = {
  text: string;
  reference?: { code: string; note: string };
};

/** What a copied instruction about the reply is kept under (handover.ts): the approved reply, and the check of its draft. */
export const handoverOf = (draft: Pick<ServerDraft, "id">) =>
  `reply:${draft.id}`;
export const checkHandoverOf = (draft: Pick<ServerDraft, "id">) =>
  `reply-check:${draft.id}`;

/** Ends both handovers of a reply that is no longer there to act on: thrown away, or in the trash with its matter. */
export function endReplyHandovers(draftId: string) {
  endHandover(handoverOf({ id: draftId }));
  endHandover(checkHandoverOf({ id: draftId }));
}

/**
 * Ends the reply's handovers once the draft has left the state its instruction was copied for: an approved reply sent,
 * under way, taken back or changed; a draft at the service sent or thrown away. Also when the draft is gone: thrown
 * away here or elsewhere (`drafts`, the matter's as last read), or its matter in the trash (`gone`).
 */
export function useEndReplyHandovers(
  draft: ServerDraft | null,
  drafts: readonly Draft[] | undefined,
  gone: boolean,
) {
  const form = draft && draftForm(draft.state);
  const id = draft?.id;
  const held = useRef(new Set<string>());
  useEffect(() => {
    if (!draft) return;
    if (form !== "approved") endHandover(handoverOf(draft));
    if (form !== "drafted" && form !== "uncertain")
      endHandover(checkHandoverOf(draft));
  }, [draft, form]);
  useEffect(() => {
    for (const one of held.current)
      if (gone || one !== id) endReplyHandovers(one);
    held.current = new Set(id && !gone ? [id] : []);
  }, [id, gone]);
  useEffect(() => {
    for (const one of drafts ?? [])
      if (one.state === "cancelled") endReplyHandovers(one.id);
  }, [drafts]);
}

/**
 * What Claude is told about a reply when the next step is Claude's: the sentence to copy, and the asks the app sends
 * where it can. After each comes a code for Claude alone: the matter's id, and for an approved reply the start of the
 * approved version's digest, so a subject or a person shared by two matters is no guess, and an old copy names a
 * version that is no longer approved instead of the reply as it is now. Without the matter's id nothing is added.
 * What is asked for is what was approved: a sending, or a draft at the service. The files are counted, never named: a
 * name would leave the room without the owner having seen it go.
 */
export function claudeHandover(
  server: ServerDraft,
  item: ItemDetail | undefined,
  labels: CommunicationsLabels,
) {
  const t = labels.approval;
  const matter = item?.id;
  const words = labels.mode[server.mode];
  const via = viaOf(server, labels);
  const approved = matter ? words.approvedCode(matter, server.digest) : null;
  const withCode = (text: string, code: string | null) =>
    code ? `${text} ${code}` : text;
  return {
    /** The instruction to copy, naming the reply by `subject`, its thread and the account it goes out through. */
    copy: (subject: string): CopyText => ({
      text: words.instruction(
        subject,
        {
          thread: server.replyTarget !== null,
          via: sendingAccount(server, labels),
        },
        via.files,
      ),
      reference: approved
        ? { code: approved, note: t.approvedCodeNote }
        : undefined,
    }),
    /** The check of an attempt nobody reported on, or of a draft at the service, to copy: the reply by `subject`. */
    copyCheck: (subject: string): CopyText => ({
      text: (server.state === "provider_draft"
        ? t.checkDraftedInstruction
        : words.checkInstruction)(
        subject,
        sendingAccount(server, labels) ?? via.service,
      ),
      reference: matter
        ? { code: t.matterCode(matter), note: t.matterCodeNote }
        : undefined,
    }),
    askApproved: withCode(words.askText(via), approved),
    /** What became of it: of an attempt nobody reported on, or of a draft that waits at the service. */
    askCheck: withCode(
      server.state === "provider_draft" ? t.askDraftedText : words.askCheckText,
      matter ? t.matterCode(matter) : null,
    ),
  };
}

/** What the words of a mode name of this reply: the owner's connection, the service, and how many files go along. */
export function viaOf(server: ServerDraft, labels: CommunicationsLabels): Via {
  const provider = server.provider ?? "other";
  return {
    connection: labels.approval.connections[provider],
    service: labels.approval.services[provider],
    files: server.files.length,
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
