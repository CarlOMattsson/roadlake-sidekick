import type { Delivery, DeliveryMode } from "./transport";

/** How an approved reply goes out, as far as the draft says: in its thread, and through which service and account. */
export type SendRoute = { thread: boolean; via: string | null };

/** What the words of a mode name: the owner's connection, the service in a sentence, and how many files go along. */
export type Via = { connection: string; service: string; files: number };

type FailedWhy = Record<
  NonNullable<Delivery["error_code"]>,
  (service: string) => string
>;

/**
 * Everything the room says that depends on what an approval allows (ADR-015): that Claude sends the reply, or that Claude
 * saves it as a draft at the service, which the owner sends. Each mode has the whole set, so a sentence of one is never
 * put together with a button of the other. Sidekick itself neither sends nor saves anything, and no sentence says so.
 */
export type ModeWords = {
  /** The letter's row that names it, before the text. */
  delivery: (service: string) => string;
  /** The same in short, on the matter's card. */
  deliveryShort: string;
  /** While the draft is written: what happens from here. */
  note: string;
  approve: string;
  /** The button once a change took an earlier approval: a new decision, not the old one. */
  approveAgain: string;
  /** In bold over the approve button: in many apps the last dark button sends. */
  approveLead: string;
  approveHint: (via: Via) => string;
  approveAgainHint: (via: Via) => string;
  /** In bold once approved: the approval is not the deed, so the work is not done yet. */
  approvedLead: string;
  /** On the matter's card once approved: whose move it is, and which. */
  turn: string;
  /** What to ask Claude for now, where the view has a button for it. */
  askHint: (via: Via) => string;
  /**
   * Where the view cannot ask Claude (the phone): the same naming the reply by its subject, then the exact instruction to
   * copy (`instruction`), which changes nothing by itself.
   */
  askHintAbout: (subject: string, via: Via) => string;
  /**
   * `route.thread`: it answers a thread; `route.via`: the service and account it goes out through ("Gmail · Private"),
   * as the draft's From line says it, or null when that is not known.
   */
  instruction: (subject: string, route: SendRoute, files: number) => string;
  /**
   * After the instruction and the asks, for Claude: the matter's id and the start of the approved version's digest, so
   * two replies with one subject are not mixed up and an old copy cannot use a version approved no longer.
   */
  approvedCode: (itemId: string, digest: string) => string;
  ask: string;
  askText: (via: Via) => string;
  /** Claude has taken the text and nothing is reported yet. */
  pendingHint: (service: string) => string;
  uncertainTitle: string;
  uncertainBody: (service: string) => string;
  askCheckText: string;
  failedTitle: string;
  failedWhy: FailedWhy;
};

const digestStart = (digest: string) => digest.slice(0, 12);

/** After an instruction to Claude: only the files that were approved, counted and never named (names are not copied). */
const onlyFilesEn = (files: number) =>
  files === 0
    ? ""
    : files === 1
      ? " Attach exactly the approved attachment. If you don’t have it, stop and tell me."
      : ` Attach exactly the ${files} approved attachments. If you don’t have them, stop and tell me.`;
const onlyFilesSv = (files: number) =>
  files === 0
    ? ""
    : files === 1
      ? " Bifoga exakt den godkända bilagan. Har du den inte, låt bli och säg till."
      : ` Bifoga exakt de ${files} godkända bilagorna. Har du dem inte, låt bli och säg till.`;
/** Inside a sentence: "the reply with 2 attachments". */
const withFilesEn = (files: number) =>
  files === 0
    ? ""
    : ` with ${files} ${files === 1 ? "attachment" : "attachments"}`;
const withFilesSv = (files: number) =>
  files === 0 ? "" : ` med ${files} ${files === 1 ? "bilaga" : "bilagor"}`;

