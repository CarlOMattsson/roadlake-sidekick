/**
 * The texts of deleting for good in the trash view (trash-view.tsx): "Delete permanently" on a Task row and "Empty the
 * trash". They exist only where the host has the tool, which today is the phone; Claude has none. Swedish first. A
 * sentence ends with a full stop, a button without one. No text speaks of confirmation flags: the owner is asked a
 * plain question and answers it. The journal's record is called "anteckning" in running text (the owner's word).
 */
export type EraseLabels = {
  erase: string;
  eraseLabel: (title: string) => string;
  /** The question over one Task. It names the kind; the Task's own title stands under it. */
  eraseQuestion: string;
  /** What the removal costs, under the Task's title. */
  eraseDetail: string;
  eraseYes: string;
  eraseNo: string;
  erasing: string;
  /** The receipt after a task was deleted for good ("Deleted permanently: Pitch", see `receiptText`). */
  erased: string;
  /** A 409: the Task has Steps or links left, or its version moved on. */
  eraseConflict: string;
  eraseForbidden: string;
  eraseFailed: string;
  /** On the row of a record the server cannot remove for good: why there is no "Delete permanently". */
  restoreOnly: string;
  /** The second line of a question that the phone confirms with its own lock afterwards. */
  confirmOnPhone: string;
  emptyTrash: string;
  /** The question over the whole trash: how many Tasks go. `more`: the list holds only the first rows read. */
  emptyQuestion: (count: number, more?: boolean) => string;
  /**
   * What stays and the one exception, under the question. `kept` are the other records by kind ("Kontakt (1)"),
   * `keptCount` how many they are in all.
   */
  emptyDetail: (
    kept: readonly string[],
    keptCount: number,
    more?: boolean,
  ) => string;
  /** The status line after emptying: what went and what had to stay. */
  emptyDone: (removed: number, kept: number) => string;
  emptyFailed: string;
};

export const eraseEn: EraseLabels = {
  erase: "Delete permanently",
  eraseLabel: (title) => `Delete ${title} permanently`,
  eraseQuestion: "Delete the task permanently?",
  eraseDetail: "It can’t be restored afterwards.",
  eraseYes: "Delete permanently",
  eraseNo: "Cancel",
  erasing: "Deleting…",
  erased: "Deleted permanently",
  eraseConflict:
    "Can’t delete: the task still has steps or links, or it was changed. Remove them in Claude.",
  eraseForbidden: "You don’t have permission to delete this.",
  eraseFailed: "Couldn’t delete.",
  restoreOnly: "Can only be restored",
  confirmOnPhone: "Your phone asks you to verify in the next step.",
  emptyTrash: "Empty the trash",
  emptyQuestion: (count, more = false) =>
    `Delete ${more ? "at least " : ""}${count} ${count === 1 ? "task" : "tasks"} permanently?`,
  emptyDetail: (kept, keptCount, more = false) =>
    `${
      keptCount > 0
        ? `${more ? "At least " : ""}${keptCount} other ${keptCount === 1 ? "item stays" : "items stay"}: ${kept.join(", ")}. `
        : ""
    }Tasks that still have steps or links stay too. This can’t be undone.`,
  emptyDone: (removed, kept) =>
    `${removed} deleted${kept > 0 ? `, ${kept} couldn’t be deleted` : ""}`,
  emptyFailed: "Couldn’t empty the trash.",
};

export const eraseSv: EraseLabels = {
  erase: "Radera för gott",
  eraseLabel: (title) => `Radera ${title} för gott`,
  eraseQuestion: "Radera uppgiften för gott?",
  eraseDetail: "Den kan inte återställas efteråt.",
  eraseYes: "Radera för gott",
  eraseNo: "Avbryt",
  erasing: "Raderar…",
  erased: "Raderad för gott",
  eraseConflict:
    "Kan inte raderas: uppgiften har steg eller länkar kvar, eller ändrades. Ta bort dem i Claude.",
  eraseForbidden: "Du saknar behörighet att radera den.",
  eraseFailed: "Det gick inte att radera.",
  restoreOnly: "Kan bara återställas",
  confirmOnPhone: "Telefonen ber dig bekräfta i nästa steg.",
  emptyTrash: "Töm papperskorgen",
  emptyQuestion: (count, more = false) =>
    `Radera ${more ? "minst " : ""}${count} ${count === 1 ? "uppgift" : "uppgifter"} för gott?`,
  emptyDetail: (kept, keptCount, more = false) =>
    `${
      keptCount > 0
        ? `Kvar blir ${more ? "minst " : ""}${keptCount} ${keptCount === 1 ? "post" : "poster"}: ${kept.join(", ")}. `
        : ""
    }Uppgifter som fortfarande har steg eller länkar blir också kvar. Det går inte att ångra.`,
  emptyDone: (removed, kept) =>
    `${removed} ${removed === 1 ? "raderad" : "raderade"}${kept > 0 ? `, ${kept} kunde inte raderas` : ""}`,
  emptyFailed: "Det gick inte att tömma papperskorgen.",
};
