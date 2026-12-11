import type { SourceKind } from "./transport";

/**
 * The words of a matter's source, its temporary source text and the room's coverage line (plan-kommunikation-komplett
 * §2.4, §2.5). English is the type, Swedish the default; labels.ts hands them on as `source`. Nothing here says that
 * all is checked: a source without a review is "not checked".
 */
export const sourceEn = {
  section: "Source",
  names: {
    manual: "",
    slack: "Slack",
    gmail: "Gmail",
    outlook: "Outlook",
    teams: "Teams",
    other: "Another source",
  } satisfies Record<SourceKind, string>,
  /** The source's name inside a sentence when it has none of its own. */
  unnamed: "the source",
  checked: (when: string) => `checked ${when}`,
  notChecked: "not checked",
  /** The meta line of a source that keeps no text. */
  linkOnly: "Only the link is kept",
  noLink: "No link saved",
  openIn: (name: string) => `Open in ${name}`,
  openFailed: (name: string) =>
    `The link couldn’t be opened from here. Find the thread in ${name}.`,
  /** The temporary source text. */
  temporary: (n: number) =>
    n === 1 ? "Temporary source text" : `Temporary source text (${n})`,
  erased: (when: string) => `Will be erased ${when}`,
  erasedLatest: (when: string) => `All erased by ${when}`,
  excerpt: (name: string) => `Excerpt from ${name}, not written by Sidekick`,
  summary: (name: string) => `Claude’s summary of ${name}`,
  read: (when: string) => `Read ${when}`,
  ended: "The source text is erased.",
  none: "No source text here now. It is always erased within a day.",
  resolved: "A resolved matter keeps no source text.",
  ask: "Ask Claude to get the source text",
  askText: "Get the source text for the matter I have open in Communications.",
  asked: "Sent to Claude",
  askFailed: "Couldn’t send it. Ask Claude in the conversation.",
  clear: "Erase the source text now",
  clearFailed: "Couldn’t erase the source text. Try again.",
  /** The coverage line over the queue. */
  coverage: {
    none: "No source checked yet",
    fresh: (name: string, when: string) => `${name} checked ${when}`,
    old: (name: string, when: string) => `${name} last checked ${when}`,
    never: (name: string) => `${name} not checked`,
    all: (n: number) => `${n} sources checked in the last 24 hours`,
    some: (fresh: number, n: number) =>
      `${fresh === 0 ? "None" : fresh} of ${n} sources checked in the last 24 hours`,
    inPart: ", in part",
    sources: "Sources",
    window: (from: string, to: string) =>
      from === to ? `covers ${from}` : `covers ${from} to ${to}`,
    scope: "Looked at:",
    missed: "Couldn’t reach:",
    askReview: "Ask Claude to go through it, and what was read shows here.",
  },
};

export type SourceLabels = typeof sourceEn;

export const sourceSv: SourceLabels = {
  section: "Källa",
  names: {
    manual: "",
    slack: "Slack",
    gmail: "Gmail",
    outlook: "Outlook",
    teams: "Teams",
    other: "Annan källa",
  },
  unnamed: "källan",
  checked: (when) => `kontrollerad ${when}`,
  notChecked: "inte kontrollerad",
  linkOnly: "Sparas bara som länk",
  noLink: "Ingen länk sparad",
  openIn: (name) => `Öppna i ${name}`,
  openFailed: (name) =>
    `Länken gick inte att öppna härifrån. Leta upp tråden i ${name}.`,
  temporary: (n) =>
    n === 1 ? "Tillfällig källtext" : `Tillfällig källtext (${n})`,
  erased: (when) => `Rensas ${when}`,
  erasedLatest: (when) => `Allt rensas senast ${when}`,
  excerpt: (name) => `Utdrag ur ${name}, inte skrivet av Sidekick`,
  summary: (name) => `Claudes sammanfattning av ${name}`,
  read: (when) => `Läst ${when}`,
  ended: "Källtexten är rensad.",
  none: "Ingen källtext här just nu. Den rensas alltid inom ett dygn.",
  resolved: "Ett löst ärende sparar ingen källtext.",
  ask: "Be Claude hämta källtexten",
  askText: "Hämta källtexten till ärendet jag har öppet i Kommunikation.",
  asked: "Skickat till Claude",
  askFailed: "Det gick inte att skicka. Be Claude i samtalet.",
  clear: "Rensa källtexten nu",
  clearFailed: "Källtexten kunde inte rensas. Försök igen.",
  coverage: {
    none: "Ingen källa kontrollerad än",
    fresh: (name, when) => `${name} kontrollerad ${when}`,
    old: (name, when) => `${name} senast kontrollerad ${when}`,
    never: (name) => `${name} inte kontrollerad`,
    all: (n) => `${n} källor kontrollerade det senaste dygnet`,
    some: (fresh, n) =>
      `${fresh === 0 ? "Ingen" : fresh} av ${n} källor kontrollerad${fresh > 1 ? "e" : ""} det senaste dygnet`,
    inPart: ", delvis",
    sources: "Källor",
    window: (from, to) =>
      from === to ? `omfattar ${from}` : `omfattar ${from} till ${to}`,
    scope: "Gick igenom:",
    missed: "Kom inte åt:",
    askReview: "Be Claude gå igenom den, så står det här vad som är läst.",
  },
};

/** The source's name inside a sentence: its own ("Gmail"), or "källan" for another or no source. */
export function sourceName(kind: SourceKind, labels: SourceLabels): string {
  return kind === "other" || kind === "manual"
    ? labels.unnamed
    : labels.names[kind];
}