const failedWhyEn: FailedWhy = {
  declined_by_user: () => "You said no when Claude was about to send.",
  connector_unavailable: (service) =>
    `Claude couldn’t reach your connection to ${service}.`,
  provider_error: (service) =>
    `The reply was refused when it was to go through ${service}.`,
  timeout: () => "It took too long.",
  attachment_too_large: (service) =>
    `An attachment is too large for ${service}.`,
  draft_discarded: () => "Nothing was sent.",
  other: () => "The reason is not known.",
};
const failedWhySv: FailedWhy = {
  declined_by_user: () => "Du sa nej när Claude skulle skicka.",
  connector_unavailable: (service) =>
    `Claude nådde inte din koppling till ${service}.`,
  provider_error: (service) =>
    `Svaret nekades när det skulle skickas via ${service}.`,
  timeout: () => "Det tog för lång tid.",
  attachment_too_large: (service) => `En bilaga är för stor för ${service}.`,
  draft_discarded: () => "Inget skickades.",
  other: () => "Orsaken är inte känd.",
};

export const modeEn: Record<DeliveryMode, ModeWords> = {
  send: {
    delivery: () => "Claude sends the reply",
    deliveryShort: "Claude sends",
    note: "Nothing is sent from here. You approve the reply here when it is ready, and Claude sends it through your connection when you ask.",
    approve: "Approve for sending",
    approveAgain: "Approve again for sending",
    approveLead: "Nothing is sent now.",
    approveHint: ({ connection, files }) =>
      `You approve the reply${withFilesEn(files)}. The approval lasts 24 hours. Claude sends it through ${connection} when you ask.`,
    approveAgainHint: ({ connection, files }) =>
      `A new approval lasts 24 hours. Claude sends the reply${withFilesEn(files)} through ${connection} when you ask.`,
    approvedLead: "You approved that Claude sends the reply. Not sent yet.",
    turn: "Your turn: ask Claude to send it",
    askHint: ({ connection }) =>
      `Ask Claude to send it through ${connection} while the approval holds.`,
    askHintAbout: (subject, { connection }) =>
      `Ask Claude to send your approved reply about “${subject}” through ${connection} while the approval holds.`,
    instruction: (subject, route, files) =>
      `Get my approved reply about “${subject}” in Sidekick and send it${
        route.thread ? " in the same thread" : ""
      }${route.via ? ` through ${route.via}` : ""}.${onlyFilesEn(files)}`,
    approvedCode: (itemId, digest) =>
      `(Sidekick matter ${itemId}, draft digest starting ${digestStart(digest)}. Send nothing unless that version is still approved.)`,
    ask: "Ask Claude to send",
    askText: ({ files }) =>
      `Send the approved reply in the matter I have open in Communications.${onlyFilesEn(files)}`,
    pendingHint: (service) =>
      `No outcome is reported yet. If it takes long, check ${service} before you try again.`,
    uncertainTitle: "It’s unclear whether the reply was sent",
    uncertainBody: (service) =>
      `Check ${service} to see if it got through before you try again. Otherwise it may be sent twice.`,
    askCheckText:
      "Check in the source whether the reply in the matter I have open in Communications was sent, and record what you find. Don’t send it again.",
    failedTitle: "The reply wasn’t sent",
    failedWhy: failedWhyEn,
  },
  provider_draft: {
    delivery: (service) =>
      `Claude saves it as a draft in ${service}, you send it`,
    deliveryShort: "To be saved as a draft",
    note: "Nothing is sent from here. You approve the reply here when it is ready, Claude saves it as a draft at the service when you ask, and you send it from there.",
    approve: "Approve for saving as draft",
    approveAgain: "Approve again for saving as draft",
    approveLead: "Claude does not send the reply.",
    approveHint: ({ service, files }) =>
      `You approve that Claude saves it${withFilesEn(files)} as a draft in ${service} when you ask. You send it from there yourself. The approval lasts 24 hours.`,
    approveAgainHint: ({ service, files }) =>
      `A new approval lasts 24 hours. Claude saves the reply${withFilesEn(files)} as a draft in ${service} when you ask, and you send it yourself.`,
    approvedLead:
      "You approved that Claude saves the reply as a draft. Not saved yet.",
    turn: "Your turn: ask Claude to save the draft",
    askHint: ({ service }) =>
      `Ask Claude to save it as a draft in ${service} while the approval holds. You send it from there yourself.`,
    askHintAbout: (subject, { service }) =>
      `Ask Claude to save your approved reply about “${subject}” as a draft in ${service} while the approval holds. You send it from there yourself.`,
    instruction: (subject, route, files) =>
      `Get my approved reply about “${subject}” in Sidekick and save it as a draft${
        route.thread ? " in the same thread" : ""
      }${route.via ? ` in ${route.via}` : ""}. Don’t send it.${onlyFilesEn(files)}`,
    approvedCode: (itemId, digest) =>
      `(Sidekick matter ${itemId}, draft digest starting ${digestStart(digest)}. Save no draft unless that version is still approved, and send nothing.)`,
    ask: "Ask Claude to save as draft",
    askText: ({ service, files }) =>
      `Save the approved reply in the matter I have open in Communications as a draft in ${service}. Don’t send it.${onlyFilesEn(files)}`,
    pendingHint: (service) =>
      `No outcome is reported yet. If it takes long, look among the drafts in ${service} before you try again.`,
    uncertainTitle: "It’s unclear whether the draft was saved",
    uncertainBody: (service) =>
      `Look in ${service}, both among drafts and sent messages, before you try again. Otherwise the reply may be there twice.`,
    askCheckText:
      "Check in the source whether the reply in the matter I have open in Communications was saved as a draft or sent, and record what you find. Save nothing new and send nothing.",
    failedTitle: "The reply wasn’t saved as a draft",
    failedWhy: {
      ...failedWhyEn,
      declined_by_user: () => "You said no when Claude was about to save it.",
      provider_error: (service) =>
        `The draft was refused when it was to be saved in ${service}.`,
    },
  },
};

