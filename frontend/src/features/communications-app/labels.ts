import type { AppLocale } from "../mcp-apps/app-locale";
import { approvalEn, approvalSv } from "./approval-labels";
import { matterViewEn, matterViewSv } from "./matter-labels";
import { sourceEn, sourceSv } from "./source-labels";
import type { Turn } from "./queue-state";
import type {
  Attention,
  DraftState,
  ItemState,
  Responsibility,
} from "./transport";

/**
 * The Communications room's words. English is the type, Swedish the default (the app's own language setting); the
 * type keeps the two sets identical (locale parity). No word promises that Sidekick sends: it never does.
 */
export const communicationsEn = {
  title: "Communications",
  /** What the room covers, said honestly under the counts and on the card. */
  coverage: "Only what you or Claude added. Sidekick reads no mail or chat.",
  /** The inline card: kicker, headline, row meta and the muted line of what else is open. */
  cardKicker: (day: string) => `Communications · ${day}`,
  cardWaiting: (n: number) => `${n} waiting on you`,
  cardNothingWaiting: "Nothing waits on you.",
  cardDraftsToReview: (n: number) =>
    `${n} ${n === 1 ? "draft" : "drafts"} to review`,
  cardWaitingOnOthers: (n: number) => `${n} waiting on others`,
  cardOverdue: (days: number) =>
    `${days} ${days === 1 ? "day" : "days"} overdue`,
  cardFollowUpToday: "follow up today",
  cardNeed: {
    needs_reply: "Reply",
    needs_decision: "Decision",
    needs_follow_up: "Follow up",
    fyi: "For information",
    unknown: "Not sorted",
  } satisfies Record<Attention, string>,
  open: "Open Communications",
  moreCount: (n: number) => `${n} more`,
  queue: "Matters",
  states: {
    open: "Open",
    deferred: "Later",
    resolved: "Resolved",
  } satisfies Record<ItemState, string>,
  stateTabs: "Show",
  attention: {
    needs_reply: "Needs a reply",
    needs_decision: "Needs a decision",
    needs_follow_up: "Follow up",
    fyi: "For your information",
    unknown: "Not sorted",
  } satisfies Record<Attention, string>,
  responsibility: {
    me: "Me",
    other: "Someone else",
    shared: "Shared",
    unknown: "Not set",
  } satisfies Record<Responsibility, string>,
  /** The row's meta line words. */
  followUpOn: (day: string) => `follow up ${day}`,
  deferredUntil: (day: string) => `back ${day}`,
  resolvedOn: (day: string) => `resolved ${day}`,
  draftShort: {
    editing: "draft",
    ready_for_review: "draft to review",
    approved: "draft approved",
    delivery_pending: "being sent",
    sent: "reply reported sent",
    failed: "not sent",
    delivery_unknown: "check if sent",
    cancelled: "draft discarded",
  } satisfies Record<DraftState, string>,
  /** A draft a change took the approval from, until it is approved again: said instead of "draft"/"draft to review". */
  draftShortWithdrawn: "review again",
  showAll: (n: number) => `Show all ${n}`,
  loadMore: "Show more",
  moreFailed: "Could not load more.",
  listFailed: "Could not load the list.",
  emptyOpen: "Nothing waiting.",
  emptyOther: "Nothing here.",
  emptyHint:
    "Ask Claude to note what waits on you in mail or chat, or add a matter yourself.",
  emptyExample: "Note what waits on me in my mail",
  newItem: "New matter",
  newItemPlaceholder: "Short title, in your own words",
  close: "Close",
  add: "Add",
  createFailed: "Couldn’t add the matter.",
  /** Multi-select. */
  resolve: "Resolve",
  reopen: "Open again",
  bulkFailed: "Couldn’t change all of them. Try again.",
  bulkDone: (n: number, state: ItemState) =>
    `${n} ${n === 1 ? "matter" : "matters"} ${
      state === "open"
        ? "opened"
        : state === "resolved"
          ? "resolved"
          : "moved to later"
    }`,
  /** The item view. */
  back: "Communications",
  matter: "Matter",
  createdByClaude: "Added by Claude",
  createdByOwner: "Added by you",
  stateLine: {
    open: "Open",
    deferred: (day: string) => `Later, back ${day}`,
    resolved: (day: string) => `Resolved ${day}`,
  },
  markResolved: "Resolved",
  defer: "Later",
  deferUntil: "Back on",
  deferSave: "Move to later",
  cancel: "Cancel",
  undo: "Undo",
  needs: "Needs",
  whoActs: "Who acts",
  followUp: "Follow up on",
  clearFollowUp: "No follow-up",
  note: "Work note",
  noteHint: "In your own words. Don’t paste message text.",
  noNote: "No note.",
  save: "Save",
  saving: "Saving…",
  saved: "Saved",
  saveFailed: "Couldn’t save. Try again.",
  links: "Linked to",
  contact: "Contact",
  project: "Project",
  task: "Task",
  /** The link controls: add, change, remove, and the search that finds the record. */
  addLink: (kind: string) => `Link a ${kind.toLowerCase()}`,
  changeLink: "Change",
  changeLinkOf: (kind: string) => `Change the linked ${kind.toLowerCase()}`,
  removeLink: (title: string) => `Remove the link to ${title}`,
  linkSearch: (kind: string) => `Search for a ${kind.toLowerCase()}`,
  linkSearchHint: "Type at least two letters.",
  linkSearching: "Searching…",
  linkNoMatches: (query: string) => `Nothing matches “${query}”.`,
  linkSearchFailed: "Couldn’t search.",
  closeLinkSearch: "Close the search",
  /** The matter view (design 2026-12-01 §2.3, §2.4): matter-labels.ts. */
  matterView: matterViewEn,
  /** The source, its temporary text and the coverage line: source-labels.ts. */
  source: sourceEn,
  itemGone: "This matter is no longer here. It may be in the trash.",
  toList: "To the list",
  itemChanged: "Claude changed this matter",
  itemChangedBody:
    "Your note is still here and not saved. Save it again to keep it.",
  pickItem: "Choose a matter to see it here.",
  /** The draft. */
  draft: "Reply draft",
  drafts: "Drafts",
  draftStates: {
    editing: "Being written",
    ready_for_review: "To review",
    approved: "Approved",
    delivery_pending: "Being sent",
    sent: "Sent",
    failed: "Not sent",
    delivery_unknown: "Unclear if it was sent",
    cancelled: "Discarded",
  } satisfies Record<DraftState, string>,
  noDraft: "No draft.",
  writeDraft: "Write a draft",
  editDraft: "Edit draft",
  destination: "To",
  destinationHint: "For example Anna, e-mail",
  body: "Text",
  unsaved: "Not saved yet",
  markReady: "Mark as ready",
  backToEditing: "Edit",
  /** The draft card's action while a ready draft waits for the owner's decision. */
  reviewDraft: "Review draft",
  discard: "Discard draft",
  discardAsk: "Discard the draft? It can’t be brought back.",
  discardYes: "Discard",
  discardNo: "Keep",
  /** The draft's back row, its ⋯, its form on the card and the line under its heading (design 2.5). */
  draftBack: "Matter",
  draftMore: "More for the draft",
  draftForms: { draft: "Draft" },
  draftTo: (label: string) => `To ${label}`,
  draftNoRecipient: "No recipient yet",
  draftNoText: "No text yet.",
  wrote: {
    assistant: (time: string) => `Claude wrote ${time}`,
    owner: (time: string) => `You wrote ${time}`,
  },
  wroteLast: {
    assistant: (time: string) => `Claude wrote ${time}`,
    owner: (time: string) => `You wrote ${time}`,
  },
  draftNoSending:
    "Nothing is sent from here. You approve the reply here when it is ready, and Claude sends it through your connection when you ask.",
  /** Approving the reply and what became of it: approval-labels.ts. */
  approval: approvalEn,
  conflictTitle: "Claude changed the draft",
  conflictBody: "Nothing is overwritten. Choose which text counts.",
  yourText: "Your text · not saved",
  theirsAt: (time: string) =>
    `Claude’s text · ${time} · struck through is removed, underlined is added`,
  keepMine: "Keep mine",
  takeTheirs: "Take Claude’s",
  diffRemoved: "removed:",
  diffAdded: "added:",
  readFailed: "Couldn’t load the matter.",
  retry: "Try again",
  /** The recurring review (a ready conversation of Start). The instruction is what Claude is told when it starts. */
  reviewButton: "Create a recurring review",
  reviewCreating: "Creating…",
  reviewHint:
    "Appears in Start on weekdays from 08:30. Claude then goes through your mail and chat, adds matters and writes drafts. Nothing is sent.",
  reviewDone:
    "The review is created. You will find it in Start on weekdays from 08:30, and can change the time there.",
  reviewFailed: "Couldn’t create the review. Try again.",
  reviewTitle: "Communications review",
  reviewInstruction:
    "Go through my mail and chat via your connectors, from where the last review ended. Start with get_communications to see what I already follow. Add new matters and update existing ones with save_communication_items: a short title and a work note in your own words, never pasted message text. Write reply drafts with save_communication_draft where I need to answer. Send nothing, approve nothing and delete nothing. End with a short summary: what is new and what needs me first.",
  /** The live refresh. */
  paused: "Not updating. Try again.",
  /** Words for the model-context line: ids and versions only, never text. */
  /** The keyboard help. */
  keyNext: "Next matter",
  keyPrevious: "Previous matter",
  keyChoose: "Choose the matter in focus",
  keyDraft: "Go to the draft",
  keyBack: "Back, or clear the choice",
  /** The queue (design M1–M3, M8): groups by whose move it is, the row's ring, choosing several, the empty states. */
  turns: {
    mine: "Waiting on me",
    others: "Waiting on others",
    fyi: "For your information",
  } satisfies Record<Turn, string>,
  /** The need, second on a row's meta line under Waiting on me. */
  rowNeed: {
    needs_reply: "Reply",
    needs_decision: "Decision",
    needs_follow_up: "Follow up",
    fyi: "FYI",
    unknown: "Not sorted",
  } satisfies Record<Attention, string>,
  rowResolved: "Resolved",
  ringResolve: (title: string) => `Mark ${title} as resolved`,
  ringReopen: (title: string) => `Open ${title} again`,
  receiptResolved: (title: string) => `Resolved: ${title}`,
  receiptReopened: (title: string) => `Opened again: ${title}`,
  ringFailed: "Couldn’t change the matter. Try again.",
  moreActions: "More options",
  chooseMany: "Select several",
  chooseDone: "Done",
  chooseNone: "Select matters",
  chosenCount: (n: number) => `${n} selected`,
  chooseResolve: (n: number) => `Resolve ${n}`,
  chooseReopen: (n: number) => `Open ${n} again`,
  chooseLater: "Later: tomorrow",
  /** Matters beyond one confirmation: they wait for the next one. */
  chooseBeyond: (count: number, max: number) =>
    `${count} more after these, at most ${max} at a time`,
  firstUseTitle:
    "This is where what waits on a reply, a decision or a follow-up gathers.",
  firstUseHint:
    "Sidekick reads no mail or chat. Claude adds matters when you ask, or you add them yourself with +.",
  firstUseExample: "Go through my mail and add what waits on me",
  reviewAsk:
    "Want it every weekday? The review appears in Start from 08:30. Nothing is sent.",
  reviewRowMeta: "Weekdays 08:30 in Start. Nothing is sent.",
  allDone: "Nothing is waiting on you.",
  returnsOn: (n: number, day: string) =>
    `${n} ${n === 1 ? "matter comes" : "matters come"} back ${day}.`,
  returnsLater: (n: number) =>
    `${n} ${n === 1 ? "matter is" : "matters are"} under Later.`,
  queueCoverage:
    "Only what you or Claude added is here. Sidekick reads no mail or chat.",
  dateLocale: "en-GB",
};

