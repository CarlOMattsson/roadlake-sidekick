import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { triageLabelsFor } from "@/features/work-app/triage/triage-labels";

const sv = {
  app: "Sidekick",
  language: "Språk",
  loading: "Laddar…",
  /** The page's titles, by the room shown. */
  titles: { start: "Granskning", work: "Arbete", contacts: "Kontakter" },

  signIn: {
    title: "Logga in",
    intro:
      "Den här sidan är öppen bara för dig. Hämta en engångskod på datorn där Sidekick körs och skriv den här.",
    code: "Engångskod",
    codeHint: "Tolv bokstäver. Stora, små och bindestreck spelar ingen roll.",
    submit: "Logga in",
    busy: "Loggar in…",
    getCode: "Så får du en kod",
    getCodeBody:
      "Öppna en terminal i mappen där du installerade Sidekick och kör:",
    fromSource: "Kör du Sidekick från källkoden?",
    fromSourceBody: "Kör det här i projektets mapp i stället:",
    codeLife:
      "Koden gäller i tio minuter och kan användas en gång. Terminalen visar också en länk som loggar in direkt.",
    copy: "Kopiera kommandot",
    copied: "Kopierat",
    copyFailed: "Det gick inte att kopiera. Markera texten i stället.",
    missing: "Skriv koden från terminalen.",
    malformed:
      "Det ser inte ut som en kod. Den har tolv bokstäver och inga siffror.",
    refused:
      "Koden fungerar inte. Den kan vara felskriven, för gammal eller redan använd. Hämta en ny i terminalen.",
    limited: (wait: string) =>
      `För många försök. Vänta ${wait} och försök igen.`,
    seconds: (n: number) => (n === 1 ? "en sekund" : `${n} sekunder`),
    minutes: (n: number) => (n === 1 ? "en minut" : `${n} minuter`),
    address:
      "Sidan är öppnad på en annan adress än den Sidekick är inställd på. Öppna adressen som terminalen visar.",
    unreachable:
      "Sidekick svarar inte. Kontrollera att webbytan är igång på datorn och försök igen.",
    server: "Något gick fel hos Sidekick. Försök igen om en stund.",
  },
  expired: {
    title: "Logga in igen",
    intro:
      "Inloggningen har gått ut. Inget sparades efter det, men det du har skrivit finns kvar. Logga in så fortsätter du där du var.",
  },
  unreachable: {
    title: "Ingen kontakt med Sidekick",
    text: "Kontrollera att webbytan är igång på datorn där Sidekick körs.",
    retry: "Försök igen",
    retrying: "Försöker…",
  },
  bar: {
    label: "Sidan",
    ask: "Be Claude",
    shares: "Claude kan se vad du har öppet",
    keys: "Kortkommandon",
    more: "Språk och utloggning",
    signOut: "Logga ut",
    signOutFailed: "Det gick inte att logga ut. Du är fortfarande inloggad.",
    lost: "Ingen kontakt med Sidekick. Försöker igen.",
  },
  leaving: {
    title: "Logga ut utan att spara?",
    text: "Det du har ändrat men inte sparat försvinner.",
    keep: "Fortsätt redigera",
  },
  ask: {
    title: "Be Claude",
    intro:
      "Här på sidan bestämmer du. Claude arbetar i Claude-appen: kopiera en text, klistra in den där och kom tillbaka. Det Claude ändrar syns här efter några sekunder.",
    close: "Stäng",
    review: "Granska dina uppgifter",
    goOn: "Fortsätt en granskning",
    plan: "Planera dagen",
    planText: "Hjälp mig planera dagen utifrån mina uppgifter",
    marked: (n: number): string =>
      n === 1
        ? "Ändra uppgiften du har markerat"
        : `Ändra de ${n} uppgifter du har markerat`,
    markedHow: "Byt ut ”till fredag” mot det du vill ha gjort.",
    markedText: (n: number): string =>
      n === 1
        ? "Flytta uppgiften som jag har markerat i Sidekick till fredag"
        : "Flytta uppgifterna som jag har markerat i Sidekick till fredag",
  },
  marks: {
    label: "Markerade uppgifter",
    mark: (title: string) => `Markera för Claude: ${title}`,
    markHint: "Markera för Claude (M). Skift och klick markerar flera i rad.",
    unmarkHint: "Ta bort markeringen (M)",
    count: (n: number) => (n === 1 ? "1 markerad" : `${n} markerade`),
    seen: "Claude kan se vad du har markerat.",
    unseen: "Claude kan inte se vad du har markerat.",
    hidden: (n: number) =>
      n === 1 ? "1 av dem syns inte här nu." : `${n} av dem syns inte här nu.`,
    full: "Högst 25 går att markera. Resten är inte med.",
    ask: "Be Claude",
    share: "Låt Claude se",
    clear: "Avmarkera",
    keys: {
      mark: "Markera för Claude",
      run: "Markera flera i rad",
      clear: "Ta bort markeringarna",
    },
  },
};

