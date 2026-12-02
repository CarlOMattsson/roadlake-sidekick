/**
 * Texts of the priorities card (sv and en with equal keys; Swedish first, design §6.1). The titles and notes are the
 * owner's or Claude's own words and are shown as data, never as words of this file. Receipts have no full stop.
 */
import type { PriorityLinkKind, PriorityTier } from "./model";

const prioritiesSv = {
  dateLocale: "sv-SE",
  title: "Prioriteringar",
  /** The head's second line: when the owner last changed or confirmed the board. */
  reviewed: (date: string) => `Senast sedd ${date}`,
  tiers: {
    top: "Viktigast",
    important: "Viktigt",
    not_now: "Inte nu",
  } satisfies Record<PriorityTier, string>,
  /** At a full tier's heading; the sentence says the rest. */
  full: "3 av 3",
  fullHint: "Tre av tre. Flytta eller ta bort en för att ge plats.",
  fullRefused: (tier: string) =>
    `${tier} har redan tre. Flytta eller ta bort en för att ge plats.`,
  add: "Lägg till",
  addTo: (tier: string) => `Lägg till i ${tier}`,
  addPlaceholder: "Till exempel Mer tid utomhus",
  close: "Stäng",
  moreActions: "Fler val för Prioriteringar",
  rowMenu: (title: string) => `Fler val för ${title}`,
  closeMenu: "Stäng menyn",
  edit: "Ändra",
  editEntry: (title: string) => `Ändra ${title}`,
  moveUp: "Flytta upp",
  moveDown: "Flytta ned",
  moveTo: (tier: string) => `Flytta till ${tier}`,
  remove: "Ta bort",
  titleField: "Prioritering",
  noteField: "Vad det betyder",
  noteHint: "Valfritt. Varför, eller vad det betyder i praktiken.",
  save: "Spara",
  saving: "Sparar…",
  cancel: "Avbryt",
  confirm: "Stämmer fortfarande",
  confirmed: "Prioriteringarna stämmer fortfarande",
  history: "Tidigare",
  historyEmpty: "Inget har tagits bort eller flyttats än.",
  historyFailed: "Kunde inte läsa det tidigare",
  restore: "Lägg tillbaka",
  restoreEntry: (title: string) => `Lägg tillbaka ${title}`,
  restored: (title: string) => `Tillbaka: ${title}`,
  refresh: "Uppdatera",
  removed: (title: string) => `Borttagen: ${title}`,
  undo: "Ångra",
  /** Said politely after a move or a reorder, since the row itself goes elsewhere. */
  movedTo: (title: string, tier: string) => `${title} står nu under ${tier}`,
  movedPlace: (title: string, position: number) =>
    `${title} står nu på plats ${position}`,
  conflict: "Prioriteringarna ändrades någon annanstans",
  conflictBody:
    "Så här ser de ut nu. Gör ändringen igen om den fortfarande behövs.",
  writeFailed: "Det gick inte att spara. Försök igen.",
  retry: "Försök igen",
  empty: "Inga prioriteringar än",
  emptyHint:
    "Tre som är viktigast, tre som är viktiga och tre som får vänta. Tomma platser är okej.",
  emptyAsk: "Hjälp mig sätta mina prioriteringar",
  linkKinds: {
    domain: "Område",
    project: "Projekt",
    process: "Process",
    contact: "Kontakt",
    task: "Uppgift",
  } satisfies Record<PriorityLinkKind, string>,
  /** After a link whose record lies in the trash: the link stays until the owner removes it. */
  trashed: "i papperskorgen",
  /** The server refused a write for a reason of its own; the board is read again. */
  contactNotInNotNow:
    "En person kan inte kopplas under Inte nu. Ta bort kopplingen först, eller välj en annan nivå.",
  linkNotFound:
    "Det som var kopplat finns inte längre. Prioriteringarna är inlästa på nytt.",
  linkNamed: (kind: string, title: string) => `${kind}: ${title}`,
  /**
   * The inline row's chip, which opens what the entry is read as: the assumptions to confirm first, else the kind of
   * its first confirmed link, else that Claude has a reading of it.
   */
  assumed: (count: number) =>
    count === 1 ? "Antagande" : `${count} antaganden`,
  moreLinks: (kind: string, more: number) => `${kind} +${more}`,
  reading: "Tolkning",
  showDetail: (title: string) => `Vad ${title} syftar på`,
  /** An unverified link: a muted word after it, then one tap to confirm it or remove it. */
  assumption: "stämmer det?",
  verify: "Stämmer",
  verifyLink: (name: string) => `Stämmer: ${name}`,
  removeLink: (name: string) => `Ta bort kopplingen ${name}`,
  verified: (name: string) => `Bekräftad: ${name}`,
  linkRemoved: (name: string) => `Kopplingen borttagen: ${name}`,
  /** Links set while adding or editing: chips with ×, "+ Koppla" while there is room, and the search sheet. */
  links: "Kopplingar",
  link: "Koppla",
  linkTo: (title: string) => `Koppla ${title}`,
  linkSheet: "Koppla till",
  linkSearch: "Sök område, projekt, process, kontakt eller uppgift",
  linkSearchNoContact: "Sök område, projekt, process eller uppgift",
  linkSearchHint: "Skriv minst två tecken.",
  linkSearching: "Söker…",
  linkNoMatches: (query: string) => `Inget som matchar ”${query}”.`,
  linkCurrent: "Kopplad",
  linksFull: "Tre kopplingar är max.",
  unlink: (name: string) => `Ta bort ${name}`,
  /** Said in the sheet under Inte nu, before the owner can pick a person the server would refuse. */
  noContactHere: "Under Inte nu kan en person inte kopplas.",
  /** In ⋯, on "Flytta till Inte nu" for an entry that links a person. */
  hasContact: "har en person",
  /** The add flow opened from a record elsewhere ("Gör till prioritering"): the tier to add it to, then the field. */
  newEntry: "Ny prioritering",
  newEntryTier: "Lägg till i",
  newEntryNoRoom:
    "Alla nivåer som kan ta den här är fulla. Flytta eller ta bort en för att ge plats.",
  added: (title: string, tier: string) => `Tillagd under ${tier}: ${title}`,
};