export type CommunicationsLabels = typeof communicationsEn;

export const communicationsSv: CommunicationsLabels = {
  title: "Kommunikation",
  coverage:
    "Bara det du eller Claude lagt in. Sidekick läser ingen e-post eller chatt.",
  cardKicker: (day) => `Kommunikation · ${day}`,
  cardWaiting: (n) => `${n} väntar på dig`,
  cardNothingWaiting: "Inget väntar på dig.",
  cardDraftsToReview: (n) => `${n} utkast att granska`,
  cardWaitingOnOthers: (n) => `${n} väntar på andra`,
  cardOverdue: (days) => `${days} ${days === 1 ? "dag" : "dagar"} försenad`,
  cardFollowUpToday: "följ upp idag",
  cardNeed: {
    needs_reply: "Svar",
    needs_decision: "Beslut",
    needs_follow_up: "Följ upp",
    fyi: "Kännedom",
    unknown: "Osorterat",
  },
  open: "Öppna Kommunikation",
  moreCount: (n) => `${n} till`,
  queue: "Ärenden",
  states: {
    open: "Öppna",
    deferred: "Senare",
    resolved: "Lösta",
  },
  stateTabs: "Visa",
  attention: {
    needs_reply: "Behöver svar",
    needs_decision: "Behöver beslut",
    needs_follow_up: "Följ upp",
    fyi: "För kännedom",
    unknown: "Inte sorterat",
  },
  responsibility: {
    me: "Jag",
    other: "Någon annan",
    shared: "Delat",
    unknown: "Inte satt",
  },
  followUpOn: (day) => `följ upp ${day}`,
  deferredUntil: (day) => `tillbaka ${day}`,
  resolvedOn: (day) => `löst ${day}`,
  draftShort: {
    editing: "utkast",
    ready_for_review: "utkast att granska",
    approved: "utkast godkänt",
    delivery_pending: "skickas",
    sent: "svar rapporterat skickat",
    failed: "inte skickat",
    delivery_unknown: "kolla om skickat",
    cancelled: "utkast kastat",
  },
  draftShortWithdrawn: "granska igen",
  showAll: (n) => `Visa alla ${n}`,
  loadMore: "Visa fler",
  moreFailed: "Det gick inte att hämta fler.",
  listFailed: "Det gick inte att hämta listan.",
  emptyOpen: "Inget väntar.",
  emptyOther: "Inget här.",
  emptyHint:
    "Be Claude notera vad som väntar på dig i e-post eller chatt, eller lägg in ett ärende själv.",
  emptyExample: "Notera vad som väntar på mig i min e-post",
  newItem: "Nytt ärende",
  newItemPlaceholder: "Kort rubrik, med egna ord",
  close: "Stäng",
  add: "Lägg till",
  createFailed: "Ärendet kunde inte läggas till.",
  resolve: "Lös",
  reopen: "Öppna igen",
  bulkFailed: "Alla kunde inte ändras. Försök igen.",
  bulkDone: (n, state) =>
    `${n} ${n === 1 ? "ärende" : "ärenden"} ${
      state === "open"
        ? "öppnade"
        : state === "resolved"
          ? "lösta"
          : "flyttade till senare"
    }`,
  back: "Kommunikation",
  matter: "Ärende",
  createdByClaude: "Lagt in av Claude",
  createdByOwner: "Lagt in av dig",
  stateLine: {
    open: "Öppet",
    deferred: (day) => `Senare, tillbaka ${day}`,
    resolved: (day) => `Löst ${day}`,
  },
  markResolved: "Löst",
  defer: "Senare",
  deferUntil: "Tillbaka",
  deferSave: "Flytta till senare",
  cancel: "Avbryt",
  undo: "Ångra",
  needs: "Behöver",
  whoActs: "Vem agerar",
  followUp: "Följ upp",
  clearFollowUp: "Ingen uppföljning",
  note: "Arbetsanteckning",
  noteHint: "Med egna ord. Klistra inte in meddelandetext.",
  noNote: "Ingen anteckning.",
  save: "Spara",
  saving: "Sparar…",
  saved: "Sparat",
  saveFailed: "Det gick inte att spara. Försök igen.",
  links: "Kopplat till",
  contact: "Kontakt",
  project: "Projekt",
  task: "Uppgift",
  addLink: (kind: string) => `Koppla ${kind.toLowerCase()}`,
  changeLink: "Byt",
  changeLinkOf: (kind: string) => `Byt kopplad ${kind.toLowerCase()}`,
  removeLink: (title: string) => `Ta bort kopplingen till ${title}`,
  linkSearch: (kind: string) => `Sök ${kind.toLowerCase()}`,
  linkSearchHint: "Skriv minst två tecken.",
  linkSearching: "Söker…",
  linkNoMatches: (query: string) => `Inget matchar “${query}”.`,
  linkSearchFailed: "Det gick inte att söka.",
  closeLinkSearch: "Stäng sökningen",
  matterView: matterViewSv,
  source: sourceSv,
  itemGone: "Ärendet finns inte längre här. Det kan ligga i papperskorgen.",
  toList: "Till listan",
  itemChanged: "Claude har ändrat ärendet",
  itemChangedBody:
    "Din anteckning finns kvar men är inte sparad. Spara igen för att behålla den.",
  pickItem: "Välj ett ärende för att se det här.",
  draft: "Svarsutkast",
  drafts: "Utkast",
  draftStates: {
    editing: "Skrivs",
    ready_for_review: "Att granska",
    approved: "Godkänt",
    delivery_pending: "Skickas",
    sent: "Skickat",
    failed: "Inte skickat",
    delivery_unknown: "Oklart om det skickades",
    cancelled: "Kastat",
  },
  noDraft: "Inget utkast.",
  writeDraft: "Skriv utkast",
  editDraft: "Redigera utkast",
  destination: "Till",
  destinationHint: "Till exempel Anna, e-post",
  body: "Text",
  unsaved: "Inte sparat än",
  markReady: "Markera som klart",
  backToEditing: "Redigera",
  reviewDraft: "Granska utkast",
  discard: "Kasta utkastet",
  discardAsk: "Kasta utkastet? Det går inte att få tillbaka.",
  discardYes: "Kasta",
  discardNo: "Behåll",
  draftBack: "Ärendet",
  draftMore: "Fler val för utkastet",
  draftForms: { draft: "Utkast" },
  draftTo: (label: string) => `Till ${label}`,
  draftNoRecipient: "Ingen mottagare än",
  draftNoText: "Ingen text än.",
  wrote: {
    assistant: (time: string) => `Claude skrev ${time}`,
    owner: (time: string) => `Du skrev ${time}`,
  },
  wroteLast: {
    assistant: (time: string) => `Claude skrev ${time}`,
    owner: (time: string) => `Du skrev ${time}`,
  },
  draftNoSending:
    "Inget skickas härifrån. Du godkänner svaret här när det är klart. Claude skickar det via din koppling när du ber om det.",
  approval: approvalSv,
  conflictTitle: "Claude har ändrat utkastet",
  conflictBody: "Inget är överskrivet. Välj vilken text som gäller.",
  yourText: "Din text · inte sparad",
  theirsAt: (time: string) =>
    `Claudes text · ${time} · överstruket är borttaget, understruket tillagt`,
  keepMine: "Behåll min",
  takeTheirs: "Ta Claudes",
  diffRemoved: "borttaget:",
  diffAdded: "tillagt:",
  readFailed: "Ärendet kunde inte hämtas.",
  retry: "Försök igen",
  paused: "Uppdateras inte. Försök igen.",
  reviewButton: "Skapa återkommande genomgång",
  reviewCreating: "Skapar…",
  reviewHint:
    "Dyker upp i Start varje vardag från 08.30. Claude går då igenom din e-post och chatt, lägger in ärenden och skriver utkast. Inget skickas.",
  reviewDone:
    "Genomgången är skapad. Du hittar den i Start varje vardag från 08.30 och kan ändra tiden där.",
  reviewFailed: "Genomgången kunde inte skapas. Försök igen.",
  reviewTitle: "Genomgång av kommunikation",
  reviewInstruction:
    "Gå igenom min e-post och chatt via dina kopplingar, från där förra genomgången slutade. Börja med get_communications så du ser vad jag redan följer. Lägg in nya ärenden och uppdatera befintliga med save_communication_items: en kort rubrik och en arbetsanteckning med egna ord, aldrig inklistrad meddelandetext. Skriv svarsutkast med save_communication_draft där jag behöver svara. Skicka ingenting, godkänn ingenting och radera ingenting. Avsluta med en kort sammanfattning: vad som är nytt och vad som behöver mig först.",
  keyNext: "Nästa ärende",
  keyPrevious: "Föregående ärende",
  keyChoose: "Välj ärendet i fokus",
  keyDraft: "Gå till utkastet",
  keyBack: "Tillbaka, eller avmarkera",
  turns: {
    mine: "Väntar på mig",
    others: "Väntar på andra",
    fyi: "För kännedom",
  },
  rowNeed: {
    needs_reply: "Svar",
    needs_decision: "Beslut",
    needs_follow_up: "Följ upp",
    fyi: "För kännedom",
    unknown: "Osorterat",
  },
  rowResolved: "Löst",
  ringResolve: (title) => `Markera ${title} som löst`,
  ringReopen: (title) => `Öppna ${title} igen`,
  receiptResolved: (title) => `Löst: ${title}`,
  receiptReopened: (title) => `Öppnat igen: ${title}`,
  ringFailed: "Ärendet kunde inte ändras. Försök igen.",
  moreActions: "Fler val",
  chooseMany: "Välj flera",
  chooseDone: "Klar",
  chooseNone: "Välj ärenden",
  chosenCount: (n) => `${n} ${n === 1 ? "vald" : "valda"}`,
  chooseResolve: (n) => `Lös ${n}`,
  chooseReopen: (n) => `Öppna ${n} igen`,
  chooseLater: "Senare: imorgon",
  chooseBeyond: (count, max) =>
    `${count} till efter de här, högst ${max} åt gången`,
  firstUseTitle: "Här samlas det som väntar på svar, beslut eller uppföljning.",
  firstUseHint:
    "Sidekick läser ingen e-post eller chatt. Claude lägger in ärenden när du ber om det, eller så lägger du in dem själv med +.",
  firstUseExample: "Gå igenom min mejl och lägg in det som väntar på mig",
  reviewAsk:
    "Vill du ha det varje vardag? Genomgången dyker upp i Start från 08.30. Inget skickas.",
  reviewRowMeta: "Vardagar 08.30 i Start. Inget skickas.",
  allDone: "Inget väntar på dig.",
  returnsOn: (n, day) =>
    `${n} ${n === 1 ? "ärende kommer" : "ärenden kommer"} tillbaka ${day}.`,
  returnsLater: (n) =>
    `${n} ${n === 1 ? "ärende ligger" : "ärenden ligger"} under Senare.`,
  queueCoverage:
    "Här finns bara det du eller Claude lagt in. Sidekick läser ingen e-post eller chatt.",
  dateLocale: "sv-SE",
};

export function communicationsLabels(locale: AppLocale): CommunicationsLabels {
  return locale === "sv" ? communicationsSv : communicationsEn;
}
