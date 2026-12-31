/**
 * Texts of the Start room's home view (sv and en with equal keys): its headings, its rows, the ready conversations'
 * answers and receipts. Every sentence is put together from get_start's counts and closed codes; the only text the
 * server writes is the insight line and the titles, and those are shown as data, never as words of this file.
 */
type Part =
  | "insight"
  | "ready"
  | "suggestions"
  | "today"
  | "waiting"
  | "since_last"
  | "more"
  | "communications"
  | "priorities"
  | "review"
  | "next_step"
  | "pace"
  | "workload";

const homeEn = {
  dateLocale: "en-GB",
  /** The room's name in the strip ("Home" in English, "Start" in Swedish). */
  title: "Home",
  moreActions: "More actions for Home",
  refresh: "Refresh",
  /** Under an insight a model wrote (the latest automation run's own summary). */
  aiWritten: "Written by AI in an automation",
  readyHeading: "Ready to talk",
  /** Beside the conversation's title: when it became ready ("since 07:00"). */
  readySince: (time: string) => `since ${time}`,
  start: "Start",
  /** Skips the conversation for today on the server; the receipt offers Undo. */
  skip: "Not today",
  /** The skip's visible words; its name is `skip` (the words are the start of it). */
  skipShort: "Not today",
  /** What the card says where it cannot send the phrase itself (the phone app has no chat), on a line of its own. */
  sayInClaude: "Say to Claude",
  /** Where the card cannot send the phrase: the primary answer puts it on the clipboard, and the receipt says so. */
  copyPhrase: "Copy start phrase",
  /** The one line over "Copy start phrase": what the owner does with what the button copies. */
  copyHint: "Copy the start phrase and paste it into Claude.",
  /** The lead of the phrase as text under it, where the card has room: "Start phrase: …". */
  phraseLead: "Start phrase",
  copied: "Copied. Paste it in Claude.",
  copyFailed: "Couldn’t copy. Say the phrase to Claude.",
  /** The phrase shown as text; the one sent also names the conversation's id. */
  startPhrase: (title: string) => `Start the ready conversation “${title}”`,
  startMessage: (title: string, id: string) =>
    `Start the ready conversation “${title}” (${id}).`,
  sent: "Sent to Claude",
  skipped: (title: string) => `Not today: ${title}`,
  unskipped: (title: string) => `Back for today: ${title}`,
  undo: "Undo",
  skipFailed: "Could not skip it. Try again.",
  suggestions: "Suggestions",
  suggestionsWaiting: (pending: number) =>
    pending === 1
      ? "1 waits for your answer"
      : `${pending} wait for your answer`,
  /** The ring of a task of today: its accessible name, the receipt after it, Ångra's receipt and the failures. */
  completeTask: (title: string) => `Mark ${title} as done`,
  taskDone: (title: string) => `Done: ${title}`,
  /** The receipt of a tick that also marked the task's open steps done (`n` > 0, as the answer or the row counts them). */
  taskDoneWithSteps: (title: string, n: number) =>
    `Done: ${title} · ${n} ${n === 1 ? "step was" : "steps were"} marked as done at the same time`,
  taskReopened: (title: string) => `Reopened: ${title}`,
  completeFailed: "Could not mark it as done. Try again.",
  reopenFailed: "Could not undo. Try again.",
  /** Today's work list says its rule: the tasks due today and the overdue ones, the Agenda's Idag and Försenade groups. */
  todayTitle: "Today and overdue",
  todayHeading: (count: number) => `Today and overdue (${count})`,
  /** The list right under a "Next step" card that shows one of today's tasks: the rest, counted without the card's. */
  todayRestHeading: (count: number) => `Other tasks (${count})`,
  openAgenda: "Open Agenda",
  /**
   * Beside "Open Agenda": how many of today's tasks the list does not show, and under which of the Agenda's groups they
   * are (its headings Overdue and Today), so the one not shown can be found there.
   */
  moreTasks: (count: number, groups: readonly ("overdue" | "today")[]) =>
    groups.length === 0
      ? count === 1
        ? "1 more task"
        : `${count} more tasks`
      : `${count} more under ${groups
          .map((group) => (group === "overdue" ? "Overdue" : "Today"))
          .join(" and ")}`,
  dueToday: "Today",
  waitingTitle: "Waiting on others",
  waitingHeading: (count: number) => `Waiting on others (${count})`,
  /** "Erik Sjöstrand · 10 days": how long it has waited; without a name only that. */
  waitedDays: (days: number) =>
    days <= 0 ? "since today" : days === 1 ? "1 day" : `${days} days`,
  /** The button that lists the waiting tasks the rows do not show, in place. */
  waitingShowMore: (count: number, capped: boolean) =>
    capped ? "Show more" : `Show ${count} more`,
  waitingShowFewer: "Show fewer",
  waitingRestFailed: "Couldn’t read the rest of the list.",
  /** Where the rest cannot be read here: how many more there are, as information. */
  waitingMore: (count: number, capped: boolean) =>
    capped
      ? `${count}+ more tasks`
      : count === 1
        ? "1 more task"
        : `${count} more tasks`,
  /** The row to the Communications room; its line is built from two counts. */
  communications: "Communications",
  communicationsWaiting: (count: number) => `${count} waiting on you`,
  communicationsFollowUp: (count: number) =>
    count === 1 ? "1 follow-up today" : `${count} follow-ups today`,
  automations: "Automations",
  review: "Review",
  reviewDue: (cards: number) =>
    cards === 1 ? "1 card today" : `${cards} cards today`,
  failedToday: (count: number) =>
    count === 1 ? "1 failed today" : `${count} failed today`,
  /** "Since you last looked: 3 runs · 1 failed · 5 new suggestions · 2 answered". */
  sinceLast: "Since you last looked",
  runs: (count: number) => (count === 1 ? "1 run" : `${count} runs`),
  failedRuns: (count: number) => `${count} failed`,
  created: (count: number) =>
    count === 1 ? "1 new suggestion" : `${count} new suggestions`,
  decided: (count: number) => `${count} answered`,
  empty: "Nothing is waiting for you right now.",
  /** The one line under the insight: "Most important now: A · B · C", or the way to set them. */
  prioritiesLead: "Most important now",
  prioritiesEmpty: "Say what matters most right now",
  prioritiesOpen: (titles: string) =>
    `Most important now: ${titles}. Open Priorities`,
  /**
   * "Nästa steg" (next-step.tsx): one card at a time, at most three in a round. Every sentence is put together from
   * the closed codes and the dates of get_start's `next_step`; the headline is the record's own title, shown as data.
   */
  /** Today's pace: the group's name, its three choices and the failure. */
  pace: {
    label: "Pace today",
    calmer: "Calmer",
    usual: "As usual",
    extra: "Extra energy",
    failed: "Could not change the pace. Try again.",
  },
  /**
   * The lighter day (lighter-day.tsx), on a calmer pace only: how much today holds, and one Task that could move. The
   * words are about tasks, time and dates; they give no reason, no advice and no judgement.
   */
  lighter: {
    heading: "Today’s workload",
    tasks: (count: number) =>
      count === 0 ? "no tasks" : count === 1 ? "1 task" : `${count} tasks`,
    about: (time: string) => `about ${time}`,
    unestimated: (count: number) => `${count} without a time estimate`,
    /** The lead of the move; the days follow it: "Suggestion: from today to Wed 25 Nov". */
    suggestion: "Suggestion",
    fromTo: (from: string, to: string) => `from ${from} to ${to}`,
    /** The lead of what the proposed day holds now: "That day: 2 tasks · about 45 min". */
    thatDay: "That day",
    move: "Move",
    moveName: (title: string, day: string) => `Move ${title} to ${day}`,
    keep: "Leave it",
    keepName: (title: string) => `Leave it: ${title}`,
    kept: "Left where it is, nothing was changed",
    /** After a Task was left: shows the next one that could move. */
    more: "Show another task",
    moved: (title: string, day: string) => `Moved to ${day}: ${title}`,
    back: (title: string, day: string) => `Back to ${day}: ${title}`,
    changed: "The task has changed since, so it wasn’t moved",
    moveFailed: "Could not move the task. Try again.",
  },
  nextStep: {
    heading: "Next step",
    /** Beside the marks: "1 of 3". */
    position: (index: number, total: number) => `${index} of ${total}`,
    /** Said before a card to a screen reader: which suggestion of the round it is. */
    announce: (index: number, total: number) =>
      total > 1 ? `Suggestion ${index} of ${total}.` : "Suggestion.",
    kindTask: "Task",
    kindMatter: "Communications",
    /** The lead of the reason; the reason follows it in lower case: "Why now: 8 days overdue". */
    whyNow: "Why now",
    /** Over the Task or matter a card opened: where it came from and why ("From Home: 8 days overdue"). */
    fromStart: (why: string) => `From Home: ${why}`,
    /** The same line where the record says the why itself, beside the way on to the commitment's other record. */
    fromStartOnly: "From Home",
    overdueToday: (time: string | null) =>
      time ? `was due today at ${time}` : "was due today",
    overdue: "overdue",
    dueToday: (time: string | null) =>
      time ? `due today at ${time}` : "due today",
    dueSoon: (time: string | null) =>
      time ? `due tomorrow at ${time}` : "due tomorrow",
    followUpToday: "the follow-up is planned for today",
    followUpPast: (date: string) => `the follow-up was planned for ${date}`,
    followUp: "it is time to follow up",
    draftReady: "a draft is waiting for you",
    /** A reply saved as a draft at its service: why the card is there, the same on a card with another why, when. */
    unsentWhy: (service: string) =>
      `the reply is a draft in ${service}, not sent`,
    unsentElsewhere: (service: string) =>
      `The reply is a draft in ${service}, not sent.`,
    unsentSaved: (time: string) => `Saved ${time}, according to Claude`,
    /** A decision about the matter's draft whose answer was lost: the matter tells, with Check status. */
    draftAwaiting: "your decision on the draft awaits confirmation",
    priority: "it’s among your priorities",
    openTask: "Open the task",
    openMatter: "Open the matter",
    readDraft: "Read the draft",
    /** Changes nothing: the card only leaves this round, here in the app. On the last card of the round. */
    skip: "Skip for this round",
    /** The skip's visible words on the last card; its name stays `skip` (the words are the start of it). */
    skipShort: "Skip",
    /** The same skip while another card follows in the round: it shows the next one and changes nothing. */
    showNext: "Show next",
    showNextName: "Show the next suggestion",
    skipped: "Skipped for this round, nothing was changed",
    /** A draft written before the source was last read: not offered as a reply. */
    staleDraft:
      "The draft is out of date: the source may have changed since it was written.",
    /** The opened draft: read here, edited and decided in Communications. */
    draftLabel: "Draft, not sent",
    draftTo: (destination: string) => `To ${destination}`,
    draftSubject: (subject: string) => `Subject: ${subject}`,
    draftChecked: (time: string) => `The source was last read ${time}`,
    /** What approving the draft would allow, and how many files go along. */
    draftWay: {
      send: "Claude sends it once you approve and ask",
      provider_draft:
        "Claude saves it as a draft once you approve and ask, you send it",
    },
    draftFiles: (count: number) =>
      `${count} ${count === 1 ? "attachment" : "attachments"}`,
    draftHandOff: "You edit and approve it in Communications.",
    draftReading: "Reading the draft",
    draftFailed: "Couldn’t read the draft.",
    draftChanged:
      "The draft has changed since this page was read. Open the matter to see what applies now.",
    openInCommunications: "Open in Communications",
    closeDraft: "Close the draft",
    nothing: "Nothing needs you right now.",
    allDeferred: "Everything is set for later.",
    roundDone: "You’ve been through this round.",
    newRound: "New round",
    /** A source that could not be read, then what that means for what is shown. */
    unread: (sources: readonly ("tasks" | "communications")[]): string =>
      sources.length > 1
        ? "Couldn’t read tasks and Communications."
        : sources[0] === "communications"
          ? "Couldn’t read Communications."
          : "Couldn’t read all tasks.",
    unreadWithCards: "The suggestions may be incomplete.",
    unreadWithout: "Something may still be waiting.",
  },
  /** A part the server could not read; the rest of the page stands. */
  unavailable: {
    insight: "Couldn’t refresh the insight",
    ready: "Couldn’t refresh the ready conversations",
    suggestions: "Couldn’t refresh the suggestions",
    today: "Couldn’t refresh today’s tasks",
    waiting: "Couldn’t refresh what waits on others",
    since_last: "Couldn’t refresh the automations",
    more: "Couldn’t refresh the counts",
    communications: "Couldn’t refresh Communications",
    priorities: "Couldn’t refresh Priorities",
    review: "Couldn’t refresh the review",
    next_step: "Couldn’t refresh the next step",
    pace: "Couldn’t refresh today’s pace",
    workload: "Couldn’t refresh today’s workload",
  } satisfies Record<Part, string>,
};

