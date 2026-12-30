import type { AppLocale } from "@/features/mcp-apps/app-locale";
import type { Slot } from "@/features/start-app/health/model";

/**
 * The texts of the screen where health is turned on and off (health-setup.tsx). The types make the Swedish and English
 * sets identical; Swedish is the default. What the owner says yes to is the server's own text and never written here.
 */
export type HealthSetupLabels = {
  failed: string;
  loading: string;
  actionFailed: string;
  /** The server did not answer: what is on can still be paused and withdrawn. */
  offline: string;
  empty: string;
  /** The categories "Sleep and movement" stands for. */
  sleepAndMovement: string;
  chooseMyself: string;
  chooseLead: string;
  next: string;
  measuredHeading: string;
  states: {
    off: string;
    on: string;
    paused: string;
    deleting: string;
    notAllowed: string;
    noData: string;
    readFailed: string;
    unavailable: string;
    /** The consent is to an earlier text. */
    outdated: string;
  };
  /** Before Android's own question. */
  read: {
    title: string;
    what: (names: string) => string;
    facts: string[];
    go: string;
    denied: (names: string) => string;
  };
  store: { title: string; what: (names: string) => string; yes: string };
  noThanks: string;
  noStored: string;
  claude: {
    heading: string;
    measured: string;
    own: string;
    yes: string;
    stop: string;
    stopMeans: string;
  };
  /** The server has health, and this phone may not use it. */
  refused: { text: string; ways: string; again: string };
  pause: string;
  resume: string;
  /** What a pause does, and a permission taken back in Android: reading stops and nothing is deleted. */
  pauseMeans: string;
  pausedMeans: string;
  openHealthConnect: string;
  notAllowedText: string;
  noDataText: string;
  readFailedText: string;
  availability: Record<"missing" | "needs_update" | "old_android", string>;
  /** The button beside it; an old Android has none. */
  getHealthConnect: Record<"missing" | "needs_update", string>;
  /** A deletion in the watch's app cannot always be told from a gap, so it does not always reach here. */
  deletedElsewhere: string;
  /** What no deletion reaches. */
  backups: string;
  deleteData: string;
  deleteDataQuestion: string;
  withdraw: string;
  withdrawQuestion: string;
  withdrawAnswers: string;
  withdrawAnswersQuestion: string;
  deleteAnswersQuestion: string;
  deleteConfirm: string;
  cancel: string;
  deleteFailed: string;
  deleting: (names: string) => string;
  held: {
    heading: string;
    text: (rows: number, names: string, newest?: string) => string;
    keep: string;
    keepMeans: string;
    remove: string;
    removeMeans: string;
    removeQuestion: string;
  };
  questions: {
    title: string;
    what: (count: number) => string;
    yes: string;
    slot: Record<Slot, string>;
    from: (slot: string) => string;
    /** When a question goes away by itself. */
    until: (clock: string) => string;
    none: string;
    timesHeading: string;
    quiet: string;
    askAgain: string;
    pauseMeans: string;
    notAllowed: string;
  };
};

