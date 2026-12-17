/**
 * Labels for the journal week strip. Kept in this file, not in labels.ts and not in @/i18n, so the
 * MCP App bundle does not pull in the Sidekick app catalogue. The Swedish and English key sets must
 * stay identical; journal-day-strip.test.tsx checks that.
 */
export const dayStripLabelsEn = {
  dateLocale: "en-GB",
  group: "Week",
  previousWeek: "Previous week",
  nextWeek: "Next week",
  /** The narrow head's day arrows and the button that opens the week as a list (day-pick.tsx). */
  previousDay: "Previous day",
  nextDay: "Next day",
  chooseDay: "Choose a day",
  today: "Today",
  todayMarker: "Today",
  selected: "selected",
  /**
   * A day's dot, said in its name: the day has at least one note. Photos and «Gjort» never mark a day (every day has
   * «Gjort»), so the dot always means the same thing.
   */
  withEntries: "has entries",
  /** The same for a day with several notes, said in its name: "3 notes". */
  entryCount: (n: number): string => `${n} notes`,
  calendar: "Calendar",
  previousMonth: "Previous month",
  nextMonth: "Next month",
};

export type DayStripLabels = typeof dayStripLabelsEn;

export const dayStripLabelsSv: DayStripLabels = {
  dateLocale: "sv-SE",
  group: "Veckan",
  previousWeek: "Föregående vecka",
  nextWeek: "Nästa vecka",
  previousDay: "Föregående dag",
  nextDay: "Nästa dag",
  chooseDay: "Välj dag",
  today: "Idag",
  todayMarker: "Idag",
  selected: "vald",
  withEntries: "har anteckningar",
  entryCount: (n: number): string => `${n} anteckningar`,
  calendar: "Kalender",
  previousMonth: "Föregående månad",
  nextMonth: "Nästa månad",
};
