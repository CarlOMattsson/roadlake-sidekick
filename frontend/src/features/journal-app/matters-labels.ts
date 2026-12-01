/**
 * The day view's «Kommunikation» fold: the Communications matters touched on the day, open, later or resolved, and the
 * way into the room. The states use the room's own words (Open, Later, Resolved). Spread into journalEn and journalSv
 * (label-parts.ts).
 */
export const mattersEn = {
  matters: "Communications",
  mattersOngoingCount: (n: number): string => `${n} open`,
  mattersResolvedCount: (n: number): string => `${n} resolved`,
  /** The label over the rows. */
  mattersList: "Matters",
  matterOngoing: "Open",
  matterLater: "Later",
  matterLaterBack: (date: string): string => `Later, back ${date}`,
  matterResolved: "Resolved",
  /** The row's accessible name where it opens the matter in the Communications room. */
  matterOpen: (title: string): string => `Open the matter ${title}`,
};

export const mattersSv: typeof mattersEn = {
  matters: "Kommunikation",
  mattersOngoingCount: (n: number): string => `${n} öppna`,
  mattersResolvedCount: (n: number): string =>
    n === 1 ? "1 löst" : `${n} lösta`,
  mattersList: "Ärenden",
  matterOngoing: "Öppet",
  matterLater: "Senare",
  matterLaterBack: (date: string): string => `Senare, tillbaka ${date}`,
  matterResolved: "Löst",
  matterOpen: (title: string): string => `Öppna ärendet ${title}`,
};
