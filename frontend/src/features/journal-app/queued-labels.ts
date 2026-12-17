/**
 * What the journal says of a write that waits in the phone's outbox, spread into journalEn and journalSv (label-parts.ts):
 * the mark on its row, and the receipt of a new entry saved without a network (it waits on the phone, encrypted, until
 * the outbox sends it). The same words as the phone's own share sheet and queue card.
 */
export const queuedEn = {
  queued: "Waiting for a network",
  entrySavedOnPhone: "Saved on the phone · waiting for a network",
  /** Under `entrySavedOnPhone` in an entry opened while it waits on the phone: it is read in full, changed once sent. */
  entryChangeOnceSent: "You can change it once it has been sent.",
  /** A new entry begun and not saved, offered again on the day view. */
  continueWriting: "Continue writing",
  continueWritingName: (title: string, day: string) =>
    `Continue writing: ${title}, ${day}`,
  /** Leaving a new entry with text in it: the text is kept for later, or discarded. */
  draftKeepAsk: "Keep the draft for later?",
  draftKeep: "Keep draft",
  /** The entry's ⋯ names where the entry is kept and whether memory reads it, under this heading. */
  entryInfo: "About this entry",
  entryStoredOnServer: "Saved on your Sidekick server",
  entryStoredOnPhone: "Saved on this phone · waiting for a network connection",
  entryMemoryUsed: "Sidekick’s memory: used as a source",
  entryMemoryNotUsed: "Sidekick’s memory: not used as a source",
  /** A save sent with no answer back: whether it was made is not known until Check status has read the day. */
  entrySaveUnknown:
    "Couldn’t confirm whether the entry was saved. Your text is still here.",
  entryCheckFailed: "Couldn’t check right now. Your text is still here.",
  /** The check found the save still being handled: Check status asks again. */
  entryStillSaving: "Still saving … Your text is still here.",
  checkStatus: "Check status",
  checkingStatus: "Checking…",
};
export const queuedSv: typeof queuedEn = {
  queued: "Väntar på nätet",
  entrySavedOnPhone: "Sparad på telefonen · väntar på nät",
  entryChangeOnceSent: "Du kan ändra den när den har skickats.",
  continueWriting: "Fortsätt skriva",
  continueWritingName: (title: string, day: string) =>
    `Fortsätt skriva: ${title}, ${day}`,
  draftKeepAsk: "Behålla utkastet till senare?",
  draftKeep: "Behåll utkast",
  entryInfo: "Information om anteckningen",
  entryStoredOnServer: "Sparad på din Sidekick-server",
  entryStoredOnPhone: "Sparad på den här telefonen · väntar på nätanslutning",
  entryMemoryUsed: "Sidekicks minne: används som källa",
  entryMemoryNotUsed: "Sidekicks minne: används inte som källa",
  entrySaveUnknown:
    "Det gick inte att kontrollera om anteckningen sparades. Din text finns kvar här.",
  entryCheckFailed:
    "Det gick inte att kontrollera just nu. Din text finns kvar här.",
  entryStillSaving: "Sparas fortfarande … Din text finns kvar här.",
  checkStatus: "Kontrollera status",
  checkingStatus: "Kontrollerar…",
};