export type PrioritiesLabels = typeof prioritiesSv;

const prioritiesEn: PrioritiesLabels = {
  dateLocale: "en-GB",
  title: "Priorities",
  reviewed: (date) => `Last reviewed ${date}`,
  tiers: {
    top: "Top",
    important: "Important",
    not_now: "Not now",
  },
  full: "3 of 3",
  fullHint: "Three of three. Move or remove one to make room.",
  fullRefused: (tier) =>
    `${tier} already has three. Move or remove one to make room.`,
  add: "Add",
  addTo: (tier) => `Add to ${tier}`,
  addPlaceholder: "For example More time outdoors",
  close: "Close",
  moreActions: "More actions for Priorities",
  rowMenu: (title) => `More actions for ${title}`,
  closeMenu: "Close menu",
  edit: "Edit",
  editEntry: (title) => `Edit ${title}`,
  moveUp: "Move up",
  moveDown: "Move down",
  moveTo: (tier) => `Move to ${tier}`,
  remove: "Remove",
  titleField: "Priority",
  noteField: "What it means",
  noteHint: "Optional. Why, or what it means in practice.",
  save: "Save",
  saving: "Saving…",
  cancel: "Cancel",
  confirm: "Still right",
  confirmed: "Your priorities are still right",
  history: "Earlier",
  historyEmpty: "Nothing has been removed or moved yet.",
  historyFailed: "Could not read the earlier ones",
  restore: "Put back",
  restoreEntry: (title) => `Put back ${title}`,
  restored: (title) => `Back: ${title}`,
  refresh: "Refresh",
  removed: (title) => `Removed: ${title}`,
  undo: "Undo",
  movedTo: (title, tier) => `${title} is now under ${tier}`,
  movedPlace: (title, position) => `${title} is now in place ${position}`,
  conflict: "Your priorities changed somewhere else",
  conflictBody:
    "This is how they look now. Make the change again if it is still needed.",
  writeFailed: "Could not save. Try again.",
  retry: "Try again",
  empty: "No priorities yet",
  emptyHint:
    "Three that matter most, three that matter, and three that can wait. Empty places are fine.",
  emptyAsk: "Help me set my priorities",
  linkKinds: {
    domain: "Area",
    project: "Project",
    process: "Process",
    contact: "Contact",
    task: "Task",
  },
  trashed: "in the trash",
  contactNotInNotNow:
    "A person cannot be linked under Not now. Remove the link first, or choose another tier.",
  linkNotFound:
    "What was linked is no longer there. Your priorities have been read again.",
  linkNamed: (kind, title) => `${kind}: ${title}`,
  assumed: (count) => (count === 1 ? "Assumed" : `${count} assumed`),
  moreLinks: (kind, more) => `${kind} +${more}`,
  reading: "Reading",
  showDetail: (title) => `What ${title} refers to`,
  assumption: "is that right?",
  verify: "Correct",
  verifyLink: (name) => `Correct: ${name}`,
  removeLink: (name) => `Remove the link ${name}`,
  verified: (name) => `Confirmed: ${name}`,
  linkRemoved: (name) => `Link removed: ${name}`,
  links: "Links",
  link: "Link",
  linkTo: (title) => `Link ${title}`,
  linkSheet: "Link to",
  linkSearch: "Search area, project, process, contact or task",
  linkSearchNoContact: "Search area, project, process or task",
  linkSearchHint: "Type at least two characters.",
  linkSearching: "Searching…",
  linkNoMatches: (query) => `Nothing matches “${query}”.`,
  linkCurrent: "Linked",
  linksFull: "Three links is the most.",
  unlink: (name) => `Remove ${name}`,
  noContactHere: "A person cannot be linked under Not now.",
  hasContact: "links a person",
  newEntry: "New priority",
  newEntryTier: "Add to",
  newEntryNoRoom:
    "Every tier that can take this is full. Move or remove one to make room.",
  added: (title, tier) => `Added under ${tier}: ${title}`,
};

export function prioritiesLabelsFor(locale: string): PrioritiesLabels {
  return locale.startsWith("en") ? prioritiesEn : prioritiesSv;
}

/** Both languages, for the locale parity test. */
export const PRIORITIES_LABELS = {
  sv: prioritiesSv,
  en: prioritiesEn,
} as const;
