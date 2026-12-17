/**
 * Texts of the Library room and its inline cards (sv and en with equal keys). What a source says (its title, summary
 * and text) is data and never stands here. A phrase sent to Claude names a source by its id alone: a title is a
 * stranger's text, and the owner's message must hold only the owner's words.
 */
const libraryEn = {
  dateLocale: "en-GB",
  title: "Library",
  moreActions: "More actions for Library",
  refresh: "Refresh",
  tabsLabel: "Views in Library",
  tabs: { reading: "To read", topics: "Topics", all: "All" },
  /** The + and the field it opens. */
  add: "Save a link or text",
  addPlaceholder: "Paste a link or a text",
  addHint: "The original is saved. Ask Claude to tidy it when you like.",
  save: "Save",
  saving: "Saving…",
  close: "Close",
  saved: "Saved to the library",
  savedBefore: "Already in the library",
  saveFailed: "Could not save it. Try again.",
  show: "Show",
  search: "Search the library",
  searchPlaceholder: "Title, topic or word",
  searchHint: "Type at least two letters.",
  searching: "Searching…",
  noHits: (query: string) => `Nothing matches “${query}”.`,
  hitsFor: (count: number, query: string) =>
    count === 1 ? `1 match for “${query}”` : `${count} matches for “${query}”`,
  /** The filter over the lists: the topics as chips. */
  topicFilter: "Filter by topic",
  /** The word before the topic chips: they narrow the list, unlike the tab Topics, which lists them. */
  topicFilterWord: "Filter",
  clear: "Clear",
  clearTopic: "Clear the topic filter",
  nothingInTopic: "Nothing left to read in this topic.",
  nothingInTopicAll: "Nothing saved in this topic.",
  showAllTopics: "Show all topics",
  /**
   * The reading tab keeps three things apart: what the owner marked to read next (a priority), what else is not read
   * yet (unread or skimmed, the reading status), and what waits for Claude (the processing). Each count says only its
   * own group's rows.
   */
  readNext: "Read next",
  readNextHeading: (count: number) => `Read next (${count})`,
  unread: "More to read",
  unreadHeading: (count: number) => `More to read (${count})`,
  /** The same group when nothing is marked to read next: then it is all that is left. */
  leftToRead: "Left to read",
  leftToReadHeading: (count: number) => `Left to read (${count})`,
  allRead: "You have read everything you saved.",
  allReadHint: "What you have read is still under All.",
  toProcessHeading: (count: number) => `Waiting to be tidied (${count})`,
  toProcessHint:
    "The original is saved. Claude tidies the text and adds topics when you ask.",
  askProcess: "Ask Claude to tidy",
  askProcessPhrase: "Tidy up what is waiting in my library.",
  sent: "Sent to Claude",
  showMore: "Show more",
  moreFailed: "Could not load more. Try again.",
  sourcesCount: (count: number) =>
    count === 1 ? "1 source" : `${count} sources`,
  noTopics: "No topics yet.",
  noTopicsHint:
    "Claude gathers what your sources say about a topic on a page of its own.",
  noTopicsAsk: "Write a page about the topic I have read most about",
  /** A row's and a source's own line. */
  minutes: (count: number) => `${count} min`,
  minutesLong: (count: number) => `${count} min read`,
  savedOn: (date: string) => `saved ${date}`,
  /** A text without an address, by the way it came in. */
  ownText: {
    app: "Pasted text",
    companion: "Shared text",
    vault: "From Obsidian",
  },
  /** The reading status; `added` is a source not opened to read yet. */
  state: { added: "Unread", skimmed: "Skimmed", read: "Read" },
  stateLabel: "Reading status",
  markRead: "Mark as read",
  /** Read ends the priority (the server takes a read source off Read next); Undo gives both back. */
  readUnmarked: "Read, and taken off Read next",
  /** Where the Read next switch stood, once the source is read: why it is gone. */
  readNextEnded: "Read, so not in Read next",
  memorised: "Memorised",
  memorisedBy: (cards: number) =>
    cards === 1
      ? "The card from this source sticks."
      : `All ${cards} cards from this source stick.`,
  notMemorised: (cards: number) =>
    cards === 1
      ? "Shown as memorised once its card sticks."
      : `Shown as memorised once its ${cards} cards stick.`,
  updateFailed: "Could not save the change. Try again.",
  changedElsewhere: "It was changed elsewhere. Here is the latest.",
  openSource: "Open the source",
  topics: "Topics",
  /** What a search hit is, where the two kinds stand together. */
  topic: "Topic",
  sources: "Sources",
  text: "Text",
  readOn: "Read on",
  truncated: "Only the main part of the source was saved.",
  noText: "The text is not saved, only the link and the summary.",
  unprocessedTitle: "Not tidied yet",
  unprocessedText:
    "There is no text to read here yet. Ask Claude to tidy the original when you like.",
  rawText: "Not tidied: the text exactly as it was saved.",
  facts: "Fact cards",
  factsHeading: (count: number) => `Fact cards (${count})`,
  factsFailed: "Could not load the cards. Try again.",
  noFacts: "No fact cards from this source yet.",
  askFacts: "Ask Claude to suggest cards",
  askFactsPhrase: (id: string) =>
    `Suggest fact cards from the source in my library (id ${id}).`,
  removeFact: "Remove",
  removeFactLabel: (prompt: string) => `Remove the card: ${prompt}`,
  removeFactAsk: "Remove this card and its schedule?",
  cancel: "Cancel",
  factRemoved: "Card removed",
  removeFailed: "Could not remove it. Try again.",
  itemActions: "More actions for the source",
  remove: "Remove from the library",
  removed: "Moved to the trash",
  undo: "Undo",
  /** A wiki page. */
  pageBy: {
    claude: "Written by Claude from your sources",
    you: "Written by you",
  },
  revision: (revision: number) => `version ${revision}`,
  sourcesHeading: (count: number) => `Sources (${count})`,
  noSources: "No sources are linked to the page.",
  /** A topic that sources belong to and nobody has written about yet. */
  unwritten: "Nothing is written about the topic yet",
  unwrittenText: "Claude writes the page from its sources when you ask.",
  askWrite: "Ask Claude to write it",
  askWritePhrase: (title: string) =>
    `Write the library page about “${title}” from its sources`,
  /** The empty room. */
  empty: "Your library is empty.",
  emptyHint: "Three ways to save something to read:",
  emptyPhone: "From your phone",
  emptyPhoneText: "Share a page or a text and choose Sidekick.",
  emptyClaude: "With Claude",
  emptyClaudeText:
    "Paste a link in the chat and say “Save this to my library”.",
  emptyObsidian: "From Obsidian",
  emptyObsidianText:
    "Let Web Clipper save to the folder Sidekick/Inbox in your vault.",
  /** The library is switched off for the owner. */
  off: "The library is off.",
  offHint: "What you have saved is kept.",
  turnOn: "Turn on the library",
  turnOnFailed: "Could not turn it on. Try again.",
  turnedOn: "The library is on",
  turnedOnHint: "You find it under More.",
  turnedOff: "The library is off",
  /** The inline cards. */
  cardSaved: "Library · saved",
  cardSavedBefore: "Library · already there",
  cardTopic: "Library · topic",
  cardToRead: (count: number) =>
    count === 1 ? "1 to read" : `${count} to read`,
  cardReadNext: (count: number) =>
    count === 1 ? "1 to read next" : `${count} to read next`,
  cardToProcess: (count: number) => `${count} waiting to be tidied`,
  cardSources: (count: number) =>
    count === 1 ? "1 source saved" : `${count} sources saved`,
  cardTopics: (count: number) => (count === 1 ? "1 topic" : `${count} topics`),
  cardNone: "Nothing to read right now",
  openLibrary: "Open Library",
  openItem: "Open in Library",
  openPage: "Open the page",
  more: (count: number) => `${count} more`,
};

