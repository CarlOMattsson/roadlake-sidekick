import type { AppLocale } from "@/features/mcp-apps/app-locale";
import type { AttentionFact } from "./attention-labels";

/**
 * The texts about collecting: keeping the text of notifications on the phone, and the digest that is made from it
 * (ADR-017 sections 2 and 9). The consent says all that is stored and changes only when that does. Without the owner's
 * yes nothing is stored and nothing is collected, and an original always stays and sounds as before.
 */
export type AttentionCollectLabels = {
  /** The review, and its row on the interruptions screen while collecting is on. */
  title: string;
  /** The row while it is off, and the review's title then. */
  offer: string;
  offerMeaning: string;
  row: (waiting: number, next: string | undefined) => string;
  /** When the next digest comes. */
  at: (time: string, tomorrow: boolean) => string;

  consentIntro: string;
  consentFacts: readonly AttentionFact[];
  turnOn: string;

  accessOff: string;
  countingStopped: string;
  rulesPaused: string;
  notAllowed: string;
  full: string;
  storeProblem: string;
  unreadable: string;
  noRules: string;
  empty: string;
  originals: string;
  open: string;
  openFor: (app: string) => string;
  noText: string;
  /** Under a collected notification: opens the task form with it. */
  createTask: string;
  /** Beside the time of one a task was made from. */
  taskMade: string;
  /** The notification could not be read when the task was wanted. */
  taskGone: string;
  showAll: (count: number) => string;
  showAllFor: (count: number, name: string) => string;
  collectedCount: (count: number) => string;

  timesHeading: string;
  firstTime: string;
  secondTime: string;
  timesSaved: string;
  timesSame: string;

  deleteCollected: string;
  deleteCollectedQuestion: string;
  staysOn: string;
  collectedDeleted: string;
  turnOff: string;
  turnOffQuestion: string;
  rulesStayIdle: string;
  turnedOff: string;

  /** Beside a rule that collects while there is no yes to keep text. */
  rulesIdle: string;
  /** The loudest source is collected already: what is left to do about it. */
  stillSounds: string;
  /** A protecting rule also deletes what was stored of its source. */
  protectDeletes: string;
  /** Deleting the counts takes what was collected with it. */
  deleteWithCounts: string;
  deleteToo: string;
  /** Deleting the rules while text is kept: what the protecting ones kept out is stored from then on. */
  unprotectedStored: string;
  /** Deleting everything takes the owner's yes back too. */
  turnsOff: string;
  deletedWithCounts: string;
};

