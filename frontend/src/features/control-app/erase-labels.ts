/**
 * The texts of deleting for good in the trash view (trash-view.tsx): "Delete permanently" on a Task row and the button
 * that empties the trash. They exist only where the host has the tool, which today is the phone; Claude has none. Swedish
 * first. A sentence ends with a full stop, a button without one. No text speaks of confirmation flags: the owner is asked
 * a plain question and answers it. The journal's record is called "anteckning" in running text (the owner's word).
 *
 * The words follow what the server does (`empty_owner_trash`, `permanently_remove`): only a Task is removed for good, a
 * Task that still has Steps or links stays, and every other record stays in the trash, where it can be restored for as
 * long as it lies there (the trash has no time limit). The button, the question and the receipt name the same set.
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
  /** The second line of a question that this phone confirms with its own lock afterwards. */
  confirmOnPhone: string;
  /** The emptying button when every record in the whole trash is a Task: then the trash is what goes. */
  emptyTrash: string;
  /**
   * The emptying button when other records stay: how many Tasks go ("Radera 2 uppgifter för gott"). `more`: the list
   * holds only the first rows read, so it says "all tasks" rather than a number that may be short.
   */
  emptyTasks: (count: number, more?: boolean) => string;
  /** The question over emptying: how many Tasks go. `more`: the list holds only the first rows read. */
  emptyQuestion: (count: number, more?: boolean) => string;
  /** After the Tasks the question names by title, when there are more than it lists ("and 3 more"). */
  emptyMoreTitles: (count: number) => string;
  /** Under the question, a sentence each: what goes, what stays (when anything does) and that it cannot be undone. */
  emptyDetail: (scope: EmptyScopeText) => string[];
  /** The receipt after emptying: how many Tasks went and how many had to stay. */
  emptyDone: (removed: number, kept: number) => string;
  emptyFailed: string;
  /** The trash changed while the question stood open: nothing was deleted, and the list is read again. */
  emptyChangedTitle: string;
  emptyChangedBody: string;
  /** The fold under that notice: which Tasks differ from the ones the question named. */
  showChange: string;
  hideChange: string;
  changeGone: (title: string) => string;
  changeAdded: (title: string) => string;
  changeEdited: (title: string) => string;
  /** A record that stays, named in the question: its title in quotes, its kind after it. */
  keptItem: (title: string, kind: string) => string;
};

/** What emptying covers, as the question says it. */
export type EmptyScopeText = {
  /** Tasks that go. */
  tasks: number;
  /** The list holds only the first rows read. */
  more: boolean;
  /** What stays: titles with their kind ("Kalle Svensson (kontakt)") when `named`, else kinds with counts. */
  kept: readonly string[];
  keptCount: number;
  named: boolean;
};

/** "a, b and c" in the locale's words. */
function joined(parts: readonly string[], and: string): string {
  if (parts.length < 2) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} ${and} ${parts[parts.length - 1]}`;
}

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
  confirmOnPhone: "Next, you verify with this phone’s screen lock.",
  emptyTrash: "Empty the trash",
  emptyTasks: (count, more = false) =>
    more
      ? "Delete all tasks permanently"
      : `Delete ${count} ${count === 1 ? "task" : "tasks"} permanently`,
  emptyQuestion: (count, more = false) =>
    `Delete ${more ? "at least " : ""}${count} ${count === 1 ? "task" : "tasks"} permanently?`,
  emptyMoreTitles: (count) => `and ${count} more`,
  emptyDetail: ({ tasks, more, kept, keptCount, named }) => [
    more
      ? "Every task in the trash is deleted permanently, except any that still have steps or links."
      : tasks === 1
        ? "The task is deleted permanently, unless it still has steps or links."
        : `${tasks === 2 ? "Both tasks are" : `The ${tasks} tasks are`} deleted permanently, except any that still have steps or links.`,
    ...(keptCount === 0
      ? []
      : named
        ? [
            `${joined(kept, "and")} ${keptCount === 1 ? "stays" : "stay"} in the trash and can be restored.`,
          ]
        : [
            `${more ? "At least " : ""}${keptCount} other ${keptCount === 1 ? "item stays" : "items stay"} in the trash and can be restored: ${kept.join(", ")}.`,
          ]),
    "This can’t be undone.",
  ],
  emptyDone: (removed, kept) =>
    `${removed} ${removed === 1 ? "task" : "tasks"} deleted permanently${kept > 0 ? ` · ${kept} kept, with steps or links` : ""}`,
  emptyFailed: "Couldn’t empty the trash.",
  emptyChangedTitle: "The contents have changed",
  emptyChangedBody:
    "Nothing was deleted. The trash changed after you checked it. The list shows it as it is now.",
  showChange: "Show the change",
  hideChange: "Hide the change",
  changeGone: (title) => `No longer in the trash: ${title}`,
  changeAdded: (title) => `New in the trash: ${title}`,
  changeEdited: (title) => `Changed since you checked: ${title}`,
  keptItem: (title, kind) => `“${title}” (${kind})`,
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
  confirmOnPhone: "Sedan bekräftar du med skärmlåset på den här telefonen.",
  emptyTrash: "Töm papperskorgen",
  emptyTasks: (count, more = false) =>
    more
      ? "Radera alla uppgifter för gott"
      : `Radera ${count} ${count === 1 ? "uppgift" : "uppgifter"} för gott`,
  emptyQuestion: (count, more = false) =>
    `Radera ${more ? "minst " : ""}${count} ${count === 1 ? "uppgift" : "uppgifter"} för gott?`,
  emptyMoreTitles: (count) => `och ${count} till`,
  emptyDetail: ({ tasks, more, kept, keptCount, named }) => [
    more
      ? "Alla uppgifter i papperskorgen tas bort permanent, utom de som har steg eller länkar kvar."
      : tasks === 1
        ? "Uppgiften tas bort permanent, om den inte har steg eller länkar kvar."
        : `${tasks === 2 ? "Båda uppgifterna" : `De ${tasks} uppgifterna`} tas bort permanent, utom de som har steg eller länkar kvar.`,
    ...(keptCount === 0
      ? []
      : named
        ? [
            `${joined(kept, "och")} ligger kvar i papperskorgen och kan återställas.`,
          ]
        : [
            `${more ? "Minst " : ""}${keptCount} ${keptCount === 1 ? "annan post ligger" : "andra poster ligger"} kvar i papperskorgen och kan återställas: ${kept.join(", ")}.`,
          ]),
    "Det går inte att ångra.",
  ],
  emptyDone: (removed, kept) =>
    `${removed} ${removed === 1 ? "uppgift raderad" : "uppgifter raderade"} för gott${kept > 0 ? ` · ${kept} kvar med steg eller länkar` : ""}`,
  emptyFailed: "Det gick inte att tömma papperskorgen.",
  emptyChangedTitle: "Innehållet har ändrats",
  emptyChangedBody:
    "Inget raderades. Papperskorgen ändrades efter att du granskade den. Listan visar den som den är nu.",
  showChange: "Visa ändringen",
  hideChange: "Dölj ändringen",
  changeGone: (title) => `Inte längre i papperskorgen: ${title}`,
  changeAdded: (title) => `Ny i papperskorgen: ${title}`,
  changeEdited: (title) => `Ändrad sedan du granskade: ${title}`,
  keptItem: (title, kind) => `”${title}” (${kind})`,
};
