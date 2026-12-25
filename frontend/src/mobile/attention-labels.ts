import type { AppLocale } from "@/features/mcp-apps/app-locale";
import type {
  AttentionAdvice,
  AttentionGapReason,
  AttentionTotals,
} from "./attention-native";

/**
 * The texts of the interruptions screen (attention-screen.tsx). The types make the Swedish and English sets identical;
 * Swedish is the default. The facts of the disclosure are what the owner agrees to before Android's own setting
 * opens (ADR-017 section 9): they say all that the phone reads and keeps, and change only when that does.
 *
 * An interruption is a sound or a vibration, a notification is one that came, with or without. One notification can
 * sound more than once, so the two numbers are never written as a part of each other ("12 of 20").
 */
export type AttentionLabels = {
  dateLocale: string;
  /** The row in the settings and the screen's title. */
  title: string;
  loading: string;
  failed: string;
  unsupported: string;
  intro: string;
  facts: readonly { heading: string; text: string }[];
  /** What Android's own warning says, and why it says more than Sidekick does. */
  androidWarns: string;
  openAccess: string;
  notNow: string;
  restrictedQuestion: string;
  restrictedSteps: string;
  openAppInfo: string;
  /** The folded disclosure once access has been given. */
  aboutHeading: string;
  /** The state line while the phone counts; `early` in the first week, when there is no pattern yet. */
  collecting: (since: string | undefined, early: boolean) => string;
  connecting: string;
  connectingSlow: string;
  paused: (since: string | undefined) => string;
  revoked: (since: string | undefined) => string;
  giveAccessAgain: string;
  startAgain: string;
  /** The counts cannot be read, so nothing is counted either. */
  storeUnread: string;
  /** The counts are there and go on, but the latest of them could not be written. */
  storeUnsaved: string;
  full: string;
  /** Counting, and nothing has come yet. */
  empty: string;
  /** Not counting, and nothing was counted this week. */
  nothingCounted: string;
  periodLabel: string;
  today: string;
  week: string;
  /** The names of the two figures, in the number of the count, and what each of them is. */
  interruptions: (count: number) => string;
  interruptionsMeaning: string;
  received: (count: number) => string;
  receivedMeaning: string;
  protected: (count: number) => string;
  sourcesHeading: string;
  adviceBasis: string;
  noAdvice: string;
  noneLoud: { today: string; week: string };
  /** `capped` when the phone may have more apps than it sent. */
  showAll: (count: number, capped: boolean) => string;
  /** The phone sends a bounded list; the figures above it cover everything. */
  capped: (sources: number) => string;
  showFewer: string;
  /** With the names of the channels, those that have one. */
  couldSilence: (channels: readonly (string | undefined)[]) => string;
  leaveAlone: (reason: string) => string;
  reasons: Record<Exclude<AttentionAdvice, "could_collect">, string>;
  /** An app's one row for its conversations and whatever else is counted without a channel. */
  conversations: string;
  conversationsTogether: string;
  /** An app's notifications outside its named channels, beside those that have a name. */
  otherChannel: string;
  /**
   * Always the seven days, which the suggestion rests on; `named` says so, while today's numbers are shown. A row can
   * have sounded without a notification of its own (a group's summary): then only that is said.
   */
  evidence: (week: AttentionTotals, opened: number, named: boolean) => string;
  silenceHow: string;
  channelSettings: string;
  channelSettingsFor: (name: string) => string;
  changedNote: string;
  settingsFailed: string;
  gapsSummary: (count: number) => string;
  gapsHelp: string;
  gapReasons: Record<AttentionGapReason, string>;
  gapOngoing: (from: string) => string;
  watchHeading: string;
  watchMeaning: string;
  sendTest: string;
  testSent: string;
  testBlocked: string;
  openNotificationSettings: string;
  countingHeading: string;
  stopMeaning: string;
  stop: string;
  accessSettings: string;
  deleteHeading: string;
  deleteAll: string;
  deleteQuestion: string;
  deleteKeepsCounting: string;
  deleteKeepsStopped: string;
  deleteConfirm: string;
  deleted: string;
  cancel: string;
  deleteFailed: string;
  actionFailed: string;
};

