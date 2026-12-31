/**
 * Words of a Task that changed while its owner had it open: the notice after a refused write, what changed, and the
 * choice between the owner's text and the saved one in the editor. Swedish and English key sets stay identical (the
 * type holds them together).
 */
export const changedLabelsSv = {
  title: "Uppgiften ändrades under tiden",
  /** Under the title when the editor's save was refused: the editor is right below. */
  editBody: "Det du skrev är inte sparat, men det finns kvar här under.",
  /** Under the title when a button's change was refused (Klar, status, date, the trash). */
  writeBody: "Ditt val sparades inte. Här är uppgiften som den ser ut nu.",
  /** One line per changed field, in the order the view shows them. */
  changed: {
    title: (value: string) => `Ny titel: ”${value}”`,
    status: (now: string, was: string) => `Status: ${now} (var ${was})`,
    due: (now: string, was: string | null) =>
      was === null ? `Nytt datum: ${now}` : `Nytt datum: ${now} (var ${was})`,
    dueGone: (was: string) => `Datumet är borttaget (var ${was})`,
    description: "Beskrivningen är ändrad",
    place: "Platsen är ändrad",
    placeNamed: (name: string) => `Ny plats: ${name}`,
    recurrence: "Upprepningen är ändrad",
    priority: (now: string, was: string) => `Prioritet: ${now} (var ${was})`,
    flexible: (now: string, was: string) => `Kan flyttas: ${now} (var ${was})`,
    waiting: "Väntar på är ändrat",
    tags: "Taggarna är ändrade",
  },
  steps: {
    added: (title: string) => `Nytt steg: ${title}`,
    removed: (title: string) => `Borttaget steg: ${title}`,
    done: (title: string) => `Klart steg: ${title}`,
    changed: (title: string) => `Ändrat steg: ${title}`,
    more: (count: number) =>
      count === 1 ? "Ett steg till är ändrat" : `${count} steg till är ändrade`,
  },
  /**
   * Under a field both the owner and someone else changed: what is saved ("" when it is empty), that the owner's own
   * replaces it, and the button that takes the saved one.
   */
  saved: {
    title: {
      now: (value: string) => `Sparad titel: ”${value}”.`,
      replaces: "Din titel ersätter den när du sparar.",
      use: "Använd den sparade titeln",
    },
    description: {
      now: (value: string) =>
        value
          ? `Sparad beskrivning: ”${value}”.`
          : "Den sparade beskrivningen är tom.",
      replaces: "Din text ersätter den när du sparar.",
      use: "Använd den sparade beskrivningen",
    },
    priority: {
      now: (value: string) => `Sparad prioritet: ${value}.`,
      replaces: "Ditt val ersätter den när du sparar.",
      use: "Använd den sparade prioriteten",
    },
    flexible: {
      now: (value: string) => `Sparat om den kan flyttas: ${value}.`,
      replaces: "Ditt val ersätter det när du sparar.",
      use: "Använd det sparade svaret",
    },
    due: {
      now: (value: string) =>
        value ? `Sparat datum: ${value}.` : "Uppgiften är sparad utan datum.",
      replaces: "Ditt val ersätter det när du sparar.",
      use: "Använd det som är sparat",
    },
    waiting: {
      now: (value: string) =>
        value ? `Sparat: ${value}.` : "Uppgiften är sparad utan väntan.",
      replaces: "Ditt val ersätter det när du sparar.",
      use: "Använd den sparade väntan",
    },
  },
};
export type ChangedLabels = typeof changedLabelsSv;

export const changedLabelsEn: ChangedLabels = {
  title: "This task changed in the meantime",
  editBody: "What you wrote isn’t saved yet, but it’s still here below.",
  writeBody: "Your change wasn’t saved. This is how the task looks now.",
  changed: {
    title: (value) => `New title: “${value}”`,
    status: (now, was) => `Status: ${now} (was ${was})`,
    due: (now, was) =>
      was === null ? `New date: ${now}` : `New date: ${now} (was ${was})`,
    dueGone: (was) => `Date removed (was ${was})`,
    description: "Description changed",
    place: "Filed somewhere else",
    placeNamed: (name) => `Now filed under ${name}`,
    recurrence: "Repeat settings changed",
    priority: (now, was) => `Priority: ${now} (was ${was})`,
    flexible: (now, was) => `Can be moved: ${now} (was ${was})`,
    waiting: "Waiting on changed",
    tags: "Tags changed",
  },
  steps: {
    added: (title) => `New step: ${title}`,
    removed: (title) => `Step removed: ${title}`,
    done: (title) => `Step done: ${title}`,
    changed: (title) => `Step changed: ${title}`,
    more: (count) =>
      count === 1 ? "One more step changed" : `${count} more steps changed`,
  },
  saved: {
    title: {
      now: (value) => `Saved title: “${value}”.`,
      replaces: "Your title replaces it when you save.",
      use: "Use the saved title",
    },
    description: {
      now: (value) =>
        value
          ? `Saved description: “${value}”.`
          : "The saved description is empty.",
      replaces: "Your text replaces it when you save.",
      use: "Use the saved description",
    },
    priority: {
      now: (value) => `Saved priority: ${value}.`,
      replaces: "Your choice replaces it when you save.",
      use: "Use the saved priority",
    },
    flexible: {
      now: (value) => `Saved, can be moved: ${value}.`,
      replaces: "Your choice replaces it when you save.",
      use: "Use the saved answer",
    },
    due: {
      now: (value) =>
        value ? `Saved date: ${value}.` : "The task is saved without a date.",
      replaces: "Your choice replaces it when you save.",
      use: "Use what’s saved",
    },
    waiting: {
      now: (value) =>
        value ? `Saved: ${value}.` : "The task is saved as not waiting.",
      replaces: "Your choice replaces it when you save.",
      use: "Use the saved wait",
    },
  },
};

/** The words for a work locale: Swedish for "sv-SE", English otherwise. */
export function changedLabelsFor(dateLocale: string): ChangedLabels {
  return dateLocale.toLowerCase().startsWith("sv")
    ? changedLabelsSv
    : changedLabelsEn;
}
