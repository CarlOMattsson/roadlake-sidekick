import { doneStepsEn, doneStepsSv } from "./done-steps-labels";
import { moveAllEn, moveAllSv } from "./move-all-labels";

export const workEn = {
  title: "Work",
  back: "Back",
  empty: "No task or contact to show.",
  hierarchy: "Projects",
  hierarchyEmpty: "No areas, processes, or projects yet.",
  hierarchyTruncated: "There are more items than shown.",
  hierarchyMore: (count: number) => `+${count}`,
  hierarchyMoreLabel: (count: number) => `${count} more`,
  progressOf: (done: number, total: number) => `${done} of ${total} done`,
  task: "Task",
  contact: "Contact",
  status: "Status",
  taskStatus: {
    todo: "To do",
    in_progress: "In progress",
    blocked: "Blocked",
    completed: "Done",
  },
  due: "Due",
  /** The Task's due date as a label (screen readers, editors). The detail line itself shows the date and how far off it is. */
  dueDate: "Due",
  /** The compact button beside the due line that opens the date choices. */
  changeDue: "Change date",
  /** The same button when the Task has no due date. */
  addDue: "Add date",
  /** The Task detail's button in place of "Mark done" when the Task is done. */
  reopenTask: "Reopen",
  ...moveAllEn,
  ...doneStepsEn,
  priority: "Priority",
  priorityLevel: {
    low: "Low",
    normal: "Normal",
    high: "High",
    urgent: "Urgent",
  },
  /** Whether the Task may move to another day: the field, its choices, and what the answer is used for. */
  flexible: "Can be moved",
  flexibleChoice: { yes: "Yes", no: "No", unknown: "Don’t know" },
  flexibleHint:
    "Only tasks with Yes are suggested for another day, and only on a day when you’ve chosen a calmer pace.",
  contacts: "Contacts",
  noContacts: "No contacts linked to this task.",
  contactsForbidden: "You don’t have access to contacts.",
  tasks: "Tasks",
  noTasks: "No tasks linked to this contact.",
  journalEntries: "Journal entries",
  journalUnavailable: "The journal isn’t available to this connection",
  more: "Show more",
  loading: "Loading…",
  failed: "Couldn’t load this. Try again.",
  retry: "Try again",
  queued: "Waiting…",
  /** A tick kept on the phone until it has a network (the widget's too). */
  sending: "Sending…",
  /** Over an agenda read from the phone's offline copy, with when it was last fetched. */
  offlineCopy: (time: string) => `No connection · last fetched ${time}`,
  steps: "Steps",
  stepsForbidden: "You don’t have access to steps.",
  stepSaveFailed: "Couldn’t update the step.",
  stepsShowMore: "Show more steps",
  stepsReadMoreFailed: "Couldn’t load more steps.",
  noSteps: "No steps yet.",
  invalidChange: "That change wasn’t accepted. Check the values.",
  dueIncomplete: "Enter a full date.",
  dateIncomplete: "Enter a full date.",
  edit: "Edit",
  markDone: "Mark as done",
  save: "Save",
  cancel: "Cancel",
  saved: "Saved",
  titleLabel: "Title",
  titleRequired: "Enter a title.",
  titleTooLong: "The title can be up to 200 characters.",
  clearDue: "Clear due date",
  /** The date shortcuts above the due date field of the Task editor. */
  dueShortcuts: "Date shortcuts",
  dueToday: "Today",
  dueTomorrow: "Tomorrow",
  dueNextWeek: "Next week",
  dueNone: "No date",
  /** The optional time of day beside the due date, in the Task editor and the date choices. */
  dueTime: "Time",
  /** Takes the time of day off a due date (the date stays, as a bare date). */
  removeDueTime: "Remove time",
  /** Under a due date that has a time: the Task reminds at that time. */
  remindsAtTime: "Reminds at that time",
  dueTimeIncomplete: "Enter a full time.",
  /** Expands and collapses the Task description in the Task view. */
  descriptionMore: "Show more",
  descriptionLess: "Show less",
  conflict:
    "This task was changed elsewhere. Refresh to see the latest version.",
  reload: "Refresh",
  forbiddenWrite: "You don’t have permission to change this.",
  saveFailed: "Couldn’t save.",
  project: "Project",
  projectStatus: {
    active: "Active",
    paused: "Paused",
    completed: "Completed",
  },
  projectConflict:
    "This project was changed elsewhere. Refresh to see the latest version.",
  description: "Description",
  descriptionTooLong: "The description can be up to 10,000 characters.",
  startDate: "Start date",
  targetDate: "Target date",
  clearStartDate: "Clear start date",
  clearTargetDate: "Clear target date",
  noProjectTasks: "No tasks in this project.",
  tasksForbidden: "You don’t have access to this project’s tasks.",
  newTask: "New task",
  newTaskTitle: "Task name",
  newTaskDue: "Due date",
  createTask: "Create task",
  taskCreated: "Task created.",
  taskCreateFailed: "Couldn’t create the task.",
  createConflict:
    "Something was changed elsewhere. Check the list and try again.",
  stepTitle: "Step name",
  /** The example shown in the empty new-step field. */
  stepPlaceholder: "New step, e.g. call Anna",
  /** The accessible name of × in the empty new-step field. */
  closeStepField: "Close",
  addStep: "Add step",
  stepAdded: "Step added.",
  stepsProgress: (done: number, total: number) =>
    `Steps · ${done} of ${total} done`,
  /** A Project's Task progress in its row on a Contact, e.g. "3 of 5 done". */
  tasksProgress: (done: number, total: number) => `${done} of ${total} done`,
  /** The meta line of a Step just checked or unchecked, beside its Undo. */
  stepDone: "Done",
  stepReopened: "Reopened",
  /** A Claude Step the owner ticked: they did it themselves, and Claude won't. Its receipt and meta line. */
  stepDoneByYou: "Done by you",
  /** Under a Steps list with an open Claude Step: what ticking one means, said before any tick. */
  aiStepTick:
    "Ticking a Claude step marks it as done by you. Claude then won’t do it.",
  /** The same, read with the box of an open Claude Step. */
  aiStepTickHint: "Ticking it marks it as done by you, and Claude won’t do it.",
  stepCreateFailed: "Couldn’t add the step.",
  linkContact: "Link contact",
  contactSearchHint: "Type at least two characters to search.",
  noContactMatches: (q: string) => `No contact matches “${q}”.`,
  contactConflict:
    "The contact links were changed elsewhere. Refresh to see the latest list.",
  contactWriteFailed: "Couldn’t update the link.",
  /** The example in the empty search field of the link sheet. */
  contactSearchPlaceholder: "Search by name",
  /** The accessible name of × in the link sheet's search field. */
  closeContactSearch: "Close",
  /** A search hit that is already linked to the Task: shown, not offered. */
  contactAlreadyLinked: "Already linked",
  /** The action row when no Contact matches: creates the Contact and links it to the Task. */
  createAndLinkContact: (name: string) => `Create contact “${name}”`,
  searchContacts: "Search contacts",
  showArchived: "Show archived",
  allContacts: "All contacts",
  noAnyContacts: "No contacts yet.",
  newContact: "New contact",
  createContact: "Create contact",
  contactCreateFailed: "Couldn’t create the contact.",
  nameLabel: "Name",
  email: "Email",
  phone: "Phone",
  slack: "Slack",
  slackExample: "acme.slack.com/team/U01ABC23DEF",
  slackInvalid:
    "That Slack link isn’t recognised. Paste the link to the person’s profile (in Slack: open the profile, More, Copy link). It looks like acme.slack.com/team/U01ABC23DEF.",
  contextNote: "Note",
  relationship: "Relationship",
  organization: "Organization",
  role: "Role",
  address: "Address",
  nameRequired: "Enter a name.",
  nameTooLong: "The name can be up to 200 characters.",
  phoneTooLong: "The phone number can be up to 64 characters.",
  contextNoteTooLong: "The note can be up to 10,000 characters.",
  contactEditConflict:
    "This contact was changed elsewhere. Refresh to see the latest version.",
  contactSaveFailed: "Couldn’t save the contact.",
  archivedLabel: "Archived",
  archivedReadOnly: "Archived contacts are read-only.",
  archiveContact: "Archive",
  restoreContact: "Restore",
  contactArchived: "The contact is archived.",
  confirmChange: "Confirm",
  /** Before the other names under a Contact's name: "Also known as Annie, AB". */
  aliasLabel: (): string => "Also known as",
  /** The heading of the alternative-name list inside the Contact editor. */
  aliasesHeading: "Also known as",
  noAliases: "No other names.",
  aliasValue: "New alternative name",
  aliasRequired: "Enter a name.",
  aliasTooLong: "The name can be up to 200 characters.",
  addAlias: "Add another name",
  removeAlias: "Remove",
  removeAliasFor: (value: string) => `Remove the name ${value}`,
  projects: "Projects",
  board: "Status",
  agenda: "Agenda",
  refresh: "Refresh",
  /** The "⋯" button of the agenda row; it opens Saved views and Refresh. */
  moreActions: "More options",
  /** Deleting a Task (move to the trash, with Undo): the ⋯ entry, the line after it and the failures. */
  deleteTask: "Delete task",
  taskTrashed: "Task deleted.",
  taskTrashedWhere: (control: string) =>
    `You can also restore it in ${control} › Deleted.`,
  taskTrashFailed: "Couldn’t delete the task.",
  taskRestoreFailed: "Couldn’t undo the deletion.",
  undo: "Undo",
  /** The inline card's Open button while the host answers the fullscreen request. */
  opening: "Opening…",
  /** A change to a record that no longer exists: no Try again, since it cannot come back. */
  notFound: "This no longer exists. It may have been deleted elsewhere.",
  /** A Task, Project or Contact that was removed (or never existed) when it is read: calm, with no Try again. */
  goneTask: "This task no longer exists",
  goneProject: "This project no longer exists",
  goneContact: "This contact no longer exists",
  /** The row's long-press hint (aria-description), also the tip last in Agenda and Status. */
  rowMenuHint: "Touch and hold a task for more options.",
  /** The same hint with a fine pointer (mouse, trackpad), where a long press does nothing. */
  rowMenuKeys: "Right-click a task or press Shift+F10 for more options.",
  /** The same two for a Step in the Task: its ⋯ is gone; a long press opens its menu. */
  stepMenuHint: "Touch and hold a step for more options.",
  stepMenuKeys: "Right-click a step or press Shift+F10 for more options.",
  /** The row menu's button for a screen reader (not drawn), on a row of Work and on a Step. */
  rowMenuButton: (title: string) => `More options for ${title}`,
  /** "Moved to {status}" after a status change; the Undo button follows it. */
  movedTo: "Moved to {status}",
  agendaEmpty: "Nothing on the agenda.",
  /** The empty Agenda: what the view is for, under "Nothing on the agenda." */
  agendaEmptyHint: "What you have to do, sorted by when.",
  /** The example under "Tell Claude:" in the empty Agenda and Status. */
  workEmptyAsk: "Remind me to pay the rent on Friday",
  /** The empty Agenda's and Status's own way to start: it opens the tab row's new-Task field, as + does. */
  emptyAddTask: "Add a task",
  agendaUndo: "Undo",
  agendaNoMatches: "No tasks match the filter.",
  /** Glyph action of a task that is not done. */
  agendaComplete: "Mark {title} as done",
  /** Glyph action of a task that is done. */
  agendaReopen: "Mark {title} as not done",
  /** Closes a row's quick choices; `completed` would read as the status. */
  closeMenu: "Close",
  /** The accessible name of that date input. */
  rescheduleDate: "Choose date",
  /** The row above the agenda that opens the sorting view; the count follows in brackets. */
  unsortedOpen: (count: string) => `Unsorted (${count})`,
  /** Heading of the sorting view, opened from the row above the agenda and closed with Back. */
  unsortedHeading: "Unsorted",
  /** The sorting view has no Task left to sort. */
  unsortedEmpty: "Nothing to sort.",
  /** The sorting view has no Domain to sort into. */
  unsortedNoDomains: "No areas yet.",
  /** Names the row of one Task in the sorting view: its Domain buttons are grouped under this name. */
  unsortedRowFor: (title: string) => `Sort ${title}`,
  kindName: {
    task: "Task",
    project: "Project",
    domain: "Area",
    process: "Process",
    step: "Step",
    action: "Action",
  },
  dateLocale: "en-GB",
};
export type WorkLabels = typeof workEn;
export const workSv: WorkLabels = {
  title: "Arbete",
  back: "Tillbaka",
  empty: "Ingen uppgift eller kontakt att visa.",
  hierarchy: "Projekt",
  hierarchyEmpty: "Inga domäner, processer eller projekt än.",
  hierarchyTruncated: "Det finns fler än de som visas.",
  hierarchyMore: (count: number) => `+${count}`,
  hierarchyMoreLabel: (count: number) => `${count} fler`,
  progressOf: (done: number, total: number) => `${done} av ${total} klara`,
  task: "Uppgift",
  contact: "Kontakt",
  status: "Status",
  taskStatus: {
    todo: "Att göra",
    in_progress: "Pågår",
    blocked: "Blockerad",
    completed: "Klar",
  },
  due: "Klart senast",
  /** The Task's due date as a label (screen readers, editing). The detail row itself shows the date and how far off it is. */
  dueDate: "Klart senast",
  changeDue: "Ändra datum",
  addDue: "Lägg till datum",
  reopenTask: "Återöppna",
  ...moveAllSv,
  ...doneStepsSv,
  priority: "Prioritet",
  priorityLevel: {
    low: "Låg",
    normal: "Normal",
    high: "Hög",
    urgent: "Brådskande",
  },
  flexible: "Kan flyttas",
  flexibleChoice: { yes: "Ja", no: "Nej", unknown: "Vet inte" },
  flexibleHint:
    "Bara uppgifter med Ja föreslås till en annan dag, och bara en dag när du har valt lugnare tempo.",
  contacts: "Kontakter",
  noContacts: "Inga kontakter kopplade till uppgiften.",
  contactsForbidden: "Du har inte behörighet att se kontakter.",
  tasks: "Uppgifter",
  noTasks: "Inga uppgifter kopplade till kontakten.",
  journalEntries: "Anteckningar",
  journalUnavailable: "Dagboken är inte tillgänglig för den här anslutningen",
  more: "Visa fler",
  loading: "Laddar…",
  failed: "Det gick inte att läsa. Försök igen.",
  retry: "Försök igen",
  queued: "Väntar…",
  sending: "Skickas…",
  offlineCopy: (time: string) => `Ingen anslutning · senast hämtad ${time}`,
  steps: "Steg",
  stepsForbidden: "Du har inte behörighet att se steg.",
  stepSaveFailed: "Det gick inte att uppdatera steget.",
  stepsShowMore: "Visa fler steg",
  stepsReadMoreFailed: "Det gick inte att läsa fler steg.",
  noSteps: "Inga steg än.",
  invalidChange: "Ändringen godtogs inte. Kontrollera värdena.",
  dueIncomplete: "Ange ett fullständigt datum.",
  dateIncomplete: "Ange ett fullständigt datum.",
  edit: "Redigera",
  /** The Task view's button that writes the Task as Klar, through the same path as the status select. */
  markDone: "Markera klar",
  save: "Spara",
  cancel: "Avbryt",
  saved: "Sparat",
  titleLabel: "Titel",
  titleRequired: "Ange en titel.",
  titleTooLong: "Titeln får vara högst 200 tecken.",
  clearDue: "Ta bort datum",
  /** The date shortcuts above the due date field of the Task editor. */
  dueShortcuts: "Snabbval för datum",
  dueToday: "Idag",
  dueTomorrow: "Imorgon",
  dueNextWeek: "Nästa vecka",
  dueNone: "Inget datum",
  /** The optional time of day beside the due date, in the Task editor and the date choices. */
  dueTime: "Tid",
  /** Takes the time of day off a due date (the date stays, as a bare date). */
  removeDueTime: "Ta bort tid",
  /** Under a due date that has a time: the Task reminds at that time. */
  remindsAtTime: "Påminner vid tidpunkten",
  dueTimeIncomplete: "Ange en fullständig tid.",
  /** Expands and collapses the Task description in the Task view. */
  descriptionMore: "Visa mer",
  descriptionLess: "Visa mindre",
  conflict:
    "Uppgiften ändrades någon annanstans. Uppdatera för att se den senaste versionen.",
  reload: "Uppdatera",
  forbiddenWrite: "Du har inte behörighet att ändra det här.",
  saveFailed: "Det gick inte att spara.",
  project: "Projekt",
  projectStatus: {
    active: "Aktivt",
    paused: "Pausat",
    completed: "Avslutat",
  },
  projectConflict:
    "Projektet ändrades någon annanstans. Uppdatera för att se den senaste versionen.",
  description: "Beskrivning",
  descriptionTooLong: "Beskrivningen får vara högst 10 000 tecken.",
  startDate: "Startdatum",
  targetDate: "Måldatum",
  clearStartDate: "Rensa startdatum",
  clearTargetDate: "Rensa måldatum",
  noProjectTasks: "Inga uppgifter i projektet.",
  tasksForbidden: "Du har inte behörighet att se projektets uppgifter.",
  newTask: "Ny uppgift",
  newTaskTitle: "Uppgiftens namn",
  newTaskDue: "Klart senast",
  createTask: "Skapa uppgift",
  taskCreated: "Uppgiften skapades.",
  taskCreateFailed: "Det gick inte att skapa uppgiften.",
  createConflict:
    "Något ändrades någon annanstans. Kontrollera listan och försök igen.",
  stepTitle: "Stegets namn",
  stepPlaceholder: "Nytt steg, t.ex. ring Anna",
  closeStepField: "Stäng",
  addStep: "Lägg till steg",
  stepAdded: "Steget lades till.",
  stepsProgress: (done: number, total: number) =>
    `Steg · ${done} av ${total} klara`,
  tasksProgress: (done: number, total: number) => `${done} av ${total} klara`,
  stepDone: "Klar",
  stepReopened: "Öppen igen",
  stepDoneByYou: "Gjort av dig",
  aiStepTick:
    "Bockar du av ett Claude-steg räknas det som gjort av dig. Claude gör det då inte.",
  aiStepTickHint:
    "Bockar du av det räknas det som gjort av dig, och Claude gör det inte.",
  stepCreateFailed: "Det gick inte att lägga till steget.",
  linkContact: "Koppla kontakt",
  contactSearchHint: "Skriv minst två tecken för att söka.",
  noContactMatches: (q: string) => `Ingen kontakt matchar ”${q}”.`,
  contactConflict:
    "Kopplingarna ändrades någon annanstans. Uppdatera för att se den senaste listan.",
  contactWriteFailed: "Det gick inte att ändra kopplingen.",
  contactSearchPlaceholder: "Sök på namn",
  closeContactSearch: "Stäng",
  contactAlreadyLinked: "Redan kopplad",
  createAndLinkContact: (name: string) => `Skapa kontakt ”${name}”`,
  searchContacts: "Sök kontakter",
  showArchived: "Visa arkiverade",
  allContacts: "Alla kontakter",
  noAnyContacts: "Inga kontakter än.",
  newContact: "Ny kontakt",
  createContact: "Skapa kontakt",
  contactCreateFailed: "Det gick inte att skapa kontakten.",
  nameLabel: "Namn",
  email: "E-post",
  phone: "Telefon",
  slack: "Slack",
  slackExample: "acme.slack.com/team/U01ABC23DEF",
  slackInvalid:
    "Slack-länken känns inte igen. Klistra in länken till personens profil (i Slack: öppna profilen, Mer, Kopiera länk). Den ser ut som acme.slack.com/team/U01ABC23DEF.",
  contextNote: "Anteckning",
  relationship: "Relation",
  organization: "Organisation",
  role: "Roll",
  address: "Adress",
  nameRequired: "Ange ett namn.",
  nameTooLong: "Namnet får vara högst 200 tecken.",
  phoneTooLong: "Telefonnumret får vara högst 64 tecken.",
  contextNoteTooLong: "Anteckningen får vara högst 10 000 tecken.",
  contactEditConflict:
    "Kontakten ändrades någon annanstans. Uppdatera för att se den senaste versionen.",
  contactSaveFailed: "Det gick inte att ändra kontakten.",
  archivedLabel: "Arkiverad",
  archivedReadOnly: "Arkiverade kontakter är skrivskyddade.",
  archiveContact: "Arkivera",
  restoreContact: "Återställ",
  contactArchived: "Kontakten är arkiverad.",
  confirmChange: "Bekräfta",
  aliasLabel: () => "Även kallad",
  aliasesHeading: "Även kallad",
  noAliases: "Inga andra namn.",
  aliasValue: "Nytt alternativt namn",
  aliasRequired: "Ange ett namn.",
  aliasTooLong: "Namnet får vara högst 200 tecken.",
  addAlias: "Lägg till alternativt namn",
  removeAlias: "Ta bort",
  removeAliasFor: (value: string) => `Ta bort namnet ${value}`,
  projects: "Projekt",
  board: "Status",
  agenda: "Agenda",
  refresh: "Uppdatera",
  /** The "⋯" button in the agenda's row; it opens "Sparade vyer" and "Uppdatera". */
  moreActions: "Fler val",
  /** Deleting a Task (move to the trash, with Undo): the ⋯ entry, the line after it and the failures. */
  deleteTask: "Ta bort uppgift",
  taskTrashed: "Uppgiften är borttagen.",
  taskTrashedWhere: (control: string) =>
    `Du kan också återställa den i ${control} › Borttaget.`,
  taskTrashFailed: "Det gick inte att ta bort uppgiften.",
  taskRestoreFailed: "Det gick inte att ångra borttagningen.",
  undo: "Ångra",
  /** The inline card's Open button while the host answers the fullscreen request. */
  opening: "Öppnar…",
  /** A change to something that no longer exists: no `retry`, since it will not come back. */
  notFound: "Den finns inte längre. Den kan ha tagits bort någon annanstans.",
  /** A Task, Project or Contact that was deleted (or is missing) when it is read: calm, without `retry`. */
  goneTask: "Uppgiften finns inte längre",
  goneProject: "Projektet finns inte längre",
  goneContact: "Kontakten finns inte längre",
  rowMenuHint: "Håll inne en uppgift för fler val.",
  rowMenuKeys: "Högerklicka på en uppgift eller tryck Shift+F10 för fler val.",
  stepMenuHint: "Håll inne ett steg för fler val.",
  stepMenuKeys: "Högerklicka på ett steg eller tryck Shift+F10 för fler val.",
  /** The row menu's button for screen readers (not drawn), on a row in the Work room and on a Step. */
  rowMenuButton: (title: string) => `Fler val för ${title}`,
  /** The line after a status change; `undo` follows. */
  movedTo: "Flyttad till {status}",
  agendaEmpty: "Inget på agendan.",
  agendaEmptyHint: "Det du ska göra, sorterat efter när.",
  workEmptyAsk: "Påminn mig att betala hyran på fredag",
  emptyAddTask: "Lägg till en uppgift",
  agendaUndo: "Ångra",
  agendaNoMatches: "Inga uppgifter matchar filtret.",
  /** Glyph action of a task that is not done. */
  agendaComplete: "Markera {title} som klar",
  /** Glyph action of a task that is done. */
  agendaReopen: "Markera {title} som inte klar",
  closeMenu: "Stäng",
  /** The accessible name of the date input. */
  rescheduleDate: "Välj datum",
  /** The row above the agenda that opens the `unsortedHeading` view; the count stands in parentheses. */
  unsortedOpen: (count: string) => `Att sortera (${count})`,
  /** The heading of the `unsortedHeading` view, which opens from the row above the agenda and closes with `back`. */
  unsortedHeading: "Att sortera",
  /** The `unsortedHeading` view has no Task left to sort. */
  unsortedEmpty: "Inget att sortera.",
  /** The `unsortedHeading` view has no Domain to sort into. */
  unsortedNoDomains: "Inga domäner än.",
  /** Names the row of a Task in the `unsortedHeading` view: its Domain buttons are grouped under that name. */
  unsortedRowFor: (title: string) => `Sortera ${title}`,
  kindName: {
    task: "Uppgift",
    project: "Projekt",
    domain: "Domän",
    process: "Process",
    step: "Steg",
    action: "Åtgärd",
  },
  dateLocale: "sv-SE",
};