export type HomeLabels = typeof homeEn;

const homeSv: HomeLabels = {
  dateLocale: "sv-SE",
  title: "Start",
  moreActions: "Fler val för Start",
  refresh: "Uppdatera",
  aiWritten: "Skrivet av AI i en automation",
  readyHeading: "Redo att prata",
  readySince: (time) => `sedan ${time}`,
  start: "Starta",
  skip: "Inte idag",
  skipShort: "Inte idag",
  sayInClaude: "Säg till Claude",
  copyPhrase: "Kopiera startfras",
  copyHint: "Kopiera startfrasen och klistra in den i Claude.",
  phraseLead: "Startfras",
  copied: "Kopierad. Klistra in i Claude.",
  copyFailed: "Det gick inte att kopiera. Säg frasen till Claude.",
  startPhrase: (title) => `Starta det färdiga samtalet ”${title}”`,
  startMessage: (title, id) =>
    `Starta det färdiga samtalet ”${title}” (${id}).`,
  sent: "Skickat till Claude",
  skipped: (title) => `Inte idag: ${title}`,
  unskipped: (title) => `Tillbaka för idag: ${title}`,
  undo: "Ångra",
  skipFailed: "Det gick inte att lägga undan samtalet. Försök igen.",
  suggestions: "Förslag",
  suggestionsWaiting: (pending) => `${pending} väntar på ditt svar`,
  completeTask: (title) => `Markera ${title} som klar`,
  taskDone: (title) => `Klar: ${title}`,
  taskDoneWithSteps: (title, n) =>
    `Klar: ${title} · ${n} steg markerades samtidigt som ${n === 1 ? "klart" : "klara"}`,
  taskReopened: (title) => `Öppen igen: ${title}`,
  completeFailed: "Det gick inte att markera som klar. Försök igen.",
  reopenFailed: "Det gick inte att ångra. Försök igen.",
  todayTitle: "Idag och försenat",
  todayHeading: (count) => `Idag och försenat (${count})`,
  todayRestHeading: (count) => `Övriga uppgifter (${count})`,
  openAgenda: "Öppna Agenda",
  moreTasks: (count, groups) =>
    groups.length === 0
      ? count === 1
        ? "1 uppgift till"
        : `${count} uppgifter till`
      : `${count} till under ${groups
          .map((group) => (group === "overdue" ? "Försenade" : "Idag"))
          .join(" och ")}`,
  dueToday: "Idag",
  waitingTitle: "Väntar på andra",
  waitingHeading: (count) => `Väntar på andra (${count})`,
  waitedDays: (days) =>
    days <= 0 ? "sedan idag" : days === 1 ? "1 dag" : `${days} dagar`,
  waitingShowMore: (count, capped) =>
    capped ? "Visa fler" : `Visa ${count} till`,
  waitingShowFewer: "Visa färre",
  waitingRestFailed: "Kunde inte hämta resten av listan.",
  waitingMore: (count, capped) =>
    capped
      ? `Ytterligare ${count}+ uppgifter`
      : count === 1
        ? "Ytterligare 1 uppgift"
        : `Ytterligare ${count} uppgifter`,
  communications: "Kommunikation",
  communicationsWaiting: (count) => `${count} väntar på dig`,
  communicationsFollowUp: (count) =>
    count === 1 ? "1 uppföljning idag" : `${count} uppföljningar idag`,
  automations: "Automationer",
  review: "Repetition",
  reviewDue: (cards) => `${cards} kort idag`,
  failedToday: (count) => `${count} misslyckades idag`,
  sinceLast: "Sedan sist",
  runs: (count) => (count === 1 ? "1 körning" : `${count} körningar`),
  failedRuns: (count) => `${count} misslyckades`,
  created: (count) => (count === 1 ? "1 nytt förslag" : `${count} nya förslag`),
  decided: (count) => `${count} besvarade`,
  empty: "Inget som väntar på dig just nu.",
  prioritiesLead: "Viktigast nu",
  prioritiesEmpty: "Säg vad som är viktigast just nu",
  prioritiesOpen: (titles) => `Viktigast nu: ${titles}. Öppna Prioriteringar`,
  pace: {
    label: "Tempo idag",
    calmer: "Lugnare",
    usual: "Som vanligt",
    extra: "Extra energi",
    failed: "Kunde inte ändra tempot. Försök igen.",
  },
  lighter: {
    heading: "Dagens arbetsmängd",
    tasks: (count) =>
      count === 0
        ? "inga uppgifter"
        : count === 1
          ? "1 uppgift"
          : `${count} uppgifter`,
    about: (time) => `cirka ${time}`,
    unestimated: (count) => `${count} utan tidsuppskattning`,
    suggestion: "Förslag",
    fromTo: (from, to) => `från ${from} till ${to}`,
    thatDay: "Den dagen",
    move: "Flytta",
    moveName: (title, day) => `Flytta ${title} till ${day}`,
    keep: "Låt ligga kvar",
    keepName: (title) => `Låt ligga kvar: ${title}`,
    kept: "Ligger kvar, inget är ändrat",
    more: "Visa en annan uppgift",
    moved: (title, day) => `Flyttad till ${day}: ${title}`,
    back: (title, day) => `Tillbaka till ${day}: ${title}`,
    changed: "Uppgiften har ändrats sedan dess och flyttades inte",
    moveFailed: "Det gick inte att flytta uppgiften. Försök igen.",
  },
  nextStep: {
    heading: "Nästa steg",
    position: (index, total) => `${index} av ${total}`,
    announce: (index, total) =>
      total > 1 ? `Förslag ${index} av ${total}.` : "Förslag.",
    kindTask: "Uppgift",
    kindMatter: "Kommunikation",
    whyNow: "Varför nu",
    fromStart: (why) => `Från Start: ${why}`,
    fromStartOnly: "Från Start",
    overdueToday: (time) =>
      time ? `skulle vara klar idag ${time}` : "skulle vara klar idag",
    overdue: "försenad",
    dueToday: (time) =>
      time ? `ska vara klar idag ${time}` : "ska vara klar idag",
    dueSoon: (time) =>
      time ? `ska vara klar i morgon ${time}` : "ska vara klar i morgon",
    followUpToday: "uppföljningen är planerad till idag",
    followUpPast: (date) => `uppföljningen var planerad till ${date}`,
    followUp: "det är dags att följa upp",
    draftReady: "ett utkast väntar på dig",
    unsentWhy: (service) =>
      `svaret ligger som utkast i ${service}, inte skickat`,
    unsentElsewhere: (service) =>
      `Svaret ligger som utkast i ${service}, inte skickat.`,
    unsentSaved: (time) => `Sparat ${time} enligt Claude`,
    draftAwaiting: "ditt beslut om utkastet inväntar besked",
    priority: "står bland dina prioriteringar",
    openTask: "Öppna uppgiften",
    openMatter: "Öppna ärendet",
    readDraft: "Läs förslaget",
    skip: "Hoppa över i den här omgången",
    skipShort: "Hoppa över",
    showNext: "Visa nästa",
    showNextName: "Visa nästa förslag",
    skipped: "Överhoppad i den här omgången, inget är ändrat",
    staleDraft:
      "Utkastet är inaktuellt: källan kan ha ändrats sedan det skrevs.",
    draftLabel: "Utkast, inte skickat",
    draftTo: (destination) => `Till ${destination}`,
    draftSubject: (subject) => `Ämne: ${subject}`,
    draftChecked: (time) => `Källan lästes senast ${time}`,
    draftWay: {
      send: "Claude skickar det när du har godkänt och bett om det",
      provider_draft:
        "Claude lägger det som utkast när du har godkänt och bett om det, du skickar själv",
    },
    draftFiles: (count) => `${count} ${count === 1 ? "bilaga" : "bilagor"}`,
    draftHandOff: "Ändra och godkänn gör du i Kommunikation.",
    draftReading: "Läser förslaget",
    draftFailed: "Kunde inte läsa förslaget.",
    draftChanged:
      "Utkastet har ändrats sedan sidan lästes. Öppna ärendet för att se det som gäller nu.",
    openInCommunications: "Öppna i Kommunikation",
    closeDraft: "Stäng förslaget",
    nothing: "Inget behöver dig just nu.",
    allDeferred: "Allt är uppskjutet till senare.",
    roundDone: "Du har gått igenom den här omgången.",
    newRound: "Ny omgång",
    unread: (sources) =>
      sources.length > 1
        ? "Kunde inte läsa uppgifter och Kommunikation."
        : sources[0] === "communications"
          ? "Kunde inte läsa Kommunikation."
          : "Kunde inte läsa alla uppgifter.",
    unreadWithCards: "Förslagen kan vara ofullständiga.",
    unreadWithout: "Något kan vänta ändå.",
  },
  unavailable: {
    insight: "Kunde inte uppdatera insikten",
    ready: "Kunde inte uppdatera de färdiga samtalen",
    suggestions: "Kunde inte uppdatera förslagen",
    today: "Kunde inte uppdatera dagens uppgifter",
    waiting: "Kunde inte uppdatera det som väntar på andra",
    since_last: "Kunde inte uppdatera automationerna",
    more: "Kunde inte uppdatera siffrorna",
    communications: "Kunde inte uppdatera Kommunikation",
    priorities: "Kunde inte uppdatera Prioriteringar",
    review: "Kunde inte uppdatera repetitionen",
    next_step: "Kunde inte uppdatera nästa steg",
    pace: "Kunde inte uppdatera dagens tempo",
    workload: "Kunde inte uppdatera dagens arbetsmängd",
  },
};

export function homeLabelsFor(locale: string): HomeLabels {
  return locale.startsWith("en") ? homeEn : homeSv;
}

/** Both languages, for the locale parity test. */
export const HOME_LABELS = { sv: homeSv, en: homeEn } as const;
