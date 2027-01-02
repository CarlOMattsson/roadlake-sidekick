import { queuedEn, queuedSv } from "@/features/journal-app/queued-labels";
import type { AppLocale } from "@/features/mcp-apps/app-locale";

/**
 * The texts of the share sheet (share-sheet.tsx, share-pictures.tsx): what appears when another app shares text, a link
 * or pictures to Sidekick. The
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
  /** The same form over a collected notification (notice-task-sheet.tsx): its heading. */
  noticeTitle: string;
  /** The switch that takes the notification's text along; off until pressed. */
  noticeInclude: string;
  /** The name of the field that then holds it. */
  noticeContextLabel: string;
  /** The first line of the note, over the text taken along. */
  noticeMarker: string;
  /** The note when no text is taken along. */
  noticeMadeNote: string;
  /** Under the switch: what the note will say. */
  noticeNoteSays: (line: string) => string;
  /** Shown on the pairing screen while a share waits: the text is kept until the phone is paired. */
  needsPairing: string;
  /** The same while pictures wait. */
  needsPairingPictures: string;
  /** Over the previews: how many pictures were shared and where they go. */
  picturesIntro: (count: number) => string;
  /** A preview's name, by its place. */
  pictureName: (place: number) => string;
  picturesPreparing: string;
  /** More were shared than are taken at once. */
  picturesLeft: (count: number) => string;
  picturesUnreadable: (count: number) => string;
  /** More than 120 megapixels. */
  picturesTooLarge: (count: number) => string;
  /** The server refused these for good; the others were added. */
  picturesRefused: (count: number) => string;
  /** The day holds as many photos as it can; these were not added. */
  picturesDayFull: (left: number) => string;
  picturesAdd: string;
  picturesAdding: (place: number, total: number) => string;
  picturesAdded: (count: number) => string;
  /** Followed by the reason; `retry` sends what is left. */
  picturesFailed: (added: number, total: number) => string;
  /** The journal is off, or the phone may not write to it. */
  picturesUnavailable: string;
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
  noticeTitle: "Skapa uppgift",
  noticeInclude: "Ta med text från aviseringen",
  noticeContextLabel: "Text från aviseringen",
  noticeMarker: "Från en avisering:",
  noticeMadeNote: "Uppgiften skapades från en avisering.",
  noticeNoteSays: (line) => `Anteckningen får raden ”${line}”`,
  needsPairing:
    "Du delade en text till Sidekick. Koppla telefonen först, så kan du spara den.",
  needsPairingPictures:
    "Du delade foton till Sidekick. Koppla telefonen först, så kan du lägga till dem.",
  picturesIntro: (count) =>
    count === 1
      ? "1 foto till dagens dagbok."
      : `${count} foton till dagens dagbok.`,
  pictureName: (place) => `Foto ${place}`,
  picturesPreparing: "Förbereder fotona…",
  picturesLeft: (count) => `Högst 10 åt gången. ${count} till tas inte med.`,
  picturesUnreadable: (count) =>
    count === 1
      ? "1 foto gick inte att läsa och tas inte med."
      : `${count} foton gick inte att läsa och tas inte med.`,
  picturesAdd: "Lägg till i dagboken",
  picturesAdding: (place, total) => `Lägger till ${place} av ${total}…`,
  picturesTooLarge: (count) =>
    count === 1
      ? "1 foto är för stort (över 120 megapixel) och tas inte med."
      : `${count} foton är för stora (över 120 megapixel) och tas inte med.`,
  picturesRefused: (count) =>
    count === 1
      ? "1 foto togs inte emot av servern och hoppades över."
      : `${count} foton togs inte emot av servern och hoppades över.`,
  picturesDayFull: (left) =>
    left === 1
      ? "Dagen har så många foton den rymmer. 1 lades inte till."
      : `Dagen har så många foton den rymmer. ${left} lades inte till.`,
  picturesAdded: (count) =>
    count === 0
      ? "Inga foton lades till."
      : count === 1
        ? "1 foto tillagt i dagens dagbok."
        : `${count} foton tillagda i dagens dagbok.`,
  picturesFailed: (added, total) =>
    `${added} av ${total} tillagda. Försök igen skickar resten, utan att något blir dubbelt.`,
  picturesUnavailable:
    "Telefonen kan inte lägga till foton: dagboken är avstängd eller så saknar telefonen rätten. Inget har skickats.",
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
  noticeTitle: "Create task",
  noticeInclude: "Include text from the notification",
  noticeContextLabel: "Text from the notification",
  noticeMarker: "From a notification:",
  noticeMadeNote: "The task was created from a notification.",
  noticeNoteSays: (line) => `The note gets the line “${line}”`,
  needsPairing:
    "You shared text to Sidekick. Connect the phone first, then you can save it.",
  needsPairingPictures:
    "You shared photos to Sidekick. Connect the phone first, then you can add them.",
  picturesIntro: (count) =>
    count === 1
      ? "1 photo for today’s journal."
      : `${count} photos for today’s journal.`,
  pictureName: (place) => `Photo ${place}`,
  picturesPreparing: "Preparing the photos…",
  picturesLeft: (count) => `At most 10 at a time. ${count} more are left out.`,
  picturesUnreadable: (count) =>
    count === 1
      ? "1 photo couldn’t be read and is left out."
      : `${count} photos couldn’t be read and are left out.`,
  picturesAdd: "Add to the journal",
  picturesAdding: (place, total) => `Adding ${place} of ${total}…`,
  picturesTooLarge: (count) =>
    count === 1
      ? "1 photo is too large (over 120 megapixels) and is left out."
      : `${count} photos are too large (over 120 megapixels) and are left out.`,
  picturesRefused: (count) =>
    count === 1
      ? "The server refused 1 photo, which was passed over."
      : `The server refused ${count} photos, which were passed over.`,
  picturesDayFull: (left) =>
    left === 1
      ? "The day holds as many photos as it can. 1 was not added."
      : `The day holds as many photos as it can. ${left} were not added.`,
  picturesAdded: (count) =>
    count === 0
      ? "No photos were added."
      : count === 1
        ? "1 photo added to today’s journal."
        : `${count} photos added to today’s journal.`,
  picturesFailed: (added, total) =>
    `${added} of ${total} added. Try again sends the rest, without making any twice.`,
  picturesUnavailable:
    "This phone can’t add photos: the journal is turned off or the phone lacks the right. Nothing was sent.",
};

export function shareLabelsFor(locale: AppLocale): ShareLabels {
  return locale === "en" ? shareLabelsEn : shareLabelsSv;
}