/** A translated label; a value this view does not know is shown as it arrived. */
export function knownLabel(
  labels: Record<string, string>,
  value: string,
): string {
  return Object.prototype.hasOwnProperty.call(labels, value)
    ? (labels[value] ?? value)
    : value;
}

/** Translated Task status; a value this view does not know is shown as it arrived. */
export function taskStatusLabel(t: WorkLabels, value: string): string {
  return knownLabel(t.taskStatus, value);
}

/** Translated Task priority; a value this view does not know is shown as it arrived. */
export function priorityLabel(t: WorkLabels, value: string): string {
  return knownLabel(t.priorityLevel, value);
}

/** Translated Project status; a value this view does not know is shown as it arrived. */
export function projectStatusLabel(t: WorkLabels, value: string): string {
  return knownLabel(t.projectStatus, value);
}

/**
 * Status of a Work record on the board or in the agenda: a Task status or a Project status, since
 * both appear there. A value neither label set knows is shown as it arrived.
 */
export function workStatusLabel(t: WorkLabels, value: string): string {
  if (Object.prototype.hasOwnProperty.call(t.taskStatus, value))
    return taskStatusLabel(t, value);
  return projectStatusLabel(t, value);
}

/**
 * Status of one node in the Work hierarchy, by its kind. A Task or Step uses the Task words; a Project,
 * a Domain or a Process uses the Project words, so a Project "completed" reads the Project word, not the Task's
 * `completed`. An archived Domain or Process reads with the archived word. A value neither set knows is shown
 * as it arrived.
 */
export function hierarchyStatusLabel(
  t: WorkLabels,
  kind: string,
  value: string,
): string {
  if (kind === "task" || kind === "step") return taskStatusLabel(t, value);
  if (value === "archived") return t.archivedLabel;
  return projectStatusLabel(t, value);
}

/** Translated kind of a Work record (Task, Project, Domain, Process, Step or Action). */
export function workKindLabel(t: WorkLabels, value: string): string {
  return knownLabel(t.kindName, value);
}