const en: typeof sv = {
  app: "Sidekick",
  language: "Language",
  loading: "Loading…",
  titles: { start: "Task review", work: "Work", contacts: "Contacts" },

  signIn: {
    title: "Sign in",
    intro:
      "This page is open to you only. Get a one-time code on the computer that runs Sidekick and type it here.",
    code: "One-time code",
    codeHint: "Twelve letters. Capitals and hyphens make no difference.",
    submit: "Sign in",
    busy: "Signing in…",
    getCode: "How to get a code",
    getCodeBody:
      "Open a terminal in the folder where you installed Sidekick and run:",
    fromSource: "Running Sidekick from source?",
    fromSourceBody: "Run this in the project folder instead:",
    codeLife:
      "The code works once, for ten minutes. The terminal also shows a link that signs you in directly.",
    copy: "Copy the command",
    copied: "Copied",
    copyFailed: "Couldn’t copy. Select the text instead.",
    missing: "Type the code from the terminal.",
    malformed:
      "That doesn’t look like a code. It has twelve letters and no digits.",
    refused:
      "The code doesn’t work. It may be mistyped, too old or already used. Get a new one in the terminal.",
    limited: (wait) => `Too many attempts. Wait ${wait} and try again.`,
    seconds: (n) => (n === 1 ? "one second" : `${n} seconds`),
    minutes: (n) => (n === 1 ? "one minute" : `${n} minutes`),
    address:
      "This page is open at another address than the one Sidekick is set to. Open the address the terminal shows.",
    unreachable:
      "Sidekick isn’t answering. Check that the web workspace is running on the computer and try again.",
    server: "Something went wrong in Sidekick. Try again in a moment.",
  },
  expired: {
    title: "Sign in again",
    intro:
      "Your sign-in has expired. Nothing was saved after that, but what you typed is still here. Sign in to go on where you were.",
  },
  unreachable: {
    title: "No contact with Sidekick",
    text: "Check that the web workspace is running on the computer that runs Sidekick.",
    retry: "Try again",
    retrying: "Trying…",
  },
  bar: {
    label: "Page",
    ask: "Ask Claude",
    shares: "Claude can see what you have open",
    keys: "Keyboard shortcuts",
    more: "Language and sign out",
    signOut: "Sign out",
    signOutFailed: "Couldn’t sign out. You are still signed in.",
    lost: "No contact with Sidekick. Trying again.",
  },
  leaving: {
    title: "Sign out without saving?",
    text: "What you changed and did not save will be lost.",
    keep: "Keep editing",
  },
  ask: {
    title: "Ask Claude",
    intro:
      "On this page you decide. Claude works in the Claude app: copy a text, paste it there and come back. What Claude changes shows here within seconds.",
    close: "Close",
    review: "Review your tasks",
    goOn: "Go on with a review",
    plan: "Plan the day",
    planText: "Help me plan the day from my tasks",
    marked: (n) =>
      n === 1
        ? "Change the task you have marked"
        : `Change the ${n} tasks you have marked`,
    markedHow: "Replace “to Friday” with what you want done.",
    markedText: (n) =>
      n === 1
        ? "Move the task I have marked in Sidekick to Friday"
        : "Move the tasks I have marked in Sidekick to Friday",
  },
  marks: {
    label: "Marked tasks",
    mark: (title) => `Mark for Claude: ${title}`,
    markHint: "Mark for Claude (M). Shift and click marks several in a row.",
    unmarkHint: "Remove the mark (M)",
    count: (n) => `${n} marked`,
    seen: "Claude can see what you have marked.",
    unseen: "Claude can’t see what you have marked.",
    hidden: (n) =>
      n === 1
        ? "1 of them is not showing now."
        : `${n} of them are not showing now.`,
    full: "You can mark at most 25. The rest are not included.",
    ask: "Ask Claude",
    share: "Let Claude see",
    clear: "Clear",
    keys: {
      mark: "Mark for Claude",
      run: "Mark several in a row",
      clear: "Clear the marks",
    },
  },
};

export type WebLabels = typeof sv;

export function webLabelsFor(locale: AppLocale): WebLabels {
  return locale === "en" ? en : sv;
}

/** What to say to Claude, each with what it is for. The review's own words, so both places say the same. */
export function askTexts(
  locale: AppLocale,
  marked = 0,
): { what: string; how?: string; text: string }[] {
  const { ask } = webLabelsFor(locale);
  const review = triageLabelsFor(locale);
  return [
    ...(marked > 0
      ? [
          {
            what: ask.marked(marked),
            how: ask.markedHow,
            text: ask.markedText(marked),
          },
        ]
      : []),
    { what: ask.review, text: review.noneAsk },
    { what: ask.goOn, text: review.continueAsk },
    { what: ask.plan, text: ask.planText },
  ];
}

/** The commands that print a code, run on the computer that runs Sidekick (backend/src/sidekick/companion/cli.py). */
export const CODE_COMMANDS = {
  selfhost:
    "docker compose --env-file selfhost.env exec web python -m sidekick.companion.cli pair-browser",
  source:
    "uv run --project backend python -m sidekick.companion.cli pair-browser",
};