const sv: AttentionLabels = {
  dateLocale: "sv-SE",
  title: "Avbrott",
  loading: "Läser…",
  failed: "Avbrotten kunde inte läsas.",
  unsupported: "Det här kräver Android 10 eller nyare.",
  intro:
    "Se vilka appar som stör mest. Sidekick räknar, och efter en vecka syns ett mönster.",
  facts: [
    {
      heading: "Läses",
      text: "Vilken app och kanal (typ av avisering) det gäller, om den lät eller vibrerade och om du öppnade den. Text och namn i den läses bara för stunden, för att känna igen koder, banker, säkerhet och konversationer.",
    },
    {
      heading: "Sparas",
      text: "Antal aviseringar, avbrott och öppnade per dag, app och kanal, och tider då inget räknades. Allt ligger krypterat i den här telefonen tills du raderar det.",
    },
    {
      heading: "Sparas inte",
      text: "Text, rubriker och avsändare. Konversationer räknas bara per app, eftersom deras kanal ofta heter som en person. Den känns igen på ett avtryck, inte på namnet. Döper en app någon annan kanal efter en person kan det namnet ändå sparas.",
    },
    {
      heading: "Rörs inte",
      text: "Ingen avisering tas bort, fördröjs, tystas eller ändras. Samtal, larm, koder, bank, säkerhet och pågående aktiviteter räknas bara som ett antal utan app.",
    },
    {
      heading: "Stannar här",
      text: "Inget skickas till servern eller till Claude i den här versionen.",
    },
    {
      heading: "Du styr",
      text: "När räkningen är på kan du längst ned på den här sidan stoppa den, radera siffrorna eller ta bort åtkomsten. Siffrorna finns kvar tills du raderar dem, även om du kopplar från telefonen.",
    },
  ],
  androidWarns:
    "Android varnar för att åtkomsten låter en app läsa och ta bort alla aviseringar. Sidekick gör bara det som står här.",
  openAccess: "Öppna Androids inställning",
  notNow: "Inte nu",
  restrictedQuestion: "Säger Android att inställningen är begränsad?",
  restrictedSteps:
    "Öppna appinformationen, tryck på menyn med tre punkter och välj Tillåt begränsade inställningar. Försök sedan igen.",
  openAppInfo: "Öppna appinformationen",
  aboutHeading: "Vad som läses och sparas",
  collecting: (since, early) =>
    `${since ? `Räknar sedan ${since}.` : "Räknar."}${early ? " Efter en vecka syns ett mönster." : ""} Siffrorna stannar i telefonen.`,
  connecting: "Åtkomsten är på. Väntar på att Android kopplar in Sidekick…",
  connectingSlow:
    "Android har inte kopplat in Sidekick än. Slå av åtkomsten och slå på den igen.",
  paused: (since) =>
    `Räkningen är stoppad${since ? ` sedan ${since}` : ""}. Siffrorna finns kvar.`,
  revoked: (since) =>
    `Sidekick har inte längre åtkomst till aviseringar. ${since ? `Inget har räknats sedan ${since}.` : "Inget räknas."}`,
  giveAccessAgain: "Ge åtkomst igen",
  startAgain: "Börja räkna igen",
  storeUnread: "Siffrorna kan inte läsas just nu, så inget räknas.",
  storeUnsaved:
    "Siffrorna kan inte sparas just nu. De senaste kan gå förlorade.",
  full: "Lagret är fullt, så en del räknas inte. Radera siffrorna längst ned för att börja om.",
  empty: "Inget har räknats än. Nästa avisering från en app syns här.",
  nothingCounted: "Inget har räknats de senaste 7 dagarna.",
  periodLabel: "Period",
  today: "Idag",
  week: "7 dagar",
  interruptions: () => "avbrott",
  interruptionsMeaning: "lät eller vibrerade",
  received: (count) => (count === 1 ? "avisering" : "aviseringar"),
  receivedMeaning: "kom, med eller utan ljud",
  protected: (count) =>
    `Utöver det ${count} från samtal, larm, koder, bank, säkerhet och pågående aktiviteter. De räknas utan app.`,
  sourcesHeading: "Stör mest",
  adviceBasis: "Förslagen bygger på sju dagar. Inget ändras av sig självt.",
  noAdvice: "Inget förslag på något att tysta just nu.",
  noneLoud: {
    today: "Inget avbrott idag.",
    week: "Inget avbrott på 7 dagar.",
  },
  showAll: (count, capped) =>
    capped ? `Visa ${count} appar` : `Visa alla ${count} appar`,
  capped: (sources) =>
    `Listan rymmer ${sources} appar och kanaler. Siffrorna överst räknar alla.`,
  showFewer: "Visa färre",
  couldSilence: (channels) =>
    channels.length > 1
      ? `Kan tystas: ${channels.length} kanaler`
      : channels[0]
        ? `Kan tystas: ${channels[0]}`
        : "Kan tystas",
  leaveAlone: (reason) => `Låt vara: ${reason}`,
  reasons: {
    conversation: "konversationer",
    time_bound: "kalender eller påminnelse",
    carries_codes: "sms-appen får koder",
    rare: "avbryter sällan",
    often_opened: "du öppnar dem ofta",
  },
  conversations: "Konversationer och övrigt",
  conversationsTogether:
    "Räknas ihop för hela appen. Ändra öppnar appens inställningar.",
  otherChannel: "Övriga aviseringar",
  evidence: ({ received, interruptions }, opened, named) =>
    `${named ? "7\u00a0dagar: " : ""}${interruptions}\u00a0avbrott${received === 0 ? "" : `\u00a0· ${received}\u00a0${received === 1 ? "avisering" : "aviseringar"}\u00a0· ${opened === 0 ? "ingen\u00a0öppnad" : opened === 1 ? "1\u00a0öppnad" : `${opened}\u00a0öppnade`}`}`,
  silenceHow: "Tystar du dem i Android kommer de ändå, utan ljud.",
  channelSettings: "Ändra",
  channelSettingsFor: (name) => `Ändra i Android: ${name}`,
  changedNote: "Ändrade du något? Det märks i siffrorna från och med nu.",
  settingsFailed: "Inställningen kunde inte öppnas.",
  gapsSummary: (count) =>
    `${count} ${count === 1 ? "lucka" : "luckor"} senaste 7 dagarna`,
  gapsHelp: "Under de här tiderna kan aviseringar ha kommit utan att räknas.",
  gapReasons: {
    restart: "Sidekick eller telefonen startades om",
    disconnected: "Android kopplade från",
    access_off: "Åtkomsten var av",
    paused: "Du hade stoppat räkningen",
  },
  gapOngoing: (from) => `Sedan ${from}`,
  watchHeading: "Klockan",
  watchMeaning:
    "Skicka en avisering från Sidekick och se om den når klockan. Den räknas inte.",
  sendTest: "Skicka en testavisering",
  testSent: "Skickad. Kom den fram till klockan?",
  testBlocked: "Sidekicks aviseringar är inte tillåtna på telefonen.",
  openNotificationSettings: "Öppna Sidekicks aviseringar",
  countingHeading: "Räkningen",
  stopMeaning:
    "Stoppar du finns siffrorna kvar. Det som kommer under tiden räknas inte, inte heller i efterhand.",
  stop: "Stoppa räkningen",
  accessSettings: "Ta bort åtkomsten i Android",
  deleteHeading: "Radera",
  deleteAll: "Radera alla siffror",
  deleteQuestion: "Alla antal och luckor raderas. Det går inte att ångra.",
  deleteKeepsCounting: "Räkningen fortsätter sedan från noll.",
  deleteKeepsStopped: "Räkningen är fortfarande stoppad efteråt.",
  deleteConfirm: "Ja, radera",
  deleted: "Alla siffror är raderade.",
  cancel: "Avbryt",
  deleteFailed: "Allt kunde inte raderas. Försök igen.",
  actionFailed: "Det gick inte. Försök igen.",
};

