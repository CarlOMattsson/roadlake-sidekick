import {
  confirmationText,
  type ConfirmationRefusal,
} from "./confirmation-text";
import "./family.css";

/**
 * The line a room shows when the phone's own confirmation gave no yes (confirmation-text.ts). A "no" is the owner's own
 * choice and nothing was changed, so it is told in a calm, neutral box and announced politely; a phone without a screen
 * lock is a real obstacle, so it keeps the caution tone and interrupts. Both stand where the decision was made.
 */
export function ConfirmationNote({
  refusal,
  locale,
  className,
}: {
  refusal: ConfirmationRefusal;
  /** The room's locale ("sv-SE", "en-GB", "sv", "en"). */
  locale: string;
  className?: string;
}) {
  return (
    <p
      role={refusal === "declined" ? "status" : "alert"}
      className={["sk-refused", className ?? ""].filter(Boolean).join(" ")}
      data-refusal={refusal}
    >
      {confirmationText(refusal, locale)}
    </p>
  );
}
