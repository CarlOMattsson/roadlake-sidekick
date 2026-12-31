import { serviceNamesEn, serviceNamesSv } from "../mcp-apps/service-names";
import type { DraftPart, Missing } from "./server-draft";
import type { Decision, Delivery, DeliveryMode, SourceKind } from "./transport";

/**
 * The words of approving a reply and of what became of it (ADR-015 §3, §4), whatever the approval allows; what differs
 * between a sending and a draft at the service is in mode-labels.ts. English is the type, Swedish the default; labels.ts
 * hands them on as `approval`. They promise no more than Sidekick knows, and only about this reply: approving
 * sends nothing, Claude sends it through the owner's connection when asked, and an outcome is what someone reported.
 */
export const approvalEn = {
  /** What the reply goes with, over its text. */
  to: "To",
  /** Two or more recipients: the count is said, so a second address is not read as part of the first. */
  toCount: (count: number) => `To (${count})`,
  from: "From",
  subject: "Subject",
  about: "Reply to",
  /** The fold under the matter's own thread that holds its id and account. */
  threadDetails: "Thread details",
  toThread: "The reply goes in the thread",
  noSubject: "None given",
  noAccount: "account not given",
  matterThread: "The matter’s thread",
  otherThread: "Another thread than the matter’s",
  newMessage: "New message, not a reply",
  /** What else names the message, beside its link. */
  threadId: "Id",
  threadAccount: "Account",
  threadInstance: "Site",
  otherThreadTitle: "The reply goes to another thread than the matter’s",
  noThreadTitle: "The matter has no thread of its own to compare with",
  otherThreadBody:
    "Check the link, the id and the account under Reply to before you approve.",
  /** The names of files go with the text, and nothing is left that says whether there were any. */
  textErased:
    "The text has been erased, and the details of any attachments with it.",
  /** The letter's row that names what the approval allows (mode-labels.ts `delivery`). */
  delivery: "Delivery",
  hidden: "The text contains invisible characters",
  hiddenReview: (names: string) =>
    `They would go along without you seeing them, so the reply can’t be approved: ${names}. Ask Claude to write the text again.`,
  hiddenWrite: (names: string) =>
    `It can’t be saved until they are gone: ${names}.`,
  /** What "Remove them" does besides taking them out. */
  removalTurns:
    "Characters that turn the reading direction are removed, so read the text again afterwards.",
  removalBreaks: "A lone carriage return becomes a line break.",
  removeHidden: "Remove them",
  askRewrite: "Ask Claude to rewrite",
  askRewriteText:
    "Write the reply in the matter I have open in Communications again without invisible characters, and set it to ready for review.",
  approving: "Approving…",
  resolved: "The matter is resolved. Open it again to approve the reply.",
  notHere:
    "You can’t approve here. This app doesn’t support it, or the connection may not change anything.",
  /** The reply holds something this version of the app does not know how to show, so it is not approved here. */
  outdatedLead: "The app needs an update.",
  outdatedHint:
    "The reply holds something this version can’t show, so it can’t be approved here. In Claude: open the room again. On the phone: install the latest version.",
  missingTitle: "Can’t be approved yet",
  missing: (what: string) => `Missing: ${what}.`,
  missingNames: {
    text: "text",
    service: "service",
    recipient: "recipient",
  } satisfies Record<Missing, string>,
  askFill: "Ask Claude to fill it in",
  askFillText:
    "Fill in the service, account and recipients of the reply in the matter I have open in Communications, and set it to ready for review.",
  /** The copy on screen was not the last word. */
  changed: "The draft has changed",
  changedBody: "Read it again before you approve.",
  /** The owner's word that they have seen what took the place of what they were shown; only then is it approved. */
  seenChange: "I’ve seen the change",
  /** Over the buttons until then. */
  unseenHint: "Confirm the change at the top before you approve.",
  /** Over a reply that has left, or lies at the service, when it is not the one the owner was shown. */
  leftOther: "This is not the reply you saw",
  leftOtherBody: "It changed before it left Sidekick. Read it below.",
  /** The draft changed between the owner's tap and the server's answer: the approval was refused, so nothing stands. */
  interrupted: "Nothing was approved",
  interruptedLead: "The draft changed while you were confirming.",
  interruptedBody:
    "The draft changed while you were confirming. Read it again before you approve.",
  withdrawn: "The approval no longer holds",
  withdrawnBody:
    "The draft has changed since you approved it. Read it and approve again.",
  /** Recipients a change added or removed since the approval, by name (or address), as this screen saw it. */
  recipientsAdded: (names: string) => `Recipient added: ${names}.`,
  recipientsRemoved: (names: string) => `Recipient removed: ${names}.`,
  /** The mode changed: what applies now, and what does not. */
  modeNow: {
    send: "The reply is now to be sent, not saved as a draft.",
    provider_draft: "The reply is now to be saved as a draft, not sent.",
  } satisfies Record<DeliveryMode, string>,
  /** What else changed, after what could be named. */
  changedAlso: (parts: string) => `Also changed: ${parts}.`,
  /** The recipients changed and it can't be shown who: the owner is told to check them all. */
  recipientsUnknown: (count: number) =>
    `The recipients have changed, and it isn’t possible to show which. ${
      count === 0
        ? "Check the recipients"
        : count === 1
          ? "Check the recipient"
          : `Check all ${count} recipients`
    } before you approve again.`,
  /** Over the buttons once an approval was taken: what approving again covers, in a line. Parts are joined with " · ". */
  summaryTo: (count: number) =>
    count === 1 ? "To 1 recipient" : `To ${count} recipients`,
  summaryAdded: (count: number, names: string) => `${count} new: ${names}`,
  summaryRemoved: (count: number, names: string) =>
    `${count} removed: ${names}`,
  summaryUnknown: "changed since you approved",
  lapsed: "The approval ran out",
  lapsedBody: (when: string) =>
    `It held until ${when}. Nothing was sent. Read the reply and approve it again if it still holds.`,
  /** What a change touched, in a list after "Changed:". */
  partNames: {
    recipients: "the recipients",
    from: "the sender",
    subject: "the subject",
    thread: "the thread",
    text: "the text",
    files: "the attachments",
    delivery: "how it is delivered",
  } satisfies Record<DraftPart, string>,
  changedWhat: (parts: string) => `Changed: ${parts}.`,
  changedSince: (parts: string) => `Changed since you approved: ${parts}.`,
  approveAgain: "Read the draft and approve again.",
  /** After a field's name in the letter when it changed since the owner looked. */
  changedMark: "changed",
  /** At a recipient a change added since the approval, and one it took away (shown struck, not counted). */
  addedMark: "New recipient",
  removedMark: "Removed",
  /** The state line once a change has taken an approval: the review is due again. */
  stateWithdrawn: "Review again",
  stateLapsed: "Needs approving again",
  behind: "Couldn’t get the latest version",
  behindBody: "The draft may have changed, so nothing can be approved now.",
  /** The same once the reply is approved and the owner has been away: Claude may have done it meanwhile. */
  behindAway:
    "Something may have happened while you were away. Check before you ask Claude again.",
  /** The state line while the owner has just come back and the matter is read again. */
  fetching: "Getting the latest …",
  /**
   * The answer to a decision was lost: whether it was recorded is not known, so the state is checked, never tried again
   * blind. Said over the draft and on the matter's row in the queue.
   */
  unchecked: {
    approve: "Unclear whether the approval was recorded",
    revoke: "Unclear whether the withdrawal was recorded",
    reopen: "Unclear whether the draft was opened again",
  } satisfies Record<Decision, string>,
  /**
   * The same open outcome where the draft is only summed up (the matter's row, the state line, a card on Start): what
   * the reply waits for, with the decision named; the full question stands over the draft.
   */
  awaiting: "Awaiting confirmation",
  awaitingRow: {
    approve: "Approval awaiting confirmation",
    revoke: "Withdrawal awaiting confirmation",
    reopen: "Reopening awaiting confirmation",
  } satisfies Record<Decision, string>,
  uncheckedBody: {
    approve: "The connection to Sidekick broke after you confirmed.",
    revoke: "The connection to Sidekick broke before the answer came.",
    reopen: "The connection to Sidekick broke before the answer came.",
  } satisfies Record<Decision, string>,
  checkStatus: "Check status",
  checkingStatus: "Checking…",
  /** The check itself could not be made: the outcome is as open as before. */
  checkFailed: "Couldn’t check right now.",
  /** The check found nothing recorded. */
  notDone: "Not done",
  /** The check found the choice still being saved: it is asked again in a moment. */
  stillSaving: "Still saving …",
  /** The check found nothing recorded: the same choice can be sent again with the same key. */
  notRecorded: "It didn’t go through. It’s safe to try again.",
  approveFailed: "The approval wasn’t saved. Try again.",
  revokeFailed: "The approval is still there. Try again.",
  reopenFailed: "The draft couldn’t be opened. Try again.",
  /** Approved. */
  until: (when: string) => `holds until ${when}`,
  /** The label over the instruction when `approvedCode` is copied with it. */
  approvedCodeNote: "Copies with a code for this exact version",
  /** After an ask about a matter, for Claude: which matter. */
  matterCode: (itemId: string) => `(Sidekick matter ${itemId}.)`,
  matterCodeNote: "Copies with the matter’s code",
  revoke: "Withdraw approval",
  revoking: "Withdrawing…",
  asked: "Claude has your request. What happens shows here.",
  askFailed: "The request didn’t get through. Ask Claude in the conversation.",
  /** After the queue ring's name and its receipt, for a matter with a reply waiting: resolving it sends nothing. */
  resolveSendsNothing: "The reply is not sent.",
  resolvedDraftStays: "The draft stays, nothing was sent.",
  /** The same for a reply that is a draft at the service. */
  resolvedDraftedStays: (service: string) =>
    `The draft stays in ${service}, not sent.`,
  /** A sent reply that only Claude reported: "Sent" is said only once the service has been checked. */
  reportedSent: "Reported as sent",
  /** The queue row of a sent reply the service itself confirmed; `draftShort.sent` is only reported. */
  rowSent: "reply sent",
  /** On its way, and what became of it. */
  taken: (when: string) => `Claude took the text ${when}`,
  tried: (when: string) => `tried ${when}`,
  /** A draft that has been tried and is written on again. */
  changedAt: (time: string) => `changed ${time}`,
  evidence: {
    agent_reported: () => "according to Claude",
    source_verified: (service: string) => `checked in ${service}`,
  } satisfies Record<
    NonNullable<Delivery["evidence"]>,
    (service: string) => string
  >,
  askCheck: "Ask Claude to check",
  /** Saved as a draft at the service: it waits there for the owner, for as long as they like. */
  draftedTitle: (service: string) => `The reply is a draft in ${service}`,
  draftedBody:
    "It is not sent. You send it from there yourself. The text may have been changed there.",
  draftedFiles: (count: number): string =>
    count === 1
      ? "Check the attachment there too."
      : "Check the files there too.",
  /** Over the letter once the owner has decided: whose version Sidekick shows, since the text can change elsewhere. */
  approvedVersion: "The version you approved in Sidekick",
  /** On the matter's card: whose move the reply is, or that it was handed over and nothing is known yet. */
  turnDrafted: (service: string) => `Your turn: send it from ${service}`,
  handed: (time: string) => `Copied for Claude ${time}. No word yet.`,
  /** Only a sending was approved, and a draft is what was reported. */
  draftedInstead: "You approved that it was sent, but it was saved as a draft.",
  draftedNext:
    "Once you have sent it or thrown it away there, ask Claude to check, so that the matter says what happened.",
  openDrafted: (service: string) => `Open the draft in ${service}`,
  askDraftedText:
    "Check in the source whether the draft reply in the matter I have open in Communications has been sent or thrown away, and record what you find. Send nothing and save nothing new.",
  /** The same to copy where Claude can't be asked from here: the reply by its subject, and how to report it. */
  checkDraftedInstruction: (subject: string, via: string) =>
    `Check in the source whether my reply about “${subject}”, saved as a draft in ${via}, has been sent or thrown away. Record it in Sidekick as checked in the source only if you have seen it there. Send nothing. If you can’t tell, record nothing.`,
  /** Sent after it was a draft there. */
  sentFromDraft: (service: string) =>
    `The reply was first a draft in ${service}. The text may have been changed there before it was sent.`,
  /** Sent though the owner approved a draft, and no draft was ever reported. */
  beyondTitle: "The reply was sent, but you approved only a draft",
  beyondBody:
    "No saved draft was reported first. If you didn’t send it yourself, it went beyond your approval.",
  discardedTitle: (service: string) =>
    `The draft in ${service} was thrown away`,
  reopenHint: "Nothing goes again until you have read and approved it anew.",
  /** A file was too large: the reply holds another file only once Claude has put it there. */
  reopenSmaller:
    "Review the draft again and ask Claude to switch to a smaller file. Then approve it anew.",
  /** What was thrown away or failed has no text left to open. */
  reopenErased:
    "The text is erased, so the draft can’t be opened again. Discard it to write a new one.",
  reopening: "Opening…",
  openSent: "Open the sent message",
  openFailed: "The link couldn’t be opened from here.",
  /** A draft that was opened again while an earlier attempt is not settled, or turned out to be sent. */
  /** A reply discarded while nobody knew whether it went. */
  discardedUnknownBody: (service: string) =>
    `You discarded the draft, but the reply may have been sent. Check ${service} before you write to them again.`,
  earlierTitle: "An earlier attempt is unclear",
  earlierBody: (service: string) =>
    `Check ${service} to see if the reply is already there. Nothing more can be sent or saved as a draft until that is settled.`,
  earlierDraftedTitle: (service: string) =>
    `An earlier version is a draft in ${service}`,
  earlierDraftedBody:
    "Nothing more can be sent or saved until that one is sent or thrown away there.",
  earlierSentTitle: "An earlier version was sent",
  earlierSentBody:
    "This draft can’t be used again. Discard it and write a new one.",
  lockedTitle: "The reply has gone further",
  lockedBody:
    "Your text can’t be saved here any more. Copy it if you want to keep it.",
  /** The service inside a sentence. */
  services: serviceNamesEn satisfies Record<SourceKind, string>,
  otherService: "Another service",
  /** What Claude sends a reply through, inside a sentence: the owner's own connection to the service. */
  connections: {
    manual: "your connection",
    slack: "your Slack connection",
    gmail: "your Gmail connection",
    outlook: "your Outlook connection",
    teams: "your Teams connection",
    other: "your connection",
  } satisfies Record<SourceKind, string>,
  /** The one button while the letter has parts that have not been in view: it brings the next of them. */
  readOn: "Read on",
  reviewAgain: "Review the draft again",
  openThread: (service: string) => `Look in the thread in ${service}`,
  reopenAnyway: "Open the draft again",
  reopenTwice:
    "The reply may already have arrived. If it goes again, it can be sent twice. Nothing new can go until the first attempt has been checked.",
  askChange: "Ask Claude to change it",
  howChange: "What should change?",
  changeInstruction: (title: string, how: string) =>
    `Change the reply draft in the Sidekick matter “${title}”: ${how} Save it in Sidekick as ready for review. Send nothing.`,
  askWrite: "Ask Claude to write it",
  howWrite: "What should it say? (optional)",
  writeInstruction: (title: string, how: string) =>
    `Write a draft for the Sidekick matter “${title}”${how ? `: ${how}` : "."} Save it in Sidekick as ready for review. Send nothing.`,
  changeHead: "Change recipients and subject",
  toEach: "To, one address per line",
  headFailed: "Couldn’t save. Check the addresses and try again.",
  /** The draft moved on under the form, and its recipients and subject did not. */
  headAgain: "The draft changed meanwhile. Save again.",
  headConflict:
    "Nothing is overwritten. Choose which recipients and subject count.",
  headTheirs: (time: string) => `Claude’s recipients and subject · ${time}`,
  /** On the draft's card in the matter, while a change of them waits in the form. */
  headUnsaved: "Changed recipients or subject not saved",
  /** The draft it was written for can no longer take the change. */
  headLost: "Your change of recipients and subject wasn’t saved",
  headLostBody:
    "The draft was replaced or can no longer take the change. You wrote:",
  headLostDismiss: "Dismiss",
  /** Why "Mark as ready" waits. */
  headFirst: "Save or cancel the change of recipients and subject first.",
};