const en: AttentionLabels = {
  dateLocale: "en-GB",
  title: "Interruptions",
  loading: "Loading…",
  failed: "Couldn’t load your interruptions.",
  unsupported: "This needs Android 10 or later.",
  intro:
    "See which apps disturb you most. Sidekick counts, and after a week a pattern shows.",
  facts: [
    {
      heading: "What is read",
      text: "Which app and channel (type of notification) it is, whether it made a sound or vibrated, and whether you opened it. Its text and names are only read for a moment, to recognise codes, banks, security and conversations.",
    },
    {
      heading: "What is kept",
      text: "How many notifications, interruptions and opened ones per day, app and channel, and the times when nothing was counted. It is all encrypted on this phone until you delete it.",
    },
    {
      heading: "What is not kept",
      text: "Text, titles and senders. Conversations are only counted per app, because their channel is often named after a person. It is recognised by a fingerprint, not by the name. If an app names some other channel after a person, that name can still be kept.",
    },
    {
      heading: "What is left alone",
      text: "No notification is removed, delayed, silenced or changed. Calls, alarms, codes, bank, security and ongoing activities are only counted as one number without an app.",
    },
    {
      heading: "What stays here",
      text: "Nothing is sent to the server or to Claude in this version.",
    },
    {
      heading: "You decide",
      text: "Once the counting is on, you can stop it, delete the counts or remove the access at the bottom of this page. The counts stay until you delete them, even if you disconnect the phone.",
    },
  ],
  androidWarns:
    "Android warns that access lets an app read and remove all notifications. Sidekick only does what it says here.",
  openAccess: "Open Android’s setting",
  notNow: "Not now",
  restrictedQuestion: "Does Android say the setting is restricted?",
  restrictedSteps:
    "Open the app info page, tap the menu with three dots and choose Allow restricted settings. Then try again.",
  openAppInfo: "Open app info",
  aboutHeading: "What is read and kept",
  collecting: (since, early) =>
    `${since ? `Counting since ${since}.` : "Counting."}${early ? " After a week a pattern shows." : ""} The counts stay on this phone.`,
  connecting: "Access is on. Waiting for Android to connect Sidekick…",
  connectingSlow:
    "Android hasn’t connected Sidekick yet. Turn the access off and on again.",
  paused: (since) =>
    `Counting is stopped${since ? ` since ${since}` : ""}. The counts are still here.`,
  revoked: (since) =>
    `Sidekick no longer has access to notifications. ${since ? `Nothing has been counted since ${since}.` : "Nothing is being counted."}`,
  giveAccessAgain: "Give access again",
  startAgain: "Start counting again",
  storeUnread: "The counts can’t be read right now, so nothing is counted.",
  storeUnsaved:
    "The counts can’t be saved right now. The latest ones may be lost.",
  full: "The store is full, so some things are not counted. Delete the counts at the bottom to start over.",
  empty:
    "Nothing has been counted yet. The next notification from an app shows up here.",
  nothingCounted: "Nothing has been counted in the past 7 days.",
  periodLabel: "Period",
  today: "Today",
  week: "7 days",
  interruptions: (count) => (count === 1 ? "interruption" : "interruptions"),
  interruptionsMeaning: "rang or buzzed",
  received: (count) => (count === 1 ? "notification" : "notifications"),
  receivedMeaning: "arrived, loud or silent",
  protected: (count) =>
    `Besides these, ${count} from calls, alarms, codes, bank, security and ongoing activities. They are counted without an app.`,
  sourcesHeading: "Disturbs most",
  adviceBasis:
    "The suggestions are based on seven days. Nothing changes by itself.",
  noAdvice: "Nothing to suggest silencing right now.",
  noneLoud: {
    today: "No interruptions today.",
    week: "No interruptions in 7 days.",
  },
  showAll: (count, capped) =>
    capped ? `Show ${count} apps` : `Show all ${count} apps`,
  capped: (sources) =>
    `The list holds ${sources} apps and channels. The figures at the top count them all.`,
  showFewer: "Show fewer",
  couldSilence: (channels) =>
    channels.length > 1
      ? `Could be silenced: ${channels.length} channels`
      : channels[0]
        ? `Could be silenced: ${channels[0]}`
        : "Could be silenced",
  leaveAlone: (reason) => `Leave alone: ${reason}`,
  reasons: {
    conversation: "conversations",
    time_bound: "calendar or reminder",
    carries_codes: "the SMS app receives codes",
    rare: "rarely interrupts",
    often_opened: "you often open these",
  },
  conversations: "Conversations and the rest",
  conversationsTogether:
    "Counted together for the whole app. Change opens the app’s settings.",
  otherChannel: "Other notifications",
  evidence: ({ received, interruptions }, opened, named) =>
    `${named ? "7\u00a0days: " : ""}${interruptions}\u00a0${interruptions === 1 ? "interruption" : "interruptions"}${received === 0 ? "" : `\u00a0· ${received}\u00a0${received === 1 ? "notification" : "notifications"}\u00a0· ${opened === 0 ? "none" : opened}\u00a0opened`}`,
  silenceHow: "Silenced in Android, they still arrive without a sound.",
  channelSettings: "Change",
  channelSettingsFor: (name) => `Change in Android: ${name}`,
  changedNote: "Changed something? The counts will show it from now on.",
  settingsFailed: "Couldn’t open that setting.",
  gapsSummary: (count) =>
    `${count} ${count === 1 ? "gap" : "gaps"} in the past 7 days`,
  gapsHelp:
    "During these times notifications may have arrived without being counted.",
  gapReasons: {
    restart: "Sidekick or the phone restarted",
    disconnected: "Android disconnected",
    access_off: "Access was off",
    paused: "You had stopped the counting",
  },
  gapOngoing: (from) => `Since ${from}`,
  watchHeading: "Your watch",
  watchMeaning:
    "Send a notification from Sidekick and see if it reaches your watch. It isn’t counted.",
  sendTest: "Send a test notification",
  testSent: "Sent. Did it reach your watch?",
  testBlocked: "Sidekick’s notifications are not allowed on this phone.",
  openNotificationSettings: "Open Sidekick’s notifications",
  countingHeading: "The counting",
  stopMeaning:
    "If you stop, the counts stay. What arrives meanwhile is not counted, not afterwards either.",
  stop: "Stop counting",
  accessSettings: "Remove access in Android",
  deleteHeading: "Delete",
  deleteAll: "Delete all counts",
  deleteQuestion: "All counts and gaps are deleted. This can’t be undone.",
  deleteKeepsCounting: "Counting then goes on from zero.",
  deleteKeepsStopped: "Counting stays stopped afterwards.",
  deleteConfirm: "Yes, delete",
  deleted: "All counts are deleted.",
  cancel: "Cancel",
  deleteFailed: "Not everything could be deleted. Try again.",
  actionFailed: "That didn’t work. Try again.",
};

export function attentionLabelsFor(locale: AppLocale): AttentionLabels {
  return locale === "en" ? en : sv;
}
