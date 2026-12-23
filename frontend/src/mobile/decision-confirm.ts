/**
 * The decisions the phone asks the owner to confirm with their fingerprint (or the screen lock) before the call is sent
 * (ADR-016). A phone that is stolen while unlocked holds every capability, so the few calls that cannot be taken back
 * or that spend something are guarded on the phone itself:
 *
 * - `send`: approving that a reply is sent. The server never sends it; the owner's connector does, afterwards.
 *   `draft`: approving that a reply is saved as a draft at the service, which the owner sends from there.
 * - `approve`: approving an automation or a plan for AI steps, accepting the facts a source proposes, or approving what
 *   an automation suggests (one card, a whole group at once, or taking an approval back); `run`: running a plan on the
 *   server (it spends the AI budget).
 * - `revoke`: cutting a connection (a device or a client) off.
 * - `erase`: taking something away for good: a contact alias or link, a journal draft put aside or finished, an external
 *   reference, a Task erased from the trash or the trash emptied, a captured text cleaned away, and memory switched off
 *   with its documents.
 *
 * This is a check in the client only. The server's own checks (the capability and the decision ticket) are what keep a
 * call out, and nothing here changes them. The list is closed: a tool that is not in it is never asked about.
 * `tests/mobile/mobile-decision-confirm.test.ts` compares it with the capabilities the backend publishes, so a decision,
 * erase or admin tool added there without an entry here fails.
 */
import { HostToolError } from "@/features/mcp-apps/bridge";

import type { ConfirmReason, SidekickNativePlugin } from "./sidekick-native";

type Args = Record<string, unknown>;

/** The tools that always need the confirmation, with the question they put. */
const ALWAYS: Readonly<Record<string, ConfirmReason>> = {
  approve_automation: "approve",
  approve_ai_plan: "approve",
  approve_suggestion_group: "approve",
  undo_suggestion: "approve",
  run_ai_plan: "run",
  revoke_connection: "revoke",
  remove_contact_alias: "erase",
  unlink_contact_from_project: "erase",
  unlink_contact_from_task: "erase",
  unlink_external_reference_from_task: "erase",
  reject_journal_draft: "erase",
  finalize_journal_draft: "erase",
  erase_trashed_task: "erase",
  empty_trash: "erase",
  process_library_capture: "erase",
};

/** Every tool name the confirmation can apply to (for the test that compares it with the backend's capabilities). */
export const CONFIRMED_TOOL_NAMES: readonly string[] = [
  ...Object.keys(ALWAYS),
  "decide_communication_draft",
  "decide_review_facts",
  "decide_suggestions",
  "set_memory_settings",
];

/**
 * The question to put before this call, or undefined when it needs none. A reply is asked about only when it is being
 * approved (withdrawing or reopening a draft sends nothing), suggestions only when a card is being approved (dismissing
 * one changes nothing), and the memory settings only when the call carries the `confirm` that deletes the documents of a
 * domain that is switched off (the room asks its own question first). `modes` tells a reply that becomes a draft at the
 * service from one that is sent; one it does not know is asked about as a sending, the wider of the two.
 */
export function confirmationFor(
  name: string,
  args: Args,
  modes?: DeliveryModes,
): ConfirmReason | undefined {
  if (name === "decide_communication_draft") {
    if (args.decision !== "approve") return undefined;
    return modes?.isDraft(args.digest) ? "draft" : "send";
  }
  // A yes makes Repetition cards; turning every proposed fact down changes nothing worth a question.
  if (name === "decide_review_facts")
    return Array.isArray(args.accepted_ids) && args.accepted_ids.length > 0
      ? "approve"
      : undefined;
  if (name === "decide_suggestions")
    return Array.isArray(args.items) &&
      args.items.some(
        (item) =>
          typeof item === "object" &&
          item !== null &&
          (item as Args).decision === "approve",
      )
      ? "approve"
      : undefined;
  if (name === "set_memory_settings")
    return args.confirm === true ? "erase" : undefined;
  return Object.hasOwn(ALWAYS, name) ? ALWAYS[name] : undefined;
}

/**
 * Asks the owner on the phone (fingerprint, else the screen lock). Anything but a yes refuses the call with a closed
 * code: `confirmation_declined` (a no, a question that failed, or a phone build that cannot ask) or
 * `confirmation_unavailable` (the phone has no screen lock to ask with). Nothing has been sent by then.
 */
export async function requireConfirmation(
  native: Partial<Pick<SidekickNativePlugin, "confirmDecision">>,
  reason: ConfirmReason,
): Promise<void> {
  let answer;
  try {
    answer = await native.confirmDecision?.({ reason });
  } catch {
    answer = undefined;
  }
  if (answer?.confirmed === true) return;
  throw new HostToolError(
    answer?.confirmed === false && answer.reason === "no_lock"
      ? "confirmation_unavailable"
      : "confirmation_declined",
  );
}

/**
 * Which of the replies the page has read become drafts at the service, by the digest an approval names: the digest covers
 * the delivery mode, so the question is about the very reply on screen. Held in memory only, and nothing but digests.
 */
export class DeliveryModes {
  private readonly drafts = new Set<string>();

  /** Learns from an answer of get_communication_item; any other answer teaches nothing. */
  learn(name: string, answer: Args): void {
    if (name !== "get_communication_item" || !Array.isArray(answer.drafts))
      return;
    for (const draft of answer.drafts as readonly (Args | null)[]) {
      const digest = draft?.digest;
      const destination = draft?.destination as Args | null | undefined;
      if (
        typeof digest === "string" &&
        destination?.delivery_mode === "provider_draft"
      )
        this.drafts.add(digest);
    }
  }

  isDraft(digest: unknown): boolean {
    return typeof digest === "string" && this.drafts.has(digest);
  }
}

/** Asks the question this call needs, if any (`confirmationFor`), and refuses the call unless the answer is yes. */
export async function confirmGuarded(
  native: Partial<Pick<SidekickNativePlugin, "confirmDecision">>,
  name: string,
  args: Args,
  modes?: DeliveryModes,
): Promise<void> {
  const reason = confirmationFor(name, args, modes);
  if (reason !== undefined) await requireConfirmation(native, reason);
}