const sv: AttentionCollectLabels = {
  title: "Samlat",
  offer: "Samla aviseringar",
  offerMeaning: "Av. Ger en sammanfattning två gånger om dagen.",
  row: (waiting, next) =>
    `${waiting === 0 ? "Inget väntar" : `${waiting} väntar`}${next ? `. Nästa sammanfattning ${next}` : ""}`,
  at: (time, tomorrow) => `${tomorrow ? "i morgon " : ""}kl.\u00a0${time}`,

  consentIntro:
    "Det du väljer att samla läser du här när du har tid. Två gånger om dagen säger en avisering hur många det är.",
  consentFacts: [
    {
      heading: "Sparas",
      text: "App, kanal, tid, rubrik och text i aviseringar från alla dina appar, också de du inte samlar, och konversationer med namn.",
    },
    {
      heading: "Var och hur länge",
      text: "Krypterat i den här telefonen i högst 30 dagar. Inget skickas av sig självt. Gör du en uppgift av en avisering går det du sparar i den till servern, där Claude kan läsa det.",
    },
    {
      heading: "Sparas aldrig",
      text: "Samtal, larm, bank, säkerhet och det du själv skyddar. Koder känns igen och hoppas över, men en ovanlig kod kan missas.",
    },
    {
      heading: "Äldre text kan följa med",
      text: "Uppdaterar en app en avisering sparas det den visar då. I en del appar är det också rader från innan du slog på eller raderade.",
    },
    {
      heading: "Originalen",
      text: "Ligger kvar och låter som förut. Tysta dem i Android om det räcker med sammanfattningen.",
    },
    {
      heading: "Ångrar du dig",
      text: "Stänger du av raderas text, rubriker och avsändare som har sparats. Siffror per app och kanal, regler och listan Öppnat i Android finns kvar.",
    },
  ],
  turnOn: "Slå på och spara text",

  accessOff:
    "Åtkomsten till aviseringar är av, så inget nytt samlas. Det sparade finns kvar i högst 30 dagar eller tills du raderar det.",
  countingStopped: "Du har stoppat räkningen, så inget nytt samlas.",
  rulesPaused: "Dina regler är pausade, så inget samlas och inget visas här.",
  notAllowed:
    "Sidekicks aviseringar är inte tillåtna, så telefonen säger inte till. Det samlade finns här ändå.",
  full: "Lagret är fullt, så nya aviseringar sparas inte. Radera sparad text för att börja om.",
  storeProblem: "En del kunde inte sparas.",
  unreadable: "Det samlade kan inte läsas just nu.",
  noRules:
    "Du samlar inget än. Välj en app eller kanal under Avbrott och sedan Samla.",
  empty: "Inget är samlat just nu.",
  originals: "Sidekick rör inte originalen.",
  open: "Öppna",
  openFor: (app) => `Öppna ${app}`,
  noText: "Avisering utan text",
  createTask: "Skapa uppgift",
  taskMade: "Uppgift skapad",
  taskGone:
    "Aviseringen kunde inte hämtas. Den kan ha tagits bort. Inget är sparat.",
  showAll: (count) => `Visa alla ${count}`,
  showAllFor: (count, name) => `Visa alla ${count}: ${name}`,
  collectedCount: (count) => `${count}\u00a0samlade`,

  timesHeading: "När sammanfattningen kommer",
  firstTime: "Första",
  secondTime: "Andra",
  timesSaved: "Tiderna är sparade.",
  timesSame: "Välj två olika tider.",

  deleteCollected: "Radera sparad text",
  deleteCollectedQuestion:
    "Text, rubriker och avsändare som har sparats ur aviseringar raderas. Det går inte att ångra. Siffror per app och kanal, dina regler och listan Öppnat i Android finns kvar.",
  staysOn: "Nya aviseringar sparas även efteråt.",
  collectedDeleted: "Sparad text är raderad.",
  turnOff: "Stäng av och radera text",
  turnOffQuestion:
    "Sidekick slutar samla. Text, rubriker och avsändare som har sparats ur aviseringar raderas. Det går inte att ångra. Siffror per app och kanal, dina regler och listan Öppnat i Android finns kvar.",
  rulesStayIdle: "Reglerna samlar inget så länge samlingen är av.",
  turnedOff: "Samlingen är av och sparad text är raderad.",

  rulesIdle: "Inget samlas, för samlingen är av.",
  stillSounds: "Samlas redan, men låter tills du tystar den i Android.",
  protectDeletes: "Text som har sparats från den raderas direkt.",
  deleteWithCounts: "Radera siffror och samlat",
  deleteToo:
    "Text, rubriker och avsändare som har sparats ur aviseringar raderas också.",
  unprotectedStored:
    "Det du har skyddat läses och räknas sedan som allt annat. Samlingen är fortfarande på, så text, rubriker och avsändare från det du har skyddat sparas från och med då.",
  turnsOff:
    "Samlingen stängs av, så ingen text sparas förrän du slår på den igen.",
  deletedWithCounts: "Siffrorna och det samlade är raderade.",
};

