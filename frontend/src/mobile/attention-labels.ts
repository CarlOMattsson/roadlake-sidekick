import type { AppLocale } from "@/features/mcp-apps/app-locale";
import {
  attentionGuideLabelsFor,
  type AttentionGuideLabels,
} from "./attention-guide-labels";
import {
  attentionCollectLabelsFor,
  type AttentionCollectLabels,
} from "./attention-collect-labels";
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
export type AttentionFact = {
  heading: string;
  text: string;
  /** What is true instead while the history with text is on. */
  withHistory?: string;
};

export type AttentionLabels = {
  dateLocale: string;
  /** What the owner can do: the next source, the rules and the way back. */
  guide: AttentionGuideLabels;
  /** Keeping text for the digest. */
  collect: AttentionCollectLabels;
  /** The row in the settings and the screen's title. */
  title: string;
  loading: string;
  failed: string;
  unsupported: string;
  intro: string;
  /** The same facts at a glance, short enough to be read with the button in sight; the whole of them is one tap away. */
  shortFacts: readonly AttentionFact[];
  facts: readonly AttentionFact[];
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
  /** An app's notifications outside its named channels, beside those that have a name. */
  otherChannel: string;
  /** A channel that the app gave no name. */
  unnamedChannel: string;
  /**
   * Always the seven days, which the suggestion rests on; `named` says so, while today's numbers are shown. A row can
   * have sounded without a notification of its own (a group's summary): then only that is said.
   */
  evidence: (week: AttentionTotals, opened: number, named: boolean) => string;
  silenceHow: string;
  /** The same for what is counted without a channel, where Android opens the app's settings. */
  wholeAppHow: string;
  settingsFailed: string;
  /** The app a collected notification came from. */
  appFailed: string;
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
  guide: attentionGuideLabelsFor("sv"),
  collect: attentionCollectLabelsFor("sv"),
  title: "Avbrott",
  loading: "Läser…",
  failed: "Avbrotten kunde inte läsas.",
  unsupported: "Det här kräver Android 10 eller nyare.",
  intro:
    "Se vilka appar som stör mest och tysta dem i Android. Efter en vecka syns ett mönster.",
  shortFacts: [
    {
      heading: "Läses",
      withHistory:
        "App, kanal, ljud, om du öppnade den, och texten. Samtal, larm, bank, säkerhet och det du skyddar läses bara för stunden eller inte alls.",
      text: "App, kanal, ljud och om du öppnade den. Texten läses bara för stunden, för att känna igen koder, banker och konversationer.",
    },
    {
      heading: "Sparas",
      withHistory:
        "Antal tills du raderar dem, och text, rubriker och avsändare i högst 30 dagar, för du har slagit på det. Allt krypterat i telefonen.",
      text: "Bara antal, krypterat i telefonen tills du raderar dem. Text och avsändare sparas bara om du själv slår på det senare.",
    },
    {
      heading: "Rörs inte",
      text: "Ingen avisering tas bort, fördröjs eller ändras. Inget skickas till servern eller till Claude av sig självt.",
    },
  ],
  facts: [
    {
      heading: "Läses",
      withHistory:
        "Vilken app och kanal (typ av avisering) det gäller, om den lät eller vibrerade och om du öppnade den. Dessutom text, rubrik och avsändare, som sparas för att du har slagit på det. I sådant som inte får sparas läses de högst för stunden, för att känna igen det, och i det du själv skyddar inte alls.",
      text: "Vilken app och kanal (typ av avisering) det gäller, om den lät eller vibrerade och om du öppnade den. Text och namn i den läses bara för stunden, för att känna igen koder, banker, säkerhet och konversationer.",
    },
    {
      heading: "Sparas",
      text: "Antal aviseringar, avbrott och öppnade per dag, app och kanal, och tider då inget räknades. Dessutom dina regler och vilka inställningar du öppnat i Android härifrån, med appens och kanalens namn. Allt ligger krypterat i den här telefonen tills du raderar det.",
    },
    {
      heading: "Text och avsändare",
      withHistory:
        "Sparas i högst 30 dagar, för du har slagit på det. Siffrorna har varken text eller avsändare. Samtal, larm, bank, säkerhet och det du själv skyddar sparas inte. Koder känns igen och hoppas över, men en ovanlig kod kan missas.",
      text: "Sparas inte, om du inte själv slår på Samla aviseringar. Konversationer räknas bara per app, eftersom deras kanal ofta heter som en person. Den känns igen på ett avtryck, inte på namnet. Döper en app någon annan kanal efter en person kan det namnet ändå sparas.",
    },
    {
      heading: "Rörs inte",
      text: "Ingen avisering tas bort, fördröjs, tystas eller ändras. Det gör inte dina regler heller. Samtal, larm, koder, bank, säkerhet, pågående aktiviteter och det du själv skyddar räknas bara som ett antal utan app.",
    },
    {
      heading: "Stannar här",
      text: "Inget skickas till servern eller till Claude av sig självt. Gör du en uppgift av en avisering går det du sparar i den till servern.",
    },
    {
      heading: "Du styr",
      text: "När räkningen är på kan du längst ned på den här sidan stoppa den, radera siffrorna, reglerna eller ta bort åtkomsten. Allt finns kvar tills du raderar det, även om du kopplar från telefonen.",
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
    `${since ? `Räknar sedan ${since}.` : "Räknar."}${early ? " Efter en vecka syns ett mönster." : ""}`,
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
    `Utöver det ${count} från samtal, larm, koder, bank, säkerhet, pågående aktiviteter och det du själv skyddar. De räknas utan app.`,
  sourcesHeading: "Stör mest",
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
  otherChannel: "Övriga aviseringar",
  unnamedChannel: "Kanal utan namn",
  evidence: ({ received, interruptions }, opened, named) =>
    `${named ? "7\u00a0dagar: " : ""}${interruptions}\u00a0avbrott${received === 0 ? "" : `\u00a0· ${received}\u00a0${received === 1 ? "avisering" : "aviseringar"}\u00a0· ${opened === 0 ? "ingen\u00a0öppnad" : opened === 1 ? "1\u00a0öppnad" : `${opened}\u00a0öppnade`}`}`,
  silenceHow: "Tystar du dem kommer de ändå, utan ljud.",
  wholeAppHow:
    "De räknas ihop för hela appen, så Android öppnar appens inställningar.",
  settingsFailed: "Inställningen kunde inte öppnas.",
  appFailed: "Appen kunde inte öppnas.",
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
  guide: attentionGuideLabelsFor("en"),
  collect: attentionCollectLabelsFor("en"),
  title: "Interruptions",
  loading: "Loading…",
  failed: "Couldn’t load your interruptions.",
  unsupported: "This needs Android 10 or later.",
  intro:
    "See which apps disturb you most and silence them in Android. After a week a pattern shows.",
  shortFacts: [
    {
      heading: "What is read",
      withHistory:
        "App, channel, sound, whether you opened it, and the text. Calls, alarms, banks, security and what you protect are read only for a moment or not at all.",
      text: "App, channel, sound and whether you opened it. The text is only read for a moment, to recognise codes, banks and conversations.",
    },
    {
      heading: "What is kept",
      withHistory:
        "Counts until you delete them, and text, titles and senders for at most 30 days, because you turned that on. All of it encrypted on this phone.",
      text: "Only counts, encrypted on this phone until you delete them. Text and senders are only kept if you turn that on later.",
    },
    {
      heading: "What is left alone",
      text: "No notification is removed, delayed or changed. Nothing is sent to the server or to Claude on its own.",
    },
  ],
  facts: [
    {
      heading: "What is read",
      withHistory:
        "Which app and channel (type of notification) it is, whether it made a sound or vibrated, and whether you opened it. Also its text, title and sender, which are stored because you turned that on. In what must not be stored they are read for a moment at most, to recognise it, and in what you protect yourself not at all.",
      text: "Which app and channel (type of notification) it is, whether it made a sound or vibrated, and whether you opened it. Its text and names are only read for a moment, to recognise codes, banks, security and conversations.",
    },
    {
      heading: "What is kept",
      text: "How many notifications, interruptions and opened ones per day, app and channel, and the times when nothing was counted. Also your rules and which settings you opened in Android from here, with the names of the app and the channel. It is all encrypted on this phone until you delete it.",
    },
    {
      heading: "Text and senders",
      withHistory:
        "Stored for at most 30 days, because you turned that on. The counts hold neither text nor senders. Calls, alarms, banks, security and what you protect yourself are not stored. Codes are recognised and skipped, but an unusual code can be missed.",
      text: "Not kept, unless you turn on Collect notifications yourself. Conversations are only counted per app, because their channel is often named after a person. It is recognised by a fingerprint, not by the name. If an app names some other channel after a person, that name can still be kept.",
    },
    {
      heading: "What is left alone",
      text: "No notification is removed, delayed, silenced or changed. Your rules don’t do that either. Calls, alarms, codes, bank, security, ongoing activities and what you protect yourself are only counted as one number without an app.",
    },
    {
      heading: "What stays here",
      text: "Nothing is sent to the server or to Claude on its own. When you make a task from a notification, what you save in it goes to the server.",
    },
    {
      heading: "You decide",
      text: "Once the counting is on, you can stop it, delete the counts or the rules, or remove the access at the bottom of this page. It all stays until you delete it, even if you disconnect the phone.",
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
    `${since ? `Counting since ${since}.` : "Counting."}${early ? " After a week a pattern shows." : ""}`,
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
    `Besides these, ${count} from calls, alarms, codes, bank, security, ongoing activities and what you protect yourself. They are counted without an app.`,
  sourcesHeading: "Disturbs most",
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
  otherChannel: "Other notifications",
  unnamedChannel: "Unnamed channel",
  evidence: ({ received, interruptions }, opened, named) =>
    `${named ? "7\u00a0days: " : ""}${interruptions}\u00a0${interruptions === 1 ? "interruption" : "interruptions"}${received === 0 ? "" : `\u00a0· ${received}\u00a0${received === 1 ? "notification" : "notifications"}\u00a0· ${opened === 0 ? "none" : opened}\u00a0opened`}`,
  silenceHow: "Silenced in Android, they still arrive without a sound.",
  wholeAppHow:
    "They are counted together for the whole app, so Android opens the app’s settings.",
  settingsFailed: "Couldn’t open that setting.",
  appFailed: "Couldn’t open the app.",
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
