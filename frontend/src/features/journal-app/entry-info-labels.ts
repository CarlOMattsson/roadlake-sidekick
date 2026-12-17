import type {
  AccessLevel,
  MemoryLevel,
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
    sourceOff: "Not processed. The journal is off as a source.",
    paused: "Memory is paused. Nothing new is processed until you resume.",
    serviceDown:
      "The memory service isn’t answering. Nothing is processed right now.",
    included: "Included. The journal is on as a source.",
    sourceOn: "The journal is on as a source.",
    notExcluded: "This entry isn’t kept out of memory.",
    unknown: "Can’t be shown right now.",
  } satisfies Record<Exclude<MemoryLevel, "loading">, string>,
  entryAccess: {
    phoneOnly: "Only this phone, until the entry has been sent.",
    connections:
      "Claude and the connections allowed to read the journal. Memory choices don’t change that.",
  } satisfies Record<AccessLevel, string>,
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
    sourceOff: "Behandlas inte. Dagboken är av som källa.",
    paused: "Minnet är pausat. Inget nytt behandlas förrän du återupptar.",
    serviceDown: "Minnestjänsten svarar inte. Inget behandlas just nu.",
    included: "Tas med. Dagboken är på som källa.",
    sourceOn: "Dagboken är på som källa.",
    notExcluded: "Anteckningen hålls inte utanför minnet.",
    unknown: "Går inte att visa just nu.",
  },
  entryAccess: {
    phoneOnly: "Bara den här telefonen, tills anteckningen har skickats.",
    connections:
      "Claude och anslutningar som får läsa dagboken. Minnesvalen ändrar inte det.",
  },
  entryMemorySettings: "Minnesinställningar",
  entryConnections: "Anslutningar",
};
