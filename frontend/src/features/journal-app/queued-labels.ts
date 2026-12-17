/**
 * What the journal says of a write that waits in the phone's outbox, spread into journalEn and journalSv (label-parts.ts):
 * the mark on its row, and the receipt of a new entry saved without a network (it waits on the phone, encrypted, until
 * the outbox sends it). The same words as the phone's own share sheet and queue card.
 */
export const queuedEn = {
  queued: "Waiting for a network",
  entrySavedOnPhone: "Saved on the phone. It is sent when there is a network.",
};
export const queuedSv: typeof queuedEn = {
  queued: "Väntar på nätet",
  entrySavedOnPhone: "Sparad på telefonen. Den skickas när nätet finns.",
};
