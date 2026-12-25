import { queuedEn, queuedSv } from "@/features/journal-app/queued-labels";
import type { AppLocale } from "@/features/mcp-apps/app-locale";

/**
 * The texts of the share sheet (share-sheet.tsx): what appears when another app shares text or a link to Sidekick. The
 * types make the Swedish and English sets identical (locale parity); Swedish is the default. Headings and buttons end
 * without a full stop, sentences end with one (designsystem §1.6).
 */
export type ShareLabels = {
  title: string;
  /** The name of the choice between a task, the journal and the library, for assistive technology. */
  kindLabel: string;
  kindTask: string;
  kindJournal: string;
  /** Offered only when the server names the library among its rooms. */
  kindLibrary: string;
  titleLabel: string;
  titleRequired: string;
  /** The heading over the shared text. */
  sharedLabel: string;
  save: string;
  saving: string;
  cancel: string;
  /** The line that says the save failed; the sheet keeps what was typed and Save sends it again. */
  failed: string;
  /** The save may or may not have gone through, by what was saved; followed by `sameAgain`. */
  openTask: string;
  openJournal: string;
  openLibrary: string;
  /** What `retry` does then, and so why nothing can be changed. */
  sameAgain: string;
  retry: string;
  /** Leaves the sheet while the outcome is open: there is nothing left to cancel. */
  close: string;
  /** The save to the library was refused for good: the phone lacks the right (403), the room is off (404), or the server did not take it (409, 422). Each keeps the text. */
  libraryForbidden: string;
  libraryOff: string;
  libraryRefused: string;
  savedTask: string;
  savedJournal: string;
  savedLibrary: string;
  /** The save is waiting in the phone's outbox: no network, so it is sent when there is one. Says what the journal says of an entry that waits. */
  savedQueued: string;
  done: string;
  /** Shown on the pairing screen while a share waits: the text is kept until the phone is paired. */
  needsPairing: string;
};

export const shareLabelsSv: ShareLabels = {
  title: "Dela till Sidekick",
  kindLabel: "Spara som",
  kindTask: "Uppgift",
  kindJournal: "Dagens dagbok",
  kindLibrary: "Bibliotek",
  titleLabel: "Titel",
  titleRequired: "Skriv en titel.",
  sharedLabel: "Delad text",
  save: "Spara",
  saving: "Sparar…",
  cancel: "Avbryt",
  failed: "Det gick inte att spara. Texten finns kvar.",
  openTask: "Oklart om uppgiften sparades. Din text finns kvar här.",
  openJournal: queuedSv.entrySaveUnknown,
  openLibrary: "Oklart om den sparades i biblioteket. Din text finns kvar här.",
  sameAgain: "Försök igen skickar exakt samma sak, utan att det blir två.",
  retry: "Försök igen",
  close: "Stäng",
  libraryForbidden:
    "Telefonen har inte rätt att spara i biblioteket. Ge den rätten på servern med grant --scope companion:library:write. Texten finns kvar.",
  libraryOff: "Biblioteket är avstängt på servern. Texten finns kvar.",
  libraryRefused: "Servern tog inte emot den. Texten finns kvar.",
  savedTask: "Sparad som uppgift.",
  savedJournal: "Tillagd i dagens dagbok.",
  savedLibrary: "Sparad i biblioteket.",
  savedQueued: queuedSv.entrySavedOnPhone,
  done: "Klar",
  needsPairing:
    "Du delade en text till Sidekick. Koppla telefonen först, så kan du spara den.",
};

export const shareLabelsEn: ShareLabels = {
  title: "Share to Sidekick",
  kindLabel: "Save as",
  kindTask: "Task",
  kindJournal: "Today’s journal",
  kindLibrary: "Library",
  titleLabel: "Title",
  titleRequired: "Enter a title.",
  sharedLabel: "Shared text",
  save: "Save",
  saving: "Saving…",
  cancel: "Cancel",
  failed: "Couldn’t save. Your text is still here.",
  openTask: "Unclear whether the task was saved. Your text is still here.",
  openJournal: queuedEn.entrySaveUnknown,
  openLibrary:
    "Unclear whether it was saved to the library. Your text is still here.",
  sameAgain: "Try again sends exactly the same thing, without making two.",
  retry: "Try again",
  close: "Close",
  libraryForbidden:
    "This phone isn’t allowed to save to the library. Grant it on the server with grant --scope companion:library:write. Your text is still here.",
  libraryOff:
    "The library is turned off on the server. Your text is still here.",
  libraryRefused: "The server didn’t accept it. Your text is still here.",
  savedTask: "Saved as a task.",
  savedJournal: "Added to today’s journal.",
  savedLibrary: "Saved to the library.",
  savedQueued: queuedEn.entrySavedOnPhone,
  done: "Done",
  needsPairing:
    "You shared text to Sidekick. Connect the phone first, then you can save it.",
};

export function shareLabelsFor(locale: AppLocale): ShareLabels {
  return locale === "en" ? shareLabelsEn : shareLabelsSv;
}