export type LibraryLabels = typeof libraryEn;

const librarySv: LibraryLabels = {
  dateLocale: "sv-SE",
  title: "Bibliotek",
  moreActions: "Fler val för Bibliotek",
  refresh: "Uppdatera",
  tabsLabel: "Vyer i Bibliotek",
  tabs: { reading: "Att läsa", topics: "Ämnen", all: "Alla" },
  add: "Spara en länk eller text",
  addPlaceholder: "Klistra in en länk eller en text",
  addHint: "Originalet sparas. Be Claude bearbeta originalet när du vill.",
  save: "Spara",
  saving: "Sparar…",
  close: "Stäng",
  saved: "Sparad i biblioteket",
  savedBefore: "Fanns redan i biblioteket",
  saveFailed: "Det gick inte att spara. Försök igen.",
  show: "Visa",
  search: "Sök i biblioteket",
  searchPlaceholder: "Titel, ämne eller ord",
  searchHint: "Skriv minst två bokstäver.",
  searching: "Söker…",
  noHits: (query) => `Inget matchar ”${query}”.`,
  hitsFor: (count, query) =>
    count === 1 ? `1 träff för ”${query}”` : `${count} träffar för ”${query}”`,
  topicFilter: "Filtrera på ämne",
  topicFilterWord: "Filtrera",
  clear: "Rensa",
  clearTopic: "Rensa ämnesfiltret",
  nothingInTopic: "Inget kvar att läsa i det här ämnet.",
  nothingInTopicAll: "Inget sparat i det här ämnet.",
  showAllTopics: "Visa alla ämnen",
  readNext: "Läs härnäst",
  readNextHeading: (count) => `Läs härnäst (${count})`,
  unread: "Övrigt att läsa",
  unreadHeading: (count) => `Övrigt att läsa (${count})`,
  leftToRead: "Kvar att läsa",
  leftToReadHeading: (count) => `Kvar att läsa (${count})`,
  allRead: "Du har läst allt du sparat.",
  allReadHint: "Det du har läst finns kvar under Alla.",
  toProcessHeading: (count) => `Väntar på bearbetning (${count})`,
  toProcessHint:
    "Originalet är sparat. Claude ordnar texten och lägger till ämnen när du ber om det.",
  askProcess: "Be Claude bearbeta",
  askProcessPhrase: "Bearbeta det som väntar i mitt bibliotek.",
  sent: "Skickat till Claude",
  showMore: "Visa fler",
  moreFailed: "Det gick inte att hämta fler. Försök igen.",
  sourcesCount: (count) => (count === 1 ? "1 källa" : `${count} källor`),
  noTopics: "Inga ämnen än.",
  noTopicsHint:
    "Claude samlar det dina källor säger om ett ämne på en egen sida.",
  noTopicsAsk: "Skriv en sida om ämnet jag läst mest om",
  minutes: (count) => `${count} min`,
  minutesLong: (count) => `${count} min läsning`,
  savedOn: (date) => `sparad ${date}`,
  ownText: {
    app: "Inklistrad text",
    companion: "Delad text",
    vault: "Från Obsidian",
  },
  state: { added: "Oläst", skimmed: "Skummad", read: "Läst" },
  stateLabel: "Lässtatus",
  markRead: "Markera som läst",
  readUnmarked: "Läst och borttagen från Läs härnäst",
  readNextEnded: "Läst, så inte i Läs härnäst",
  memorised: "Memorerad",
  memorisedBy: (cards) =>
    cards === 1
      ? "Kortet från källan sitter."
      : `Alla ${cards} kort från källan sitter.`,
  notMemorised: (cards) =>
    cards === 1
      ? "Visas som memorerad när kortet sitter."
      : `Visas som memorerad när alla ${cards} kort sitter.`,
  updateFailed: "Det gick inte att spara ändringen. Försök igen.",
  changedElsewhere: "Den ändrades någon annanstans. Här är det senaste.",
  openSource: "Öppna källan",
  topics: "Ämnen",
  topic: "Ämne",
  sources: "Källor",
  text: "Text",
  readOn: "Läs vidare",
  truncated: "Bara källans huvuddel sparades.",
  noText: "Texten är inte sparad, bara länken och sammanfattningen.",
  unprocessedTitle: "Inte bearbetad än",
  unprocessedText:
    "Det finns ingen text att läsa här än. Be Claude bearbeta originalet när du vill.",
  rawText: "Obearbetad text, precis som den sparades.",
  facts: "Faktakort",
  factsHeading: (count) => `Faktakort (${count})`,
  factsFailed: "Det gick inte att hämta korten. Försök igen.",
  noFacts: "Inga faktakort från källan än.",
  askFacts: "Be Claude föreslå kort",
  askFactsPhrase: (id) =>
    `Föreslå faktakort från källan i mitt bibliotek (id ${id}).`,
  removeFact: "Ta bort",
  removeFactLabel: (prompt) => `Ta bort kortet: ${prompt}`,
  removeFactAsk: "Ta bort kortet och dess schema?",
  cancel: "Avbryt",
  factRemoved: "Kortet är borttaget",
  removeFailed: "Det gick inte att ta bort. Försök igen.",
  itemActions: "Fler val för källan",
  remove: "Ta bort ur biblioteket",
  removed: "Flyttad till papperskorgen",
  undo: "Ångra",
  pageBy: {
    claude: "Skriven av Claude från dina källor",
    you: "Skriven av dig",
  },
  revision: (revision) => `version ${revision}`,
  sourcesHeading: (count) => `Källor (${count})`,
  noSources: "Inga källor är kopplade till sidan.",
  unwritten: "Inget är skrivet om ämnet än",
  unwrittenText: "Claude skriver sidan från källorna när du ber om det.",
  askWrite: "Be Claude skriva den",
  askWritePhrase: (title) =>
    `Skriv bibliotekssidan om ”${title}” från dess källor`,
  empty: "Biblioteket är tomt.",
  emptyHint: "Tre sätt att spara något att läsa:",
  emptyPhone: "Från telefonen",
  emptyPhoneText: "Dela en sida eller en text och välj Sidekick.",
  emptyClaude: "Med Claude",
  emptyClaudeText:
    "Klistra in en länk i chatten och säg ”Spara den här i mitt bibliotek”.",
  emptyObsidian: "Från Obsidian",
  emptyObsidianText:
    "Låt Web Clipper spara i mappen Sidekick/Inbox i ditt valv.",
  off: "Biblioteket är av.",
  offHint: "Det du har sparat finns kvar.",
  turnOn: "Slå på biblioteket",
  turnOnFailed: "Det gick inte att slå på. Försök igen.",
  turnedOn: "Biblioteket är på",
  turnedOnHint: "Du hittar det under Mer.",
  turnedOff: "Biblioteket är av",
  cardSaved: "Bibliotek · sparad",
  cardSavedBefore: "Bibliotek · fanns redan",
  cardTopic: "Bibliotek · ämne",
  cardToRead: (count) => `${count} att läsa`,
  cardReadNext: (count) => `${count} att läsa härnäst`,
  cardToProcess: (count) => `${count} väntar på bearbetning`,
  cardSources: (count) =>
    count === 1 ? "1 källa sparad" : `${count} källor sparade`,
  cardTopics: (count) => (count === 1 ? "1 ämne" : `${count} ämnen`),
  cardNone: "Inget att läsa just nu",
  openLibrary: "Öppna Bibliotek",
  openItem: "Öppna i Bibliotek",
  openPage: "Öppna sidan",
  more: (count) => `${count} till`,
};

export function libraryLabelsFor(locale: string): LibraryLabels {
  return locale.startsWith("en") ? libraryEn : librarySv;
}

/** Both languages, for the locale parity test. */
export const LIBRARY_LABELS = { sv: librarySv, en: libraryEn } as const;
