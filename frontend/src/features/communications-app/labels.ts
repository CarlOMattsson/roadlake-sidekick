import type { AppLocale } from "../mcp-apps/app-locale";
import { approvalEn, approvalSv } from "./approval-labels";
import { filesEn, filesSv } from "./file-labels";
import { modeEn, modeSv } from "./mode-labels";
import { draftWordsEn, draftWordsSv } from "./draft-state-labels";
import { matterViewEn, matterViewSv } from "./matter-labels";
import { sourceEn, sourceSv } from "./source-labels";
import type { Turn } from "./queue-state";
import type { Attention, ItemState, Responsibility } from "./transport";

/**
 * The Communications room's words. English is the type, Swedish the default (the app's own language setting); the
 * type keeps the two sets identical (locale parity). No word promises that Sidekick sends: it never does.
 */
export const communicationsEn = {
  title: "Communications",
  /** What the room covers, said honestly under the counts and on the card. */
  coverage: "Only what you or Claude added. Sidekick reads no mail or chat.",
  /** The inline card: kicker, headline and the muted line of what else is open. */
  cardKicker: (day: string) => `Communications · ${day}`,
  cardWaiting: (n: number) => `${n} waiting on you`,
  cardNothingWaiting: "Nothing waits on you.",
  cardWaitingOnOthers: (n: number) => `${n} waiting on others`,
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
  deferredUntil: (day: string) => `back ${day}`,
  resolvedOn: (day: string) => `resolved ${day}`,
  loadMore: "Show more",
  moreFailed: "Could not load more.",
  listFailed: "Could not load the list.",
  emptyOther: "Nothing here.",
  newItem: "New matter",
  newItemPlaceholder: "Short title, in your own words",
  close: "Close",
  add: "Add",
  createFailed: "Couldn’t add the matter.",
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
  markResolved: "Resolved",
  deferUntil: "Back on",
  cancel: "Cancel",
  undo: "Undo",
  needs: "Needs",
  whoActs: "Who acts",
  note: "Work note",
  noteHint: "In your own words. Don’t paste message text.",
  save: "Save",
  saving: "Saving…",
  saved: "Saved",
  saveFailed: "Couldn’t save. Try again.",
  links: "Linked to",
  contact: "Contact",
  project: "Project",
  task: "Task",
  removeLink: (title: string) => `Remove the link to ${title}`,
  linkSearch: (kind: string) => `Search for a ${kind.toLowerCase()}`,
  linkSearchHint: "Type at least two letters.",
  linkSearching: "Searching…",
  linkNoMatches: (query: string) => `Nothing matches “${query}”.`,
  closeLinkSearch: "Close the search",
  /** The matter view (design 2026-12-01 §2.3, §2.4): matter-labels.ts. */
  matterView: matterViewEn,
  /** The source, its temporary text and the coverage line: source-labels.ts. */
  source: sourceEn,
  itemGone: "The matter couldn’t be read",
  toList: "To the list",
  itemChanged: "Claude changed this matter",
  itemChangedBody:
    "Your note is still here and not saved. Save it again to keep it.",
  pickItem: "Choose a matter to see it here.",
  /** The draft. */
  draft: "Reply draft",
  /** The same once it has been sent: it is no draft any more. */
  reply: "Reply",
  drafts: "Drafts",
  /** Where a draft stands, by what its approval allows: draft-state-labels.ts. */
  draftWords: draftWordsEn,
  noDraft: "No draft.",
  writeDraft: "Write a draft",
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
  /** Approving the reply and what became of it: approval-labels.ts. */
  approval: approvalEn,
  /** What differs between approving a sending and approving a draft at the service: mode-labels.ts. */
  mode: modeEn,
  /** The files that go with a reply: file-labels.ts. */
  files: filesEn,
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
  reviewDone:
    "The review is created. You will find it in Start on weekdays from 08:30, and can change the time there.",
  reviewFailed: "Couldn’t create the review. Try again.",
  reviewTitle: "Communications review",
  reviewInstruction:
    "Go through my mail and chat via your connectors, from where the last review ended. Start by looking at the matters I already follow in Communications in Sidekick. Add new matters and update existing ones there: a short title and a work note in your own words, never pasted message text. Where I need to answer, write a reply draft and save it on the matter in Sidekick, not in my mail or chat. Send nothing and delete nothing. Approve nothing: only I do that. End with a short summary: what is new and what needs me first.",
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
    needs_decision: "Decide",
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
  /** The row's status: what the matter asks of the owner, or where its reply stands (queue-row.tsx). */
  rowStatus: {
    send: {
      failed: "Wasn’t sent",
      unknown: "Unclear if it was sent",
      approved: "Approved, not sent",
      pending: "Being sent",
    },
    provider_draft: {
      failed: "Wasn’t saved as a draft",
      unknown: "Unclear if the draft was saved",
      approved: "Approved, not saved as a draft",
      pending: "Being saved as a draft",
    },
  },
  rowLapsed: "Approve again: the time ran out",
  rowWithdrawn: "Approve again: the draft changed",
  rowLate: (due: string) => `Follow up · ${due.toLowerCase()}`,
  rowToApprove: "Reply to approve",
  rowAtService: (service: string) => `Send it yourself from ${service}`,
  rowSent: "Reply sent",
  rowReportedSent: "Reply sent, says Claude",
  waitingSince: (day: string) => `since ${day}`,
  showMore: (n: number) => `Show ${n} more`,
  search: "Search matters",
  /** Over the reply where the matter is not beside it. */
  answersTo: "What you answer",
  writeReminder: "Write a reminder",
  itemGoneBody: "It may have been removed, or be in the trash.",
};

