/**
 * The memory view's lines about what its switches do (memory-view.tsx): what the memory is, what pausing does before the
 * owner presses it, and what Off means for a source. They are written from what the server does: while memory is paused
 * no new text is sent and `recall_memory` answers "paused" (so Claude cannot ask), what is kept stays; a source that is
 * off is not read and not recalled, and the owner confirms before it is switched off. Swedish first. A sentence ends
 * with a full stop. These lines never say the memory is deleted, gone or permanent (the owner's rule for memory words).
 */
export type MemoryNoteLabels = {
  /** What the memory is, one short paragraph. */
  memoryExplain: string;
  /** Where the text goes (the language model the owner connected), a paragraph of its own. */
  memoryExplainModel: string;
  /** Before the owner presses Pause: what it does and what it leaves alone. */
  pauseNote: string;
  /** While memory is paused: what waits and what is kept. */
  pausedNote: string;
  /** Under "Sources": what Off means for a source. */
  sourcesNote: string;
};

export const memoryNotesEn: MemoryNoteLabels = {
  memoryExplain:
    "Sidekick keeps facts from the sources that are on, so Claude can ask about them in later conversations.",
  memoryExplainModel:
    "The text of those records goes to the language model you connected to memory, which picks out facts. The facts are stored on your Sidekick server.",
  pauseNote:
    "Pausing stops new updates to memory. What Sidekick already remembers is kept, but Claude can’t ask about it until you resume.",
  pausedNote:
    "While memory is paused, new text waits and is added when you resume. What Sidekick already remembers is kept, but Claude can’t ask about it.",
  sourcesNote:
    "Off: Sidekick stops reading that source and Claude can’t ask about it. You confirm first. Your own records don’t change.",
};

export const memoryNotesSv: MemoryNoteLabels = {
  memoryExplain:
    "Sidekick sparar fakta från de källor som är på, så att Claude kan fråga om dem i senare samtal.",
  memoryExplainModel:
    "Texten i de posterna skickas till den språkmodell du har kopplat till minnet, som plockar ut fakta. Fakta sparas på din Sidekick-server.",
  pauseNote:
    "Pausen stoppar nya uppdateringar av minnet. Det Sidekick redan minns finns kvar, men Claude kan inte fråga om det förrän du återupptar.",
  pausedNote:
    "Under pausen väntar ny text och läggs till när du återupptar. Det Sidekick redan minns finns kvar, men Claude kan inte fråga om det.",
  sourcesNote:
    "Av: Sidekick slutar läsa källan och Claude kan inte fråga om den. Du får bekräfta först. Dina egna poster ändras inte.",
};