export const modeSv: typeof modeEn = {
  send: {
    delivery: () => "Claude skickar svaret",
    deliveryShort: "Claude skickar",
    note: "Inget skickas härifrån. Du godkänner svaret här när det är klart. Claude skickar det via din koppling när du ber om det.",
    approve: "Godkänn att skicka",
    approveAgain: "Godkänn igen att skicka",
    approveLead: "Inget skickas nu.",
    approveHint: ({ connection, files }) =>
      `Du godkänner svaret${withFilesSv(files)}. Godkännandet gäller i 24 timmar. Claude skickar det via ${connection} när du ber om det.`,
    approveAgainHint: ({ connection, files }) =>
      `Ett nytt godkännande gäller i 24 timmar. Claude skickar svaret${withFilesSv(files)} via ${connection} när du ber om det.`,
    approvedLead:
      "Du har godkänt att Claude skickar svaret. Inget är skickat än.",
    turn: "Din tur: be Claude skicka det",
    askHint: ({ connection }) =>
      `Be Claude skicka det via ${connection} medan godkännandet gäller.`,
    askHintAbout: (subject, { connection }) =>
      `Be Claude skicka ditt godkända svar om ”${subject}” via ${connection} medan godkännandet gäller.`,
    instruction: (subject, route, files) =>
      `Hämta mitt godkända svar om ”${subject}” i Sidekick och skicka det${
        route.thread ? " i samma tråd" : ""
      }${route.via ? ` via ${route.via}` : ""}.${onlyFilesSv(files)}`,
    approvedCode: (itemId, digest) =>
      `(Sidekick-ärende ${itemId}, utkastets digest börjar ${digestStart(digest)}. Skicka inget om inte just den versionen fortfarande är godkänd.)`,
    ask: "Be Claude skicka",
    askText: ({ files }) =>
      `Skicka det godkända svaret i ärendet jag har öppet i Kommunikation.${onlyFilesSv(files)}`,
    pendingHint: (service) =>
      `Inget utfall är rapporterat än. Dröjer det, titta i ${service} innan du försöker igen.`,
    uncertainTitle: "Det är oklart om svaret skickades",
    uncertainBody: (service) =>
      `Titta i ${service} om det kom fram innan du försöker igen. Annars kan det skickas två gånger.`,
    askCheckText:
      "Kontrollera i källan om svaret i ärendet jag har öppet i Kommunikation skickades, och anteckna vad du ser. Skicka det inte igen.",
    failedTitle: "Svaret skickades inte",
    failedWhy: failedWhySv,
  },
  provider_draft: {
    delivery: (service) => `Läggs som utkast i ${service}, du skickar själv`,
    deliveryShort: "Läggs som utkast",
    note: "Inget skickas härifrån. Du godkänner svaret här när det är klart. Claude lägger det som utkast i tjänsten när du ber om det, och du skickar det därifrån.",
    approve: "Godkänn att lägga som utkast",
    approveAgain: "Godkänn igen att lägga som utkast",
    approveLead: "Claude skickar inte svaret.",
    approveHint: ({ service, files }) =>
      `Du godkänner att Claude lägger det${withFilesSv(files)} som utkast i ${service} när du ber om det. Du skickar det själv därifrån. Godkännandet gäller i 24 timmar.`,
    approveAgainHint: ({ service, files }) =>
      `Ett nytt godkännande gäller i 24 timmar. Claude lägger svaret${withFilesSv(files)} som utkast i ${service} när du ber om det, och du skickar det själv.`,
    approvedLead:
      "Du har godkänt att Claude lägger svaret som utkast. Inget är sparat än.",
    turn: "Din tur: be Claude lägga utkastet",
    askHint: ({ service }) =>
      `Be Claude lägga det som utkast i ${service} medan godkännandet gäller. Du skickar det själv därifrån.`,
    askHintAbout: (subject, { service }) =>
      `Be Claude lägga ditt godkända svar om ”${subject}” som utkast i ${service} medan godkännandet gäller. Du skickar det själv därifrån.`,
    instruction: (subject, route, files) =>
      `Hämta mitt godkända svar om ”${subject}” i Sidekick och lägg det som utkast${
        route.thread ? " i samma tråd" : ""
      }${route.via ? ` i ${route.via}` : ""}. Skicka det inte.${onlyFilesSv(files)}`,
    approvedCode: (itemId, digest) =>
      `(Sidekick-ärende ${itemId}, utkastets digest börjar ${digestStart(digest)}. Lägg inget utkast om inte just den versionen fortfarande är godkänd, och skicka inget.)`,
    ask: "Be Claude lägga som utkast",
    askText: ({ service, files }) =>
      `Lägg det godkända svaret i ärendet jag har öppet i Kommunikation som utkast i ${service}. Skicka det inte.${onlyFilesSv(files)}`,
    pendingHint: (service) =>
      `Inget utfall är rapporterat än. Dröjer det, titta bland utkasten i ${service} innan du försöker igen.`,
    uncertainTitle: "Det är oklart om utkastet sparades",
    uncertainBody: (service) =>
      `Titta i ${service}, både bland utkast och skickat, innan du försöker igen. Annars kan svaret finnas där två gånger.`,
    askCheckText:
      "Kontrollera i källan om svaret i ärendet jag har öppet i Kommunikation lades som utkast eller skickades, och anteckna vad du ser. Lägg inget nytt och skicka inget.",
    failedTitle: "Svaret lades inte som utkast",
    failedWhy: {
      ...failedWhySv,
      declined_by_user: () => "Du sa nej när Claude skulle lägga utkastet.",
      provider_error: (service) =>
        `Utkastet nekades när det skulle sparas i ${service}.`,
    },
  },
};
