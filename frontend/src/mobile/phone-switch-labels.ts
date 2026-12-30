import type { AppLocale } from "@/features/mcp-apps/app-locale";
import type { LeftKind } from "./sidekick-native";

/**
 * The texts about switching phones (phone-switch.tsx, unpair.tsx): what this phone still holds, by kind, and whether the
 * server has confirmed that it has everything. The type makes the Swedish and English sets identical; Swedish is the
 * default. A heading ends without a full stop, a sentence with one.
 */
export type SwitchLabels = {
  /** The screen's title, and the row and the button that open it. */
  title: string;
  intro: string;
  /** The four headings: the only one that says everything arrived needs an answer from the server. */
  notYet: string;
  checkingTitle: string;
  unconfirmed: string;
  receipt: string;
  receiptText: (clock: string) => string;
  /** What no count can know: words in a form that is open and not saved. */
  openForm: string;
  noAnswer: string;
  unreadable: string;
  /** A queue or a kept text could not be read and was moved aside: what lay in it is not known. */
  damaged: string;
  /** What waits, by kind, as the row's name before its count. `other` is a kind a newer phone build has. */
  kinds: Record<LeftKind, string> & { other: string };
  waiting: { heading: string; text: string };
  failed: { heading: string; text: string; show: string };
  drafts: {
    heading: string;
    text: string;
    journal: string;
    plan: string;
    photos: string;
  };
  unanswered: {
    heading: string;
    text: string;
    entry: string;
    decision: string;
  };
  lost: { heading: string; text: string; row: string; seen: string };
  health: {
    heading: string;
    waiting: string;
    /** Stopped or deleted, and not confirmed by the server. */
    deleting: string;
    text: string;
    /** In the question before the phone is disconnected. */
    lost: string;
    undeleted: string;
  };
  send: string;
  checkAgain: string;
  checking: string;
  /** In the question before the phone is disconnected: what it loses, or that this is not yet or cannot be counted. */
  counting: string;
  willBeLost: (count: number) => string;
  mayBeLost: (count: number) => string;
  nothingWaits: string;
  notSure: string;
  lostWhenUnknown: string;
};

export const switchLabelsSv: SwitchLabels = {
  title: "Byta telefon",
  intro:
    "Para ihop den nya telefonen. När allt är framme kan du koppla från den här.",
  notYet: "Allt är inte framme än",
  checkingTitle: "Kontrollerar att allt är framme",
  unconfirmed: "Det går inte att bekräfta att allt är framme",
  receipt: "Allt är framme",
  receiptText: (clock) =>
    `Inget väntar längre på den här telefonen. Servern svarade kl. ${clock}.`,
  openForm: "Text i ett öppet formulär räknas först när du har sparat den.",
  noAnswer: "Servern svarade inte. Försök igen när telefonen har nät.",
  unreadable: "Det gick inte att läsa vad som väntar på telefonen.",
  damaged:
    "Något som sparats på telefonen går inte att läsa. Vad det var är inte känt.",
  kinds: {
    write_journal_entry: "Nya anteckningar",
    update_journal_entry: "Ändrade anteckningar",
    create_task: "Nya uppgifter",
    update_task: "Ändrade uppgifter",
    task: "Avbockade uppgifter",
    reschedule_task: "Flyttade uppgifter",
    snooze_reminder: "Uppskjutna påminnelser",
    update_project: "Ändrade projekt",
    purchase: "Köp i Inköp",
    add: "Nya varor i Inköp",
    capture_to_library: "Sparat till Biblioteket",
    other: "Andra ändringar",
  },
  waiting: {
    heading: "Väntar på att skickas",
    text: "Skickas när telefonen når servern.",
  },
  failed: {
    heading: "Skickades inte",
    text: "Skickas inte automatiskt.",
    show: "Visa",
  },
  drafts: {
    heading: "Finns bara på telefonen",
    text: "Utkast skickas aldrig automatiskt. Spara eller ta bort dem.",
    journal: "Utkast i Dagbok",
    plan: "Utkast till AI-plan",
    photos: "Foton som inte skickats",
  },
  unanswered: {
    heading: "Fick inget svar",
    text: "Kan ha kommit fram eller inte. Se i Dagbok och Kommunikation.",
    entry: "Nya anteckningar",
    decision: "Beslut om svar",
  },
  lost: {
    heading: "Sparades inte",
    text: "Servern tog aldrig emot dem. Kontrollera uppgifterna i Arbete.",
    row: "Avbockade eller flyttade uppgifter",
    seen: "Jag har kontrollerat",
  },
  health: {
    heading: "Hälsa",
    waiting: "Väntar på att skickas",
    deleting: "Inte raderat på servern än",
    text: "Skickas när telefonen når servern.",
    lost: "Hälsodata och svar som väntar på telefonen går förlorade.",
    undeleted:
      "Något du har raderat eller stoppat under Hälsa har inte nått servern. Telefonen försöker en sista gång när du kopplar från. Går det inte har servern det kvar.",
  },
  send: "Skicka nu",
  checkAgain: "Försök igen",
  checking: "Frågar servern…",
  counting: "Räknar vad som väntar på telefonen…",
  willBeLost: (count) =>
    count === 1
      ? "1 ändring på telefonen har inte skickats och går förlorad."
      : `${count} ändringar på telefonen har inte skickats och går förlorade.`,
  mayBeLost: (count) =>
    count === 1
      ? "1 ändring fick inget svar och kan gå förlorad."
      : `${count} ändringar fick inget svar och kan gå förlorade.`,
  nothingWaits: "Inget väntar på telefonen.",
  notSure: "Det är inte säkert att allt är framme. Se under Byta telefon.",
  lostWhenUnknown:
    "Det gick inte att räkna vad som väntar på telefonen. Det som inte har skickats går förlorat.",
};