export type CommunicationsLabels = typeof communicationsEn;

export const communicationsSv: CommunicationsLabels = {
  title: "Kommunikation",
  coverage:
    "Bara det du eller Claude lagt in. Sidekick läser ingen e-post eller chatt.",
  cardKicker: (day) => `Kommunikation · ${day}`,
  cardWaiting: (n) => `${n} väntar på dig`,
  cardNothingWaiting: "Inget väntar på dig.",
  cardWaitingOnOthers: (n) => `${n} väntar på andra`,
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
  deferredUntil: (day) => `tillbaka ${day}`,
  resolvedOn: (day) => `löst ${day}`,
  loadMore: "Visa fler",
  moreFailed: "Det gick inte att hämta fler.",
  listFailed: "Det gick inte att hämta listan.",
  emptyOther: "Inget här.",
  newItem: "Nytt ärende",
  newItemPlaceholder: "Kort rubrik, med egna ord",
  close: "Stäng",
  add: "Lägg till",
  createFailed: "Ärendet kunde inte läggas till.",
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
  markResolved: "Löst",
  deferUntil: "Tillbaka",
  cancel: "Avbryt",
  undo: "Ångra",
  needs: "Behöver",
  whoActs: "Vem agerar",
  note: "Arbetsanteckning",
  noteHint: "Med egna ord. Klistra inte in meddelandetext.",
  save: "Spara",
  saving: "Sparar…",
  saved: "Sparat",
  saveFailed: "Det gick inte att spara. Försök igen.",
  links: "Kopplat till",
  contact: "Kontakt",
  project: "Projekt",
  task: "Uppgift",
  removeLink: (title: string) => `Ta bort kopplingen till ${title}`,
  linkSearch: (kind: string) => `Sök ${kind.toLowerCase()}`,
  linkSearchHint: "Skriv minst två tecken.",
  linkSearching: "Söker…",
  linkNoMatches: (query: string) => `Inget matchar “${query}”.`,
  closeLinkSearch: "Stäng sökningen",
  matterView: matterViewSv,
  source: sourceSv,
  itemGone: "Ärendet kunde inte läsas",
  toList: "Till listan",
  itemChanged: "Claude har ändrat ärendet",
  itemChangedBody:
    "Din anteckning finns kvar men är inte sparad. Spara igen för att behålla den.",
  pickItem: "Välj ett ärende för att se det här.",
  draft: "Svarsutkast",
  reply: "Svar",
  drafts: "Utkast",
  draftWords: draftWordsSv,
  noDraft: "Inget utkast.",
  writeDraft: "Skriv utkast",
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
  approval: approvalSv,
  mode: modeSv,
  files: filesSv,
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
  reviewDone:
    "Genomgången är skapad. Du hittar den i Start varje vardag från 08.30 och kan ändra tiden där.",
  reviewFailed: "Genomgången kunde inte skapas. Försök igen.",
  reviewTitle: "Genomgång av kommunikation",
  reviewInstruction:
    "Gå igenom min e-post och chatt via dina kopplingar, från där förra genomgången slutade. Börja med att se vilka ärenden jag redan följer i Kommunikation i Sidekick. Lägg in nya ärenden och uppdatera befintliga där: en kort rubrik och en arbetsanteckning med egna ord, aldrig inklistrad meddelandetext. Där jag behöver svara, skriv ett svarsutkast och spara det på ärendet i Sidekick, inte i min e-post eller chatt. Skicka ingenting och radera ingenting. Godkänn ingenting: det gör bara jag. Avsluta med en kort sammanfattning: vad som är nytt och vad som behöver mig först.",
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
    needs_reply: "Svara",
    needs_decision: "Besluta",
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
  rowStatus: {
    send: {
      failed: "Skickades inte",
      unknown: "Oklart om det skickades",
      approved: "Godkänt, inte skickat",
      pending: "Skickas",
    },
    provider_draft: {
      failed: "Lades inte som utkast",
      unknown: "Oklart om utkastet sparades",
      approved: "Godkänt, inte lagt som utkast",
      pending: "Läggs som utkast",
    },
  },
  rowLapsed: "Godkänn igen: tiden gick ut",
  rowWithdrawn: "Godkänn igen: utkastet ändrades",
  rowLate: (due) => `Följ upp · ${due.toLowerCase()}`,
  rowToApprove: "Svar att godkänna",
  rowAtService: (service) => `Skicka själv från ${service}`,
  rowSent: "Svar skickat",
  rowReportedSent: "Svar skickat enligt Claude",
  waitingSince: (day) => `sedan ${day}`,
  showMore: (n) => `Visa ${n} till`,
  search: "Sök ärende",
  answersTo: "Det du svarar på",
  writeReminder: "Skriv en påminnelse",
  itemGoneBody: "Det kan vara borttaget eller ligga i papperskorgen.",
};

export function communicationsLabels(locale: AppLocale): CommunicationsLabels {
  return locale === "sv" ? communicationsSv : communicationsEn;
}
