import type {
  AccessLevel,
  MemoryLevel,
  NextMemory,
  NextSend,
  StorageLevel,
} from "./entry-info-levels";

/**
 * "About this entry" in the entry's ⋯ (entry-info.tsx): the three levels under their names, each a short statement of
 * what is known. Spread into journalEn and journalSv (label-parts.ts). A level is a sentence or two that ends with a
 * full stop; the links are buttons and end without one. Memory words follow the Control room: "processed" for what the
 * memory does with text, "forgets" for what it lets go, never "deletes".
 */
export const entryInfoEn = {
  /** The heading of the information. */
  entryInfo: "About this entry",
  entryInfoStorage: "Storage and sync",
  entryInfoMemory: "Sidekick’s memory",
  entryInfoAccess: "Access",
  entryStorage: {
    server: "Saved on your Sidekick server.",
    serverChangeWaiting:
      "Saved on your Sidekick server. A change is waiting for a network on this phone.",
    phone: "Saved on this phone. Waiting for a network.",
  } satisfies Record<StorageLevel, string>,
  /** The memory level; `loading` reads as the journal's `loading`. */
  entryMemory: {
    afterSync: "Not processed until the entry has reached the server.",
    excluded: "Kept out of memory. This entry isn’t processed.",
    sourceOff: "Not processed. The journal is off as a memory source.",
    paused:
      "Memory is paused. Nothing new is processed until you resume memory.",
    serviceDown:
      "The memory service isn’t answering. Nothing is processed right now.",
    included: "Included. The journal is on as a source.",
    sourceOn: "The journal is on as a source.",
    notExcluded: "This entry isn’t kept out of memory.",
    unknown: "Can’t be shown right now.",
  } satisfies Record<Exclude<MemoryLevel, "loading">, string>,
  entryAccess: {
    phoneOnly: "Only this phone, until the entry has reached your server.",
    connections:
      "Claude and the connections allowed to read the journal. Memory choices don’t change that.",
  } satisfies Record<AccessLevel, string>,
  /**
   * The next step, shown only where one is known: the outbox's send, then what the memory does, then what would lose a
   * send on the way. Joined in that order into one statement.
   */
  entryInfoNext: "Next",
  entryNextSend: {
    entry:
      "Once the phone has a network, the entry is sent to your Sidekick server.",
    change:
      "Once the phone has a network, the change is sent to your Sidekick server.",
  } satisfies Record<NextSend, string>,
  entryNextMemory: {
    processed: "Sidekick’s memory then processes it.",
    waitsForResume:
      "Memory is paused, so it’s processed only once you resume memory.",
    sourceOff:
      "The journal is off as a memory source, so memory won’t process it.",
    onResume:
      "When you resume memory, the entry is processed unless it already has been.",
    onSourceOn:
      "If you turn the journal on as a memory source, the entry is processed.",
    keptOutOnResume: "It stays out of memory when you resume memory, too.",
    keptOutOnSourceOn:
      "It stays out of memory if you turn the journal on as a source, too.",
  } satisfies Record<NextMemory, string>,
  entryNextLoss: {
    entry:
      "If the phone is disconnected or its access is revoked before then, the entry is deleted from the phone without reaching the server.",
    change:
      "If the phone is disconnected or its access is revoked before then, the change is deleted from the phone without reaching the server.",
  } satisfies Record<NextSend, string>,
  /** The ways on to the Control room: its memory view and its Connections. */
  entryMemorySettings: "Memory settings",
  entryConnections: "Connections",
};

export type EntryInfoLabels = typeof entryInfoEn;

export const entryInfoSv: EntryInfoLabels = {
  entryInfo: "Information om anteckningen",
  entryInfoStorage: "Lagring och synk",
  entryInfoMemory: "Sidekicks minne",
  entryInfoAccess: "Åtkomst",
  entryStorage: {
    server: "Sparad på din Sidekick-server.",
    serverChangeWaiting:
      "Sparad på din Sidekick-server. En ändring väntar på nät på den här telefonen.",
    phone: "Sparad på den här telefonen. Väntar på nät.",
  },
  entryMemory: {
    afterSync: "Behandlas inte förrän anteckningen har nått servern.",
    excluded: "Utanför minnet. Anteckningen behandlas inte.",
    sourceOff: "Behandlas inte. Dagboken är avstängd som minneskälla.",
    paused:
      "Minnet är pausat. Inget nytt behandlas förrän du återupptar minnet.",
    serviceDown: "Minnestjänsten svarar inte. Inget behandlas just nu.",
    included: "Tas med. Dagboken är på som källa.",
    sourceOn: "Dagboken är på som källa.",
    notExcluded: "Anteckningen hålls inte utanför minnet.",
    unknown: "Går inte att visa just nu.",
  },
  entryAccess: {
    phoneOnly:
      "Bara den här telefonen, tills anteckningen har nått din server.",
    connections:
      "Claude och anslutningar som får läsa dagboken. Minnesvalen ändrar inte det.",
  },
  entryInfoNext: "Härnäst",
  entryNextSend: {
    entry:
      "När telefonen får nät skickas anteckningen till din Sidekick-server.",
    change: "När telefonen får nät skickas ändringen till din Sidekick-server.",
  },
  entryNextMemory: {
    processed: "Sedan behandlas den av Sidekicks minne.",
    waitsForResume:
      "Minnet är pausat, så den behandlas först när du återupptar minnet.",
    sourceOff:
      "Dagboken är avstängd som minneskälla, så minnet behandlar den inte.",
    onResume:
      "När du återupptar minnet behandlas anteckningen, om den inte redan har behandlats.",
    onSourceOn: "Slår du på dagboken som minneskälla behandlas anteckningen.",
    keptOutOnResume: "Den hålls utanför även när du återupptar minnet.",
    keptOutOnSourceOn:
      "Den hålls utanför även om du slår på dagboken som minneskälla.",
  },
  entryNextLoss: {
    entry:
      "Om telefonen kopplas från eller dess åtkomst återkallas innan dess, raderas anteckningen från telefonen utan att nå servern.",
    change:
      "Om telefonen kopplas från eller dess åtkomst återkallas innan dess, raderas ändringen från telefonen utan att nå servern.",
  },
  entryMemorySettings: "Minnesinställningar",
  entryConnections: "Anslutningar",
};
