/**
 * The memory view's lines about what its switches do (memory-view.tsx): what the memory is, what pausing and Off do,
 * and "Så fungerar minnet", which sets the five apart: pausing all of memory, turning one source off, the owner's own
 * records, Borttaget, and sync and access, which the memory does not govern. They are written from what the server does (memory/application/settings.py and sync.py):
 * - paused: no new text is sent and `recall_memory` answers "paused" (so Claude cannot ask); what is kept stays, and
 *   what waits is sent on resume; forgetting still runs.
 * - a source off: it is not read and not recalled, and its saved facts are forgotten by the next sync passes (a few
 *   minutes); what was on its way is not kept either; on again, the source is imported anew from the start.
 * - the owner's own records never change; a record in Borttaget is hidden from recall and forgotten only when it is
 *   deleted for good.
 * Swedish first. A sentence ends with a full stop. Memory words say "glömmer" (forgets), never "raderar" (deletes): delete
 * is kept for the owner's own records.
 */
import { effectEn, effectSv } from "../mcp-apps/ui/effect-text";
import type { MemoryDomain } from "./transport";

/** How a memory domain reads inside a sentence. Swedish has an indefinite and a definite form. */
type DomainForms = Record<
  MemoryDomain,
  { indefinite: string; definite: string }
>;

export const SV_DOMAIN_FORMS: DomainForms = {
  journal: { indefinite: "dagbok", definite: "dagboken" },
  contacts: { indefinite: "kontakter", definite: "kontakterna" },
  projects: { indefinite: "projekt", definite: "projekten" },
  tasks: { indefinite: "uppgifter", definite: "uppgifterna" },
};

export const EN_DOMAIN_FORMS: DomainForms = {
  journal: { indefinite: "journal", definite: "journal" },
  contacts: { indefinite: "contacts", definite: "contacts" },
  projects: { indefinite: "projects", definite: "projects" },
  tasks: { indefinite: "tasks", definite: "tasks" },
};

/** One record of a memory source, singular and plural: what a row of `memory_sources` is for the domain. */
export const SV_RECORD_NOUNS: Record<MemoryDomain, readonly [string, string]> =
  {
    journal: ["anteckning", "anteckningar"],
    contacts: ["kontakt", "kontakter"],
    projects: ["projekt", "projekt"],
    tasks: ["uppgift", "uppgifter"],
  };

export const EN_RECORD_NOUNS: Record<MemoryDomain, readonly [string, string]> =
  {
    journal: ["entry", "entries"],
    contacts: ["contact", "contacts"],
    projects: ["project", "projects"],
    tasks: ["task", "tasks"],
  };

export type MemoryNoteLabels = {
  /** What the memory is and where its text goes, one short paragraph. */
  memoryExplain: string;
  /** Under "Pausa minnet" before it is pressed: what a pause does, in the form of `sourcesNote` ("Paus: …"), and when. */
  pauseNote: string;
  /** Under "Återuppta minnet" while memory is paused: what waits and what is kept. */
  pausedNote: string;
  /** The same two in the inline card, which must fit a phone screen: two short lines, and Öppna leads to the whole. */
  pauseNoteShort: string;
  pausedNoteShort: string;
  /** Under "Sources": what Off means for a source, before the owner touches a switch, and that it waits for a yes. */
  sourcesNote: string;
  /** The fold that explains the five things apart. */
  howTitle: string;
  /**
   * A memory change the server refused because the settings changed after the owner looked: nothing was changed, then
   * why (`asked`: while the owner confirmed a source off) and whether the settings could be read again (`read`), then
   * each difference (`memoryChange*`).
   */
  memoryChangedTitle: string;
  memoryChangedBody: (asked: boolean, read: boolean) => string;
  memoryChangePaused: string;
  memoryChangeResumed: string;
  memoryChangeDomain: (name: string, on: boolean) => string;
  /** Its entries, each a situation (not an action: the buttons are the actions) and what it means. */
  how: readonly { term: string; text: string }[];
};

/** What resuming will process (memory-waiting.tsx): the counts per source that is on, from get_memory_status. */
export type MemoryWaitingLabels = {
  /** Over the counts while something waits. */
  waitingTitle: string;
  /** "2 entries and 1 task": each source's own noun. */
  waitingCount: (
    rows: readonly { domain: MemoryDomain; count: number }[],
  ) => string;
  /** In the counts' place when nothing waits. */
  waitingNone: string;
  /** On a host with an outbox: the counts are the server's, and what is still on the phone comes on top. */
  waitingScope: string;
  /** The way to the entries, where one is kept out of memory from its menu. */
  waitingOpenJournal: string;
  /** Under it: why to go there before resuming. */
  waitingExclude: string;
  /** The same in the inline card, where no button leads there: it names the room. */
  waitingExcludeThere: string;
};

function countList(
  locale: string,
  nouns: Record<MemoryDomain, readonly [string, string]>,
  rows: readonly { domain: MemoryDomain; count: number }[],
): string {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(
    rows.map(
      ({ domain, count }) => `${count} ${nouns[domain][count === 1 ? 0 : 1]}`,
    ),
  );
}

export const memoryWaitingEn: MemoryWaitingLabels = {
  waitingTitle: "Processed when you resume",
  waitingCount: (rows) => countList("en-GB", EN_RECORD_NOUNS, rows),
  waitingNone: "Nothing is waiting to be processed.",
  waitingScope:
    "Counted on the server. What is only on the phone is added once it has been sent.",
  waitingOpenJournal: "Open Journal",
  waitingExclude:
    "Open an entry and choose Keep out of memory before you resume.",
  waitingExcludeThere:
    "To leave an entry out, first choose Keep out of memory on it in Journal.",
};