const labels: Record<AppLocale, HealthSetupLabels> = {
  sv: {
    failed: "Kunde inte läsa vad som är på",
    loading: "Laddar…",
    actionFailed: "Det gick inte. Försök igen.",
    offline:
      "Servern svarar inte. Du kan pausa och sluta spara, men inte slå på något nytt.",
    empty:
      "Se din sömn och rörelse bredvid dagen, mot ditt eget snitt. Du säger ja till en sak i taget och kan ändra dig när du vill.",
    sleepAndMovement: "Sömn och rörelse",
    chooseMyself: "Välj själv",
    chooseLead: "Vad vill du se i Sidekick?",
    next: "Fortsätt",
    measuredHeading: "Det som mäts",
    states: {
      off: "Av",
      on: "På",
      paused: "Pausad",
      deleting: "Raderas",
      notAllowed: "Android tillåter inte läsning",
      noData: "På, inget registrerat än",
      readFailed: "På, senaste läsningen misslyckades",
      unavailable: "Kan inte läsas",
      outdated: "Av, villkoren har ändrats",
    },
    read: {
      title: "Läsa i telefonen",
      what: (names) => `Sidekick läser från Health Connect: ${names}.`,
      facts: [
        "Det läses när du öppnar appen, aldrig i bakgrunden.",
        "Telefonen räknar ihop ett tal per dag. Klockslag, rutter och anteckningar lämnar den aldrig.",
        "Android frågar nu om du tillåter det.",
      ],
      go: "Fortsätt till Android",
      denied: (names) => `Android gav inte tillgång till: ${names}.`,
    },
    store: {
      title: "Spara på din server",
      what: (names) => `Spara ett tal per dag för: ${names}.`,
      yes: "Spara på min server",
    },
    noThanks: "Nej tack",
    noStored: "Inget sparas, och telefonen läser inget.",
    claude: {
      heading: "Claude",
      measured: "Låt Claude läsa det som mäts",
      own: "Låt Claude läsa dina svar",
      yes: "Låt Claude läsa",
      stop: "Sluta låta Claude läsa",
      stopMeans:
        "Slutar du raderas inget här. Det Claude redan har läst kan finnas kvar i era samtal.",
    },
    refused: {
      text: "Den här telefonen har inte rätt att använda hälsodata på servern.",
      ways: "Den som sköter servern kan ge den rätten. Du kan också koppla från telefonen i Inställningar och koppla den igen.",
      again: "Försök igen",
    },
    pause: "Pausa",
    resume: "Fortsätt spara",
    pauseMeans:
      "Pausar du, eller tar bort tillåtelsen i Android, slutar telefonen läsa. Det som är sparat ligger kvar.",
    pausedMeans:
      "Telefonen läser och skickar inget. Det som är sparat ligger kvar.",
    openHealthConnect: "Öppna Health Connect",
    notAllowedText:
      "Android tillåter inte att det läses. Du kan tillåta det igen i Health Connect, pausa eller sluta spara. Det som är sparat ligger kvar tills du väljer.",
    noDataText:
      "Inget är registrerat i Health Connect. Kontrollera att klockans app delar dit.",
    readFailedText: "Den senaste läsningen gick inte igenom.",
    availability: {
      missing: "Health Connect finns inte på telefonen.",
      needs_update: "Health Connect behöver uppdateras.",
      old_android: "Det som mäts kräver Android 9 eller senare.",
    },
    getHealthConnect: {
      missing: "Hämta Health Connect",
      needs_update: "Uppdatera Health Connect",
    },
    deletedElsewhere:
      "Det du raderar i klockans app, till exempel Google Health, försvinner inte alltid härifrån.",
    backups: "Säkerhetskopior som redan är tagna ändras inte.",
    deleteData: "Radera det som är sparat",
    deleteDataQuestion:
      "Allt som är sparat i den här kategorin raderas från servern. Nya dagar fortsätter att sparas.",
    withdraw: "Sluta spara och radera",
    withdrawQuestion:
      "Telefonen slutar läsa, och allt som är sparat i den här kategorin raderas från servern.",
    withdrawAnswers: "Sluta och radera svaren",
    withdrawAnswersQuestion:
      "Frågorna slutar komma, och alla dina svar raderas från servern.",
    deleteAnswersQuestion:
      "Alla dina svar raderas från servern. Frågorna fortsätter att komma.",
    deleteConfirm: "Radera",
    cancel: "Avbryt",
    deleteFailed: "Kunde inte radera. Försök igen.",
    deleting: (names) =>
      `Servern har inte bekräftat än att detta är raderat: ${names}. Telefonen frågar igen tills den gör det.`,
    held: {
      heading: "Hälsodata från en säkerhetskopia",
      text: (rows, names, newest) =>
        `Servern har återställt ${rows} dagsvärden (${names})${newest ? `, det senaste från ${newest}` : ""}. Inget av det används förrän du har svarat.`,
      keep: "Använd igen",
      keepMeans:
        "Det visas igen, och telefonen fortsätter att spara. Claude får läsa först när du säger ja på nytt.",
      remove: "Radera",
      removeMeans:
        "Alla hälsodata raderas från servern, och inget nytt sparas förrän du slår på det igen.",
      removeQuestion: "Det går inte att ångra.",
    },
    questions: {
      title: "Frågor om hur du mår",
      what: (count) =>
        `${count} korta frågor morgon och kväll. Ett tryck per svar, och du kan hoppa över dem.`,
      yes: "Börja fråga mig",
      slot: { morning: "Morgon", midday: "Mitt på dagen", evening: "Kväll" },
      from: (slot) => `${slot}, från`,
      until: (clock) => `Försvinner av sig själv ${clock}`,
      none: "Inga frågor kommer av sig själva. Du kan svara från Start när du vill.",
      timesHeading: "När du får frågorna",
      quiet: "Frågorna har pausats eftersom de inte har besvarats på ett tag.",
      askAgain: "Fråga mig igen",
      pauseMeans:
        "I en paus kommer inga frågor. Svaren som är sparade ligger kvar.",
      notAllowed:
        "Android visar inga aviseringar från Sidekick, så frågorna finns bara på Start.",
    },
  },
  en: {
    failed: "Couldn’t read what is on",
    loading: "Loading…",
    actionFailed: "That didn’t work. Try again.",
    offline:
      "The server isn’t answering. You can pause and stop storing, but not turn on anything new.",
    empty:
      "See your sleep and movement beside your day, against your own average. You say yes to one thing at a time and can change your mind at any time.",
    sleepAndMovement: "Sleep and movement",
    chooseMyself: "Choose myself",
    chooseLead: "What do you want to see in Sidekick?",
    next: "Continue",
    measuredHeading: "What is measured",
    states: {
      off: "Off",
      on: "On",
      paused: "Paused",
      deleting: "Being deleted",
      notAllowed: "Android doesn’t allow reading",
      noData: "On, nothing recorded yet",
      readFailed: "On, the last read failed",
      unavailable: "Can’t be read",
      outdated: "Off, the terms have changed",
    },
    read: {
      title: "Read on the phone",
      what: (names) => `Sidekick reads from Health Connect: ${names}.`,
      facts: [
        "It is read when you open the app, never in the background.",
        "The phone adds up one number per day. Times of day, routes and notes never leave it.",
        "Android now asks whether you allow it.",
      ],
      go: "Continue to Android",
      denied: (names) => `Android didn’t give access to: ${names}.`,
    },
    store: {
      title: "Store on your server",
      what: (names) => `Store one number per day for: ${names}.`,
      yes: "Store on my server",
    },
    noThanks: "No thanks",
    noStored: "Nothing is stored, and the phone reads nothing.",
    claude: {
      heading: "Claude",
      measured: "Let Claude read what is measured",
      own: "Let Claude read your answers",
      yes: "Let Claude read",
      stop: "Stop letting Claude read",
      stopMeans:
        "Stopping deletes nothing here. What Claude has already read may stay in your chats.",
    },
    refused: {
      text: "This phone doesn’t have the right to use health data on the server.",
      ways: "Whoever runs the server can give it that right. You can also disconnect the phone in Settings and connect it again.",
      again: "Try again",
    },
    pause: "Pause",
    resume: "Continue storing",
    pauseMeans:
      "If you pause, or take back the permission in Android, the phone stops reading. What is stored stays.",
    pausedMeans: "The phone reads and sends nothing. What is stored stays.",
    openHealthConnect: "Open Health Connect",
    notAllowedText:
      "Android doesn’t allow this to be read. You can allow it again in Health Connect, pause, or stop storing. What is stored stays until you choose.",
    noDataText:
      "Nothing is recorded in Health Connect. Check that your watch’s app shares to it.",
    readFailedText: "The last read didn’t get through.",
    availability: {
      missing: "Health Connect isn’t on this phone.",
      needs_update: "Health Connect needs an update.",
      old_android: "What is measured needs Android 9 or later.",
    },
    getHealthConnect: {
      missing: "Get Health Connect",
      needs_update: "Update Health Connect",
    },
    deletedElsewhere:
      "What you delete in your watch’s app, such as Google Health, doesn’t always disappear from here.",
    backups: "Backups already taken aren’t changed.",
    deleteData: "Delete what is stored",
    deleteDataQuestion:
      "Everything stored in this category is deleted from the server. New days are still stored.",
    withdraw: "Stop storing and delete",
    withdrawQuestion:
      "The phone stops reading, and everything stored in this category is deleted from the server.",
    withdrawAnswers: "Stop and delete the answers",
    withdrawAnswersQuestion:
      "The questions stop coming, and all your answers are deleted from the server.",
    deleteAnswersQuestion:
      "All your answers are deleted from the server. The questions keep coming.",
    deleteConfirm: "Delete",
    cancel: "Cancel",
    deleteFailed: "Couldn’t delete. Try again.",
    deleting: (names) =>
      `The server hasn’t confirmed yet that this is deleted: ${names}. The phone asks again until it does.`,
    held: {
      heading: "Health data from a backup",
      text: (rows, names, newest) =>
        `The server has restored ${rows} daily values (${names})${newest ? `, the latest from ${newest}` : ""}. None of it is used until you have answered.`,
      keep: "Use it again",
      keepMeans:
        "It is shown again, and the phone goes on storing. Claude can read it only when you say yes again.",
      remove: "Delete",
      removeMeans:
        "All health data is deleted from the server, and nothing new is stored until you turn it on again.",
      removeQuestion: "This can’t be undone.",
    },
    questions: {
      title: "Questions about how you are",
      what: (count) =>
        `${count} short questions in the morning and in the evening. One tap per answer, and you can skip them.`,
      yes: "Start asking me",
      slot: { morning: "Morning", midday: "Midday", evening: "Evening" },
      from: (slot) => `${slot}, from`,
      until: (clock) => `Goes away by itself at ${clock}`,
      none: "No questions come by themselves. You can answer from Home at any time.",
      timesHeading: "When you get the questions",
      quiet:
        "The questions are paused, since they haven’t been answered for a while.",
      askAgain: "Ask me again",
      pauseMeans:
        "During a pause no questions come. The answers already stored stay.",
      notAllowed:
        "Android shows no notifications from Sidekick, so the questions are only on Home.",
    },
  },
};

export function healthSetupLabelsFor(locale: AppLocale): HealthSetupLabels {
  return labels[locale];
}
