/** The statuses of a record that is finished or put away. */
const CLOSED: ReadonlySet<string> = new Set([
  "completed",
  "archived",
  "done",
  "cancelled",
]);

/** Whether a search hit is still open: a finished or archived record is not offered as something to link to. */
export function isOpenRecord(record: { status: string }): boolean {
  return !CLOSED.has(record.status);
}
