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
  /** Under "Pausa minnet" before it is pressed: what a pause does, in the form of `sourcesNote` ("Paus: …"). */
  pauseNote: string;
  /** Under "Återuppta minnet" while memory is paused: what waits and what is kept. */
  pausedNote: string;
  /** Under "Sources": what Off means for a source, before the owner touches a switch. */
  sourcesNote: string;
  /** The fold that explains the five things apart. */
  howTitle: string;
  /** Its entries, each a situation (not an action: the buttons are the actions) and what it means. */
  how: readonly { term: string; text: string }[];
};

export const memoryNotesEn: MemoryNoteLabels = {
  memoryExplain:
    "Text from the sources that are on goes to the language model you connected to memory. It picks out facts, which are stored on your Sidekick server so Claude can ask about them later.",
  pauseNote:
    "Pause: new text waits. What Sidekick already remembers is kept, but Claude can’t ask about it. Sync and access to your records aren’t affected.",
  pausedNote:
    "While memory is paused, new text waits and is added when you resume. What Sidekick already remembers is kept, but Claude can’t ask about it. Sync and access to your records aren’t affected.",
  sourcesNote:
    "Off: Sidekick forgets what it saved from that source. Your own records, sync and access don’t change.",
  howTitle: "How memory works",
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
  pauseNote:
    "Paus: ny text väntar. Det Sidekick redan minns finns kvar, men Claude kan inte fråga om det. Synk och åtkomst till dina poster påverkas inte.",
  pausedNote:
    "Under pausen väntar ny text och läggs till när du återupptar. Det Sidekick redan minns finns kvar, men Claude kan inte fråga om det. Synk och åtkomst till dina poster påverkas inte.",
  sourcesNote:
    "Av: Sidekick glömmer det som sparats från källan. Dina egna poster, synk och åtkomst ändras inte.",
  howTitle: "Så fungerar minnet",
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