export const memoryWaitingSv: MemoryWaitingLabels = {
  waitingTitle: "Behandlas när du återupptar",
  waitingCount: (rows) => countList("sv-SE", SV_RECORD_NOUNS, rows),
  waitingNone: "Inget väntar på att behandlas.",
  waitingScope:
    "Räknat på servern. Det som bara finns på telefonen läggs till när det har skickats.",
  waitingOpenJournal: "Öppna Dagbok",
  waitingExclude:
    "Öppna en anteckning och välj Håll utanför minnet innan du återupptar.",
  waitingExcludeThere:
    "Ska en anteckning inte med? Välj först Håll utanför minnet på den i Dagbok.",
};

export const memoryNotesEn: MemoryNoteLabels = {
  memoryExplain:
    "Text from the sources that are on goes to the language model you connected to memory. It picks out facts, which are stored on your Sidekick server so Claude can ask about them later.",
  pauseNote: `Pause: new text waits. What Sidekick already remembers is kept, but Claude can’t ask about it. Sync and access to your records aren’t affected. ${effectEn.now}`,
  pausedNote:
    "While memory is paused, new text waits and is added when you resume. What Sidekick already remembers is kept, but Claude can’t ask about it. Sync and access to your records aren’t affected.",
  pauseNoteShort: `New text waits and Claude can’t ask. Nothing is lost. ${effectEn.now}`,
  pausedNoteShort: "New text waits and Claude can’t ask. Nothing is lost.",
  sourcesNote: `Off: Sidekick forgets what it saved from that source. Your own records, sync and access don’t change. ${effectEn.confirm}`,
  howTitle: "How memory works",
  memoryChangedTitle: "Nothing was changed",
  memoryChangedBody: (asked, read) =>
    `${asked ? "The memory settings changed while you were confirming." : "The memory settings changed elsewhere."} ${
      read
        ? "They are shown as they are now."
        : "They couldn’t be read again, so what is shown may be old."
    }`,
  memoryChangePaused: "Memory was paused",
  memoryChangeResumed: "Memory was resumed",
  memoryChangeDomain: (name, on) => `${name} was turned ${on ? "on" : "off"}`,
  how: [
    {
      term: "While memory is paused",
      text: "Applies to every source. Nothing new goes to the language model and Claude can’t ask the memory. Saved facts are kept, and what is waiting is added when you resume.",
    },
    {
      term: "When a source is off",
      text: "Sidekick stops reading the source and forgets its facts within a few minutes. Nothing on its way from it is kept. If you turn it on again, its memory is built up from the start.",
    },
    {
      term: "Your own records",
      text: "Memory never changes your journal entries, contacts, projects or tasks.",
    },
    {
      term: "Records in Deleted",
      text: "Claude can’t ask about what lies in Deleted. Sidekick forgets it only when it is deleted permanently.",
    },
    {
      term: "Sync and access",
      text: "Memory doesn’t govern them. Your records sync between the phone and the server as usual, and Connections shows who may read them.",
    },
  ],
};

export const memoryNotesSv: MemoryNoteLabels = {
  memoryExplain:
    "Text från källorna som är på skickas till den språkmodell du har kopplat till minnet. Den plockar ut fakta, som sparas på din Sidekick-server så att Claude kan fråga om dem senare.",
  pauseNote: `Paus: ny text väntar. Det Sidekick redan minns finns kvar, men Claude kan inte fråga om det. Synk och åtkomst till dina poster påverkas inte. ${effectSv.now}`,
  pausedNote:
    "Under pausen väntar ny text och läggs till när du återupptar. Det Sidekick redan minns finns kvar, men Claude kan inte fråga om det. Synk och åtkomst till dina poster påverkas inte.",
  pauseNoteShort: `Ny text väntar och Claude kan inte fråga. Inget glöms. ${effectSv.now}`,
  pausedNoteShort: "Ny text väntar och Claude kan inte fråga. Inget glöms.",
  sourcesNote: `Av: Sidekick glömmer det som sparats från källan. Dina egna poster, synk och åtkomst ändras inte. ${effectSv.confirm}`,
  howTitle: "Så fungerar minnet",
  memoryChangedTitle: "Inget ändrades",
  memoryChangedBody: (asked, read) =>
    `${asked ? "Minnesinställningarna ändrades medan du bekräftade." : "Minnesinställningarna ändrades på annat håll."} ${
      read
        ? "De visas som de är nu."
        : "Det gick inte att läsa in dem igen, så det som visas kan vara gammalt."
    }`,
  memoryChangePaused: "Minnet pausades",
  memoryChangeResumed: "Minnet återupptogs",
  memoryChangeDomain: (name, on) => `${name} slogs ${on ? "på" : "av"}`,
  how: [
    {
      term: "När minnet är pausat",
      text: "Gäller alla källor. Inget nytt skickas till språkmodellen och Claude kan inte fråga om minnet. Sparade fakta finns kvar, och det som väntar läggs till när du återupptar.",
    },
    {
      term: "När en källa är av",
      text: "Sidekick slutar läsa källan och glömmer fakta från den inom några minuter. Inget av det som är på väg därifrån sparas. Slår du på källan igen byggs minnet av den upp från början.",
    },
    {
      term: "Dina egna poster",
      text: "Minnet ändrar aldrig dina anteckningar, kontakter, projekt eller uppgifter.",
    },
    {
      term: "Poster i Borttaget",
      text: "Det som ligger i Borttaget kan Claude inte fråga om. Sidekick glömmer det först när det raderas för gott.",
    },
    {
      term: "Synk och åtkomst",
      text: "Minnet styr inte dem. Dina poster synkas mellan telefonen och servern som vanligt, och under Anslutningar ser du vem som får läsa dem.",
    },
  ],
};
