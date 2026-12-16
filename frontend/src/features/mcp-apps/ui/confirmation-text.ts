/**
 * What a room says when the phone's own confirmation (mobile/decision-confirm.ts) did not give a yes: the owner declined, or
 * the phone has no screen lock to ask with. Nothing was sent to the server by then, so the sentence says that, not a
 * generic failure. Swedish unless the locale is English, like the rest of the family's texts.
 */
import { errorCode, writeFailure, type WriteFailure } from "@/lib/mcp/errors";

/** The two ways a confirmation refuses a call (the closed codes `confirmation_declined` and `confirmation_unavailable`). */
export type ConfirmationRefusal = Extract<WriteFailure, "declined" | "no_lock">;

const confirmationEn = {
  declined: "Not confirmed. Nothing was changed.",
  no_lock: "This phone has no screen lock. Set one up to confirm.",
} satisfies Record<ConfirmationRefusal, string>;

const confirmationSv: typeof confirmationEn = {
  declined: "Inte bekräftat. Inget har ändrats.",
  no_lock: "Telefonen saknar skärmlås. Lägg in ett för att kunna bekräfta.",
};

/** The refusal a failure is, when it is one of the two. */
export function confirmationRefusalOf(
  failure: WriteFailure | undefined,
): ConfirmationRefusal | undefined {
  return failure === "declined" || failure === "no_lock" ? failure : undefined;
}

/** The refusal an error carries (its closed code), or undefined for any other failure. */
export function confirmationRefusalOfError(
  error: unknown,
): ConfirmationRefusal | undefined {
  return errorCode(error)?.startsWith("confirmation_")
    ? confirmationRefusalOf(writeFailure(error))
    : undefined;
}

/** The sentence for a refusal in a room's locale ("sv-SE", "en-GB", "sv", "en"). */
export function confirmationText(
  refusal: ConfirmationRefusal,
  locale: string,
): string {
  return (locale.startsWith("en") ? confirmationEn : confirmationSv)[refusal];
}
