/** "5 h 40 min", "2 h", "45 min": hours and minutes, the same in both languages. */
export function hoursAndMinutes(hours: number, minutes: number): string {
  return [hours ? `${hours} h` : "", minutes || !hours ? `${minutes} min` : ""]
    .filter(Boolean)
    .join(" ");
}