export type ApprovalLabels = typeof approvalEn;

export const approvalSv: ApprovalLabels = {
  to: "Till",
  toCount: (count) => `Till (${count})`,
  from: "Från",
  subject: "Ämne",
  about: "Svar på",
  threadDetails: "Tråddetaljer",
  toThread: "Svaret går i tråden",
  noSubject: "Inget angivet",
  noAccount: "kontot är inte angivet",
  matterThread: "Ärendets tråd",
  otherThread: "En annan tråd än ärendets",
  newMessage: "Nytt meddelande, inte ett svar",
  threadId: "Id",
  threadAccount: "Konto",
  threadInstance: "Arbetsyta",
  otherThreadTitle: "Svaret går till en annan tråd än ärendets",
  noThreadTitle: "Ärendet har ingen egen tråd att jämföra med",
  otherThreadBody:
    "Kontrollera länken, id:t och kontot under Svar på innan du godkänner.",
  textErased: "Texten och uppgifterna om eventuella bilagor är raderade.",
  delivery: "Leverans",
  hidden: "Texten innehåller osynliga tecken",
  hiddenReview: (names) =>
    `De skulle följa med utan att du ser dem, så svaret kan inte godkännas: ${names}. Be Claude skriva om texten.`,
  hiddenWrite: (names) =>
    `Den går inte att spara förrän de är borta: ${names}.`,
  removalTurns:
    "Tecken som vänder läsriktningen tas bort, så läs texten igen efteråt.",
  removalBreaks: "En ensam vagnretur blir en radbrytning.",
  removeHidden: "Ta bort dem",
  askRewrite: "Be Claude skriva om",
  askRewriteText:
    "Skriv om svaret i ärendet jag har öppet i Kommunikation utan osynliga tecken, och markera det som klart att granska.",
  approving: "Godkänner…",
  resolved: "Ärendet är löst. Öppna det igen för att godkänna svaret.",
  notHere:
    "Det går inte att godkänna här. Appen stöder det inte, eller så får anslutningen inte ändra något.",
  outdatedLead: "Appen behöver uppdateras.",
  outdatedHint:
    "Svaret innehåller något som den här versionen inte kan visa, så det går inte att godkänna här. I Claude: öppna rummet på nytt. På telefonen: installera den senaste versionen.",
  missingTitle: "Kan inte godkännas än",
  missing: (what) => `Saknas: ${what}.`,
  missingNames: { text: "text", service: "tjänst", recipient: "mottagare" },
  askFill: "Be Claude fylla i",
  askFillText:
    "Fyll i tjänst, konto och mottagare för svaret i ärendet jag har öppet i Kommunikation, och markera det som klart att granska.",
  changed: "Utkastet har ändrats",
  changedBody: "Läs det igen innan du godkänner.",
  seenChange: "Jag har sett ändringen",
  unseenHint: "Kvittera ändringen högst upp innan du godkänner.",
  leftOther: "Det här är inte svaret du såg",
  leftOtherBody: "Det ändrades innan det lämnade Sidekick. Läs det nedanför.",
  interrupted: "Inget godkändes",
  interruptedLead: "Utkastet ändrades medan du bekräftade.",
  interruptedBody:
    "Utkastet ändrades medan du bekräftade. Läs det igen innan du godkänner.",
  withdrawn: "Godkännandet gäller inte längre",
  withdrawnBody:
    "Utkastet har ändrats sedan du godkände det. Läs det och godkänn igen.",
  recipientsAdded: (names) => `Mottagare: ${names} lades till.`,
  recipientsRemoved: (names) => `Mottagare: ${names} togs bort.`,
  modeNow: {
    send: "Nu ska svaret skickas, inte läggas som utkast.",
    provider_draft: "Nu ska svaret läggas som utkast, inte skickas.",
  },
  changedAlso: (parts) => `Ändrat också: ${parts}.`,
  recipientsUnknown: (count) =>
    `Mottagarna har ändrats, och det går inte att visa vilka. ${
      count === 0
        ? "Kontrollera mottagarna"
        : count === 1
          ? "Kontrollera mottagaren"
          : `Kontrollera alla ${count} mottagarna`
    } innan du godkänner igen.`,
  summaryTo: (count) =>
    count === 1 ? "Till 1 mottagare" : `Till ${count} mottagare`,
  summaryAdded: (count, names) =>
    `${count} ${count === 1 ? "ny" : "nya"}: ${names}`,
  summaryRemoved: (count, names) =>
    `${count} ${count === 1 ? "borttagen" : "borttagna"}: ${names}`,
  summaryUnknown: "ändrade sedan du godkände",
  lapsed: "Godkännandet gick ut",
  lapsedBody: (when) =>
    `Det gällde till ${when}. Inget skickades. Läs svaret och godkänn det igen om det fortfarande stämmer.`,
  partNames: {
    recipients: "mottagarna",
    from: "avsändaren",
    subject: "ämnet",
    thread: "tråden",
    text: "texten",
    files: "bilagorna",
    delivery: "leveranssättet",
  },
  changedWhat: (parts) => `Ändrat: ${parts}.`,
  changedSince: (parts) => `Ändrat sedan du godkände: ${parts}.`,
  approveAgain: "Läs utkastet och godkänn igen.",
  changedMark: "ändrat",
  addedMark: "Ny mottagare",
  removedMark: "Borttagen",
  stateWithdrawn: "Granska igen",
  stateLapsed: "Behöver godkännas igen",
  behind: "Det senaste kunde inte hämtas",
  behindBody: "Utkastet kan ha ändrats, så inget går att godkänna just nu.",
  behindAway:
    "Det kan ha hänt något medan du var borta. Kontrollera innan du ber Claude igen.",
  fetching: "Hämtar det senaste …",
  unchecked: {
    approve: "Oklart om godkännandet registrerades",
    revoke: "Oklart om återkallandet registrerades",
    reopen: "Oklart om utkastet öppnades igen",
  },
  awaiting: "Inväntar besked",
  awaitingRow: {
    approve: "Inväntar besked om godkännandet",
    revoke: "Inväntar besked om återkallandet",
    reopen: "Inväntar besked om att öppna igen",
  },
  uncheckedBody: {
    approve: "Kontakten med Sidekick bröts efter bekräftelsen.",
    revoke: "Kontakten med Sidekick bröts innan svaret kom.",
    reopen: "Kontakten med Sidekick bröts innan svaret kom.",
  },
  checkStatus: "Kontrollera status",
  checkingStatus: "Kontrollerar…",
  checkFailed: "Det gick inte att kontrollera just nu.",
  notDone: "Inte genomfört",
  stillSaving: "Sparas fortfarande …",
  notRecorded: "Det gick inte igenom. Det är säkert att försöka igen.",
  approveFailed: "Godkännandet sparades inte. Försök igen.",
  revokeFailed: "Godkännandet finns kvar. Försök igen.",
  reopenFailed: "Utkastet kunde inte öppnas. Försök igen.",
  until: (when) => `gäller till ${when}`,
  approvedCodeNote: "Kopieras med kod för exakt denna version",
  matterCode: (itemId) => `(Sidekick-ärende ${itemId}.)`,
  matterCodeNote: "Kopieras med ärendets kod",
  revoke: "Återkalla godkännandet",
  revoking: "Återkallar…",
  asked: "Claude har fått frågan. Vad som händer syns här.",
  askFailed: "Frågan kom inte fram. Be Claude i samtalet.",
  resolveSendsNothing: "Svaret skickas inte.",
  resolvedDraftStays: "Utkastet ligger kvar, inget skickades.",
  resolvedDraftedStays: (service) =>
    `Utkastet ligger kvar i ${service}, inte skickat.`,
  reportedSent: "Rapporterat som skickat",
  rowSent: "svar skickat",
  taken: (when) => `Claude hämtade texten ${when}`,
  tried: (when) => `försök ${when}`,
  changedAt: (time) => `ändrat ${time}`,
  evidence: {
    agent_reported: () => "enligt Claude",
    source_verified: (service) => `kontrollerat i ${service}`,
  },
  askCheck: "Be Claude kontrollera",
  draftedTitle: (service) => `Svaret ligger som utkast i ${service}`,
  draftedBody:
    "Det är inte skickat. Du skickar det själv därifrån. Texten kan ha ändrats där.",
  draftedFiles: (count) =>
    count === 1
      ? "Kontrollera bilagan där också."
      : "Kontrollera bilagorna där också.",
  approvedVersion: "Versionen du godkände i Sidekick",
  turnDrafted: (service) => `Din tur: skicka det från ${service}`,
  handed: (time) => `Kopierat till Claude ${time}. Inget besked än.`,
  draftedInstead: "Du godkände att det skickades, men det lades som utkast.",
  draftedNext:
    "När du har skickat eller kastat det där, be Claude kontrollera det så att ärendet stämmer.",
  openDrafted: (service) => `Öppna utkastet i ${service}`,
  askDraftedText:
    "Kontrollera i källan om svarsutkastet i ärendet jag har öppet i Kommunikation har skickats eller kastats, och anteckna vad du ser. Skicka inget och lägg inget nytt utkast.",
  checkDraftedInstruction: (subject, via) =>
    `Kontrollera i källan om mitt svar om ”${subject}”, som ligger som utkast i ${via}, har skickats eller kastats. Anteckna det i Sidekick som kontrollerat i källan bara om du har sett det där. Skicka inget. Går det inte att avgöra, anteckna inget.`,
  sentFromDraft: (service) =>
    `Svaret låg först som utkast i ${service}. Texten kan ha ändrats där innan det skickades.`,
  beyondTitle: "Svaret skickades, men du godkände bara ett utkast",
  beyondBody:
    "Inget sparat utkast rapporterades först. Har du inte skickat det själv gick det utöver ditt godkännande.",
  discardedTitle: (service) => `Utkastet i ${service} kastades`,
  reopenSmaller:
    "Granska utkastet igen och be Claude byta till en mindre fil. Sedan godkänner du på nytt.",
  reopenErased:
    "Texten är raderad, så utkastet går inte att öppna igen. Kasta det för att skriva ett nytt.",
  reopenHint: "Inget går i väg igen förrän du har läst och godkänt på nytt.",
  reopening: "Öppnar…",
  openSent: "Öppna det skickade",
  openFailed: "Länken gick inte att öppna härifrån.",
  discardedUnknownBody: (service) =>
    `Du kasserade utkastet, men svaret kan ha skickats. Titta i ${service} innan du skriver till dem igen.`,
  earlierTitle: "Ett tidigare försök är oklart",
  earlierBody: (service) =>
    `Titta i ${service} om svaret redan finns där. Inget mer kan skickas eller läggas som utkast förrän det är utrett.`,
  earlierDraftedTitle: (service) =>
    `En tidigare version ligger som utkast i ${service}`,
  earlierDraftedBody:
    "Inget mer kan skickas eller sparas förrän det är skickat eller kastat där.",
  earlierSentTitle: "En tidigare version skickades",
  earlierSentBody:
    "Det här utkastet kan inte användas igen. Kasta det och skriv ett nytt.",
  lockedTitle: "Svaret har gått vidare",
  lockedBody:
    "Din text går inte att spara här längre. Kopiera den om du vill ha den kvar.",
  services: serviceNamesSv,
  otherService: "Annan tjänst",
  connections: {
    manual: "din koppling",
    slack: "din Slack-koppling",
    gmail: "din Gmail-koppling",
    outlook: "din Outlook-koppling",
    teams: "din Teams-koppling",
    other: "din koppling",
  },
  readOn: "Läs vidare",
  reviewAgain: "Granska utkastet igen",
  openThread: (service) => `Titta i tråden i ${service}`,
  reopenAnyway: "Öppna utkastet igen",
  reopenTwice:
    "Svaret kan redan ha kommit fram. Går det i väg igen kan det skickas två gånger. Inget nytt kan skickas förrän det första försöket är kontrollerat.",
  askChange: "Be Claude ändra",
  howChange: "Vad ska ändras?",
  changeInstruction: (title, how) =>
    `Ändra svarsutkastet i Sidekick-ärendet ”${title}”: ${how} Spara det i Sidekick som klart att granska. Skicka inget.`,
  askWrite: "Be Claude skriva",
  howWrite: "Vad ska det stå? (valfritt)",
  writeInstruction: (title, how) =>
    `Skriv ett utkast till Sidekick-ärendet ”${title}”${how ? `: ${how}` : "."} Spara det i Sidekick som klart att granska. Skicka inget.`,
  changeHead: "Ändra mottagare och ämne",
  toEach: "Till, en adress per rad",
  headFailed:
    "Det gick inte att spara. Kontrollera adresserna och försök igen.",
  headAgain: "Utkastet ändrades under tiden. Spara igen.",
  headConflict:
    "Inget är överskrivet. Välj vilka mottagare och vilket ämne som gäller.",
  headTheirs: (time) => `Claudes mottagare och ämne · ${time}`,
  headUnsaved: "Ändrade mottagare eller ämne är inte sparade",
  headLost: "Din ändring av mottagare och ämne sparades inte",
  headLostBody:
    "Utkastet har bytts ut eller tar inte emot ändringen längre. Du skrev:",
  headLostDismiss: "Ta bort",
  headFirst: "Spara eller avbryt ändringen av mottagare och ämne först.",
};
