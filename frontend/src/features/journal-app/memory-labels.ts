import type { AppLocale } from "../mcp-apps/app-locale";

/**
 * The sentences about keeping one entry out of Claude's memory: the two menu items, the marker on the entry and its row,
 * the line after each choice, what the choice means while an entry is written, and the failures. Spread into journalEn and
 * journalSv (label-parts.ts).
 */
export const memoryEn = {
  entryKeepOutOfMemory: "Keep out of memory",
  entryKeepOutMeaning:
    "Sidekick’s memory won’t use the entry. Claude can still read it.",
  entryBringBackIntoMemory: "Bring back into memory",
  entryOutOfMemory: "Kept out of memory",
  entryKeptOutOfMemory:
    "The entry is kept out of memory. What Sidekick already remembered about it is forgotten within a few minutes. Access to the entry doesn’t change.",
  entryBackInMemory: "The entry is part of the memory again.",
  entryMemoryFailed: "Couldn’t change the memory setting of the entry.",
  entryKeepOutRefused:
    "Not saved. The server may be too old to keep the entry out of memory. Your text is still here.",
};
export const memorySv: typeof memoryEn = {
  entryKeepOutOfMemory: "Håll utanför minnet",
  entryKeepOutMeaning:
    "Sidekicks minne använder inte anteckningen. Claude kan fortfarande läsa den.",
  entryBringBackIntoMemory: "Ta med i minnet igen",
  entryOutOfMemory: "Utanför minnet",
  entryKeptOutOfMemory:
    "Anteckningen hålls utanför minnet. Det Sidekick redan mindes om den glöms inom några minuter. Åtkomsten till anteckningen ändras inte.",
  entryBackInMemory: "Anteckningen är med i minnet igen.",
  entryMemoryFailed: "Det gick inte att ändra minnesvalet för anteckningen.",
  entryKeepOutRefused:
    "Inte sparad. Servern kan vara för gammal för att hålla anteckningen utanför minnet. Texten ligger kvar här.",
};

/** The same sentences for a view that has no journal labels of its own (the phone's share sheet and queue notice). */
export function memoryLabelsFor(locale: AppLocale): typeof memoryEn {
  return locale === "en" ? memoryEn : memorySv;
}