const en: AttentionCollectLabels = {
  title: "Collected",
  offer: "Collect notifications",
  offerMeaning: "Off. Gives you a summary twice a day.",
  row: (waiting, next) =>
    `${waiting === 0 ? "Nothing waiting" : `${waiting} waiting`}${next ? `. Next summary ${next}` : ""}`,
  at: (time, tomorrow) => `${tomorrow ? "tomorrow " : ""}at\u00a0${time}`,

  consentIntro:
    "What you choose to collect you read here when you have time. Twice a day a notification says how many there are.",
  consentFacts: [
    {
      heading: "What is stored",
      text: "App, channel, time, title and text of notifications from all your apps, also those you don’t collect, and conversations with names.",
    },
    {
      heading: "Where and for how long",
      text: "Encrypted on this phone for at most 30 days. Nothing is sent on its own. When you make a task from a notification, what you save in it goes to the server, where Claude can read it.",
    },
    {
      heading: "What is never stored",
      text: "Calls, alarms, banks, security and what you protect yourself. Codes are recognised and skipped, but an unusual code can be missed.",
    },
    {
      heading: "Older text can come along",
      text: "When an app updates a notification, what it shows then is stored. In some apps that includes lines from before you turned this on or deleted.",
    },
    {
      heading: "The originals",
      text: "They stay and sound as before. Silence them in Android if the summary is enough.",
    },
    {
      heading: "If you change your mind",
      text: "Turning this off deletes the text, titles and senders stored. Counts per app and channel, rules and the list Opened in Android stay.",
    },
  ],
  turnOn: "Turn on and store text",

  accessOff:
    "Access to notifications is off, so nothing new is collected. What is stored stays for at most 30 days or until you delete it.",
  countingStopped:
    "You have stopped the counting, so nothing new is collected.",
  rulesPaused:
    "Your rules are paused, so nothing is collected and nothing shows here.",
  notAllowed:
    "Sidekick’s notifications are not allowed, so the phone won’t tell you. What was collected is still here.",
  full: "The store is full, so new notifications are not stored. Delete stored text to start over.",
  storeProblem: "Some things could not be stored.",
  unreadable: "What was collected can’t be read right now.",
  noRules:
    "You don’t collect anything yet. Choose an app or a channel under Interruptions, then Collect.",
  empty: "Nothing is collected right now.",
  originals: "Sidekick leaves the originals alone.",
  open: "Open",
  openFor: (app) => `Open ${app}`,
  noText: "Notification without text",
  createTask: "Create task",
  taskMade: "Task created",
  taskGone:
    "The notification couldn’t be read. It may have been removed. Nothing was saved.",
  showAll: (count) => `Show all ${count}`,
  showAllFor: (count, name) => `Show all ${count}: ${name}`,
  collectedCount: (count) => `${count}\u00a0collected`,

  timesHeading: "When the summary comes",
  firstTime: "First",
  secondTime: "Second",
  timesSaved: "The times are saved.",
  timesSame: "Choose two different times.",

  deleteCollected: "Delete stored text",
  deleteCollectedQuestion:
    "Text, titles and senders stored from notifications will be deleted. This can’t be undone. Counts per app and channel, your rules and the list Opened in Android stay.",
  staysOn: "New notifications are stored afterwards too.",
  collectedDeleted: "Stored text is deleted.",
  turnOff: "Turn off and delete text",
  turnOffQuestion:
    "Sidekick stops collecting. Text, titles and senders stored from notifications will be deleted. This can’t be undone. Counts per app and channel, your rules and the list Opened in Android stay.",
  rulesStayIdle: "The rules collect nothing while collecting is off.",
  turnedOff: "Collecting is off and stored text is deleted.",

  rulesIdle: "Nothing is collected, because collecting is off.",
  stillSounds:
    "Already collected, but it sounds until you silence it in Android.",
  protectDeletes: "Text stored from it is deleted at once.",
  deleteWithCounts: "Delete counts and collected",
  deleteToo:
    "Text, titles and senders stored from notifications are deleted too.",
  unprotectedStored:
    "What you have protected is then read and counted like everything else. Collecting is still on, so text, titles and senders from what you have protected are stored from then on.",
  turnsOff:
    "Collecting is turned off, so no text is stored until you turn it on again.",
  deletedWithCounts: "The counts and what was collected are deleted.",
};

export function attentionCollectLabelsFor(
  locale: AppLocale,
): AttentionCollectLabels {
  return locale === "en" ? en : sv;
}