export const switchLabelsEn: SwitchLabels = {
  title: "Switch phones",
  intro:
    "Pair the new phone. Once everything has arrived, you can disconnect this one.",
  notYet: "Not everything has arrived yet",
  checkingTitle: "Checking that everything has arrived",
  unconfirmed: "Can’t confirm that everything has arrived",
  receipt: "Everything has arrived",
  receiptText: (clock) =>
    `Nothing is waiting on this phone any more. The server answered at ${clock}.`,
  openForm: "Text in an open form only counts once you have saved it.",
  noAnswer:
    "The server didn’t answer. Try again when the phone has a connection.",
  unreadable: "Couldn’t read what is waiting on this phone.",
  damaged:
    "Something saved on this phone can’t be read. What it was isn’t known.",
  kinds: {
    write_journal_entry: "New journal entries",
    update_journal_entry: "Edited journal entries",
    create_task: "New tasks",
    update_task: "Edited tasks",
    task: "Completed tasks",
    reschedule_task: "Moved tasks",
    snooze_reminder: "Snoozed reminders",
    update_project: "Edited projects",
    purchase: "Purchases in Shopping",
    add: "New items in Shopping",
    capture_to_library: "Saved to the Library",
    other: "Other changes",
  },
  waiting: {
    heading: "Waiting to be sent",
    text: "Sent when the phone reaches the server.",
  },
  failed: {
    heading: "Not sent",
    text: "Not sent automatically.",
    show: "Show",
  },
  drafts: {
    heading: "Only on this phone",
    text: "Drafts are never sent automatically. Save or delete them.",
    journal: "Drafts in Journal",
    plan: "AI plan drafts",
    photos: "Photos not sent",
  },
  unanswered: {
    heading: "Got no answer",
    text: "May have arrived or not. Look in Journal and Communications.",
    entry: "New journal entries",
    decision: "Decisions on replies",
  },
  lost: {
    heading: "Not saved",
    text: "The server never accepted them. Check the tasks in Work.",
    row: "Completed or moved tasks",
    seen: "I have checked",
  },
  health: {
    heading: "Health",
    waiting: "Waiting to be sent",
    deleting: "Not deleted on the server yet",
    text: "Sent when the phone reaches the server.",
    lost: "Health data and answers waiting on this phone will be lost.",
    undeleted:
      "Something you deleted or stopped under Health hasn’t reached the server. The phone tries one last time when you disconnect. If that fails, the server still has it.",
  },
  send: "Send now",
  checkAgain: "Try again",
  checking: "Asking the server…",
  counting: "Counting what is waiting on this phone…",
  willBeLost: (count) =>
    count === 1
      ? "1 change on this phone hasn’t been sent and will be lost."
      : `${count} changes on this phone haven’t been sent and will be lost.`,
  mayBeLost: (count) =>
    count === 1
      ? "1 change got no answer and may be lost."
      : `${count} changes got no answer and may be lost.`,
  nothingWaits: "Nothing is waiting on this phone.",
  notSure: "It isn’t certain that everything has arrived. See Switch phones.",
  lostWhenUnknown:
    "Couldn’t count what is waiting on this phone. Anything not sent will be lost.",
};

export function switchLabelsFor(locale: AppLocale): SwitchLabels {
  return locale === "en" ? switchLabelsEn : switchLabelsSv;
}
