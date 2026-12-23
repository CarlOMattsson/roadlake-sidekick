import type { DraftPart, Missing } from "./draft-state";
import type { Decision, Delivery, SourceKind } from "./transport";

/** How an approved reply goes out, as far as the draft says: in its thread, and through which service and account. */
export type SendRoute = { thread: boolean; via: string | null };

/**
 * The words of approving a reply and of what became of it (ADR-015 §3, §4). English is the type, Swedish the default;
 * labels.ts hands them on as `approval`. They promise no more than Sidekick knows, and only about this reply: approving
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
  textErased: "The text has been erased.",
  hidden: "The text contains invisible characters",
  hiddenReview: (names: string) =>
    `They would be sent without you seeing them, so the reply can’t be approved: ${names}. Ask Claude to write the text again.`,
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
  /** Waiting for the owner. */
  approve: "Approve draft",
  /** The button once a change took an earlier approval: a new decision, not the old one. */
  approveAgainButton: "Approve again",
  approving: "Approving…",
  /** Said in bold over the approve button: in many apps the last dark button sends. */
  approveLead: "Nothing is sent now.",
  /** `connection` is one of `connections`: what Claude sends this reply through. */
  approveHint: (connection: string) =>
    `You approve the draft here. The approval lasts 24 hours. Claude sends it through ${connection} when you ask.`,
  approveAgainHint: (connection: string) =>
    `A new approval lasts 24 hours. Claude sends it through ${connection} when you ask.`,
  resolved: "The matter is resolved. Open it again to approve the reply.",
  notHere:
    "You can’t approve here. This app doesn’t support it, or the connection may not change anything.",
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
  /** What else changed, after the recipients were named. */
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
  lapsed: "The approval expired after 24 hours",
  lapsedBody: "Read the text and approve again if it still holds.",
  /** What a change touched, in a list after "Changed:". */
  partNames: {
    recipients: "the recipients",
    from: "the sender",
    subject: "the subject",
    thread: "the thread",
    text: "the text",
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
  unsure: "It’s unclear whether your choice was saved",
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
  /** Said in bold once approved: the approval is not the sending, so the work is not done yet. */
  approvedLead: "The draft is approved. Not sent yet.",
  /** On the state line beside "Approved", until a sending is reported. */
  notSent: "Not sent",
  sendHint: (connection: string) =>
    `Ask Claude to send it through ${connection} while the approval holds.`,
  /**
   * Where this view cannot ask Claude (the phone): the same sentence naming the reply by its subject, then the exact
   * instruction to copy. The instruction changes nothing: only Claude's sending does, while the approval holds.
   */
  sendHintAbout: (subject: string, connection: string) =>
    `Ask Claude to send your approved reply about “${subject}” through ${connection} while the approval holds.`,
  /**
   * `route.thread`: it answers a thread; `route.via`: the service and account it goes out through ("Gmail · Private"),
   * as the draft's From line says it, or null when that is not known.
   */
  sendInstruction: (subject: string, route: SendRoute) =>
    `Get my approved reply about “${subject}” in Sidekick and send it${
      route.thread ? " in the same thread" : ""
    }${route.via ? ` through ${route.via}` : ""}.`,
  /**
   * After the instruction and the asks, for Claude: the matter's id and the start of the approved version's digest, so
   * two replies with one subject are not mixed up and an old copy cannot send a version approved no longer.
   */
  approvedCode: (itemId: string, digest: string) =>
    `(Sidekick matter ${itemId}, draft digest starting ${digest.slice(0, 12)}. Send nothing unless that version is still approved.)`,
  /** The label over the instruction when `approvedCode` is copied with it. */
  approvedCodeNote: "Copies with a code for this exact version",
  /** After an ask about a matter, for Claude: which matter. */
  matterCode: (itemId: string) => `(Sidekick matter ${itemId}.)`,
  revoke: "Withdraw approval",
  revoking: "Withdrawing…",
  askSend: "Ask Claude to send",
  askSendText:
    "Send the approved reply in the matter I have open in Communications.",
  asked: "Claude has your request. What happens shows here.",
  askFailed: "The request didn’t get through. Ask Claude in the conversation.",
  /** After the queue ring's name and its receipt, for a matter with a reply waiting: resolving it sends nothing. */
  resolveSendsNothing: "The reply is not sent.",
  resolvedDraftStays: "The draft stays, nothing was sent.",
  /** A sent reply that only Claude reported: "Sent" is said only once the service has been checked. */
  reportedSent: "Reported as sent",
  /** The queue row of a sent reply the service itself confirmed; `draftShort.sent` is only reported. */
  rowSent: "reply sent",
  /** On its way, and what became of it. */
  taken: (when: string) => `Claude took the text ${when}`,
  sendingHint: (service: string) =>
    `No outcome is reported yet. If it takes long, check ${service} before you try again.`,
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
  uncertainTitle: "It’s unclear whether the reply was sent",
  uncertainBody: (service: string) =>
    `Check ${service} to see if it got through before you try again. Otherwise it may be sent twice.`,
  askCheck: "Ask Claude to check",
  askCheckText:
    "Check in the source whether the reply in the matter I have open in Communications was sent, and record what you find. Don’t send it again.",
  failedTitle: "The reply wasn’t sent",
  failedWhy: {
    declined_by_user: () => "You said no when Claude was about to send.",
    connector_unavailable: (service: string) =>
      `Claude couldn’t reach your connection to ${service}.`,
    provider_error: (service: string) =>
      `The reply was refused when it was to go through ${service}.`,
    timeout: () => "It took too long.",
    other: () => "The reason is not known.",
  } satisfies Record<
    NonNullable<Delivery["error_code"]>,
    (service: string) => string
  >,
  reopenHint: "Open the draft again to change it. Then approve it again.",
  reopen: "Open again",
  reopening: "Opening…",
  openSent: "Open the sent message",
  openFailed: "The link couldn’t be opened from here.",
  /** A draft that was opened again while an earlier attempt is not settled, or turned out to be sent. */
  earlierTitle: "An earlier attempt is unclear",
  earlierBody: (service: string) =>
    `Check ${service} to see if the reply already got through. Nothing more can be sent until that is settled.`,
  earlierSentTitle: "An earlier version was sent",
  earlierSentBody:
    "This draft can’t be sent again. Discard it and write a new one.",
  lockedTitle: "The reply has gone further",
  lockedBody:
    "Your text can’t be saved here any more. Copy it if you want to keep it.",
  /** The service inside a sentence. */
  services: {
    manual: "the service",
    slack: "Slack",
    gmail: "Gmail",
    outlook: "Outlook",
    teams: "Teams",
    other: "the service",
  } satisfies Record<SourceKind, string>,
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
  textErased: "Texten är raderad.",
  hidden: "Texten innehåller osynliga tecken",
  hiddenReview: (names) =>
    `De skulle skickas utan att du ser dem, så svaret kan inte godkännas: ${names}. Be Claude skriva om texten.`,
  hiddenWrite: (names) =>
    `Den går inte att spara förrän de är borta: ${names}.`,
  removalTurns:
    "Tecken som vänder läsriktningen tas bort, så läs texten igen efteråt.",
  removalBreaks: "En ensam vagnretur blir en radbrytning.",
  removeHidden: "Ta bort dem",
  askRewrite: "Be Claude skriva om",
  askRewriteText:
    "Skriv om svaret i ärendet jag har öppet i Kommunikation utan osynliga tecken, och markera det som klart att granska.",
  approve: "Godkänn utkast",
  approveAgainButton: "Godkänn igen",
  approving: "Godkänner…",
  approveLead: "Inget skickas nu.",
  approveHint: (connection) =>
    `Du godkänner utkastet här. Godkännandet gäller i 24 timmar. Claude skickar det via ${connection} när du ber om det.`,
  approveAgainHint: (connection) =>
    `Ett nytt godkännande gäller i 24 timmar. Claude skickar det via ${connection} när du ber om det.`,
  resolved: "Ärendet är löst. Öppna det igen för att godkänna svaret.",
  notHere:
    "Det går inte att godkänna här. Appen stöder det inte, eller så får anslutningen inte ändra något.",
  missingTitle: "Kan inte godkännas än",
  missing: (what) => `Saknas: ${what}.`,
  missingNames: { text: "text", service: "tjänst", recipient: "mottagare" },
  askFill: "Be Claude fylla i",
  askFillText:
    "Fyll i tjänst, konto och mottagare för svaret i ärendet jag har öppet i Kommunikation, och markera det som klart att granska.",
  changed: "Utkastet har ändrats",
  changedBody: "Läs det igen innan du godkänner.",
  interrupted: "Inget godkändes",
  interruptedLead: "Utkastet ändrades medan du bekräftade.",
  interruptedBody:
    "Utkastet ändrades medan du bekräftade. Läs det igen innan du godkänner.",
  withdrawn: "Godkännandet gäller inte längre",
  withdrawnBody:
    "Utkastet har ändrats sedan du godkände det. Läs det och godkänn igen.",
  recipientsAdded: (names) => `Mottagare: ${names} lades till.`,
  recipientsRemoved: (names) => `Mottagare: ${names} togs bort.`,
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
  lapsed: "Godkännandet gick ut efter 24 timmar",
  lapsedBody: "Läs texten och godkänn igen om den fortfarande gäller.",
  partNames: {
    recipients: "mottagarna",
    from: "avsändaren",
    subject: "ämnet",
    thread: "tråden",
    text: "texten",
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
  unsure: "Det är oklart om ditt val sparades",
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
  approvedLead: "Utkastet är godkänt. Inget är skickat än.",
  notSent: "Inte skickat",
  sendHint: (connection) =>
    `Be Claude skicka det via ${connection} medan godkännandet gäller.`,
  sendHintAbout: (subject, connection) =>
    `Be Claude skicka ditt godkända svar om ”${subject}” via ${connection} medan godkännandet gäller.`,
  sendInstruction: (subject, route) =>
    `Hämta mitt godkända svar om ”${subject}” i Sidekick och skicka det${
      route.thread ? " i samma tråd" : ""
    }${route.via ? ` via ${route.via}` : ""}.`,
  approvedCode: (itemId, digest) =>
    `(Sidekick-ärende ${itemId}, utkastets digest börjar ${digest.slice(0, 12)}. Skicka inget om inte just den versionen fortfarande är godkänd.)`,
  approvedCodeNote: "Kopieras med kod för exakt denna version",
  matterCode: (itemId) => `(Sidekick-ärende ${itemId}.)`,
  revoke: "Återkalla",
  revoking: "Återkallar…",
  askSend: "Be Claude skicka",
  askSendText:
    "Skicka det godkända svaret i ärendet jag har öppet i Kommunikation.",
  asked: "Claude har fått frågan. Vad som händer syns här.",
  askFailed: "Frågan kom inte fram. Be Claude i samtalet.",
  resolveSendsNothing: "Svaret skickas inte.",
  resolvedDraftStays: "Utkastet ligger kvar, inget skickades.",
  reportedSent: "Rapporterat som skickat",
  rowSent: "svar skickat",
  taken: (when) => `Claude hämtade texten ${when}`,
  sendingHint: (service) =>
    `Inget utfall är rapporterat än. Dröjer det, titta i ${service} innan du försöker igen.`,
  tried: (when) => `försök ${when}`,
  changedAt: (time) => `ändrat ${time}`,
  evidence: {
    agent_reported: () => "enligt Claude",
    source_verified: (service) => `kontrollerat i ${service}`,
  },
  uncertainTitle: "Det är oklart om svaret skickades",
  uncertainBody: (service) =>
    `Titta i ${service} om det kom fram innan du försöker igen. Annars kan det skickas två gånger.`,
  askCheck: "Be Claude kontrollera",
  askCheckText:
    "Kontrollera i källan om svaret i ärendet jag har öppet i Kommunikation skickades, och anteckna vad du ser. Skicka det inte igen.",
  failedTitle: "Svaret skickades inte",
  failedWhy: {
    declined_by_user: () => "Du sa nej när Claude skulle skicka.",
    connector_unavailable: (service) =>
      `Claude nådde inte din koppling till ${service}.`,
    provider_error: (service) =>
      `Svaret nekades när det skulle skickas via ${service}.`,
    timeout: () => "Det tog för lång tid.",
    other: () => "Orsaken är inte känd.",
  },
  reopenHint:
    "Öppna utkastet igen för att ändra det. Sedan godkänner du på nytt.",
  reopen: "Öppna igen",
  reopening: "Öppnar…",
  openSent: "Öppna det skickade",
  openFailed: "Länken gick inte att öppna härifrån.",
  earlierTitle: "Ett tidigare försök är oklart",
  earlierBody: (service) =>
    `Titta i ${service} om svaret redan kom fram. Inget mer kan skickas förrän det är utrett.`,
  earlierSentTitle: "En tidigare version skickades",
  earlierSentBody:
    "Det här utkastet kan inte skickas igen. Kasta det och skriv ett nytt.",
  lockedTitle: "Svaret har gått vidare",
  lockedBody:
    "Din text går inte att spara här längre. Kopiera den om du vill ha den kvar.",
  services: {
    manual: "tjänsten",
    slack: "Slack",
    gmail: "Gmail",
    outlook: "Outlook",
    teams: "Teams",
    other: "tjänsten",
  },
  otherService: "Annan tjänst",
  connections: {
    manual: "din koppling",
    slack: "din Slack-koppling",
    gmail: "din Gmail-koppling",
    outlook: "din Outlook-koppling",
    teams: "din Teams-koppling",
    other: "din koppling",
  },
};
