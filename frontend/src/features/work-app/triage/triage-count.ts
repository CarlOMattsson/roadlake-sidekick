/** A count with its noun: "1 task", "3 tasks". */
export const some = (n: number, one: string, more: string) =>
  `${n} ${n === 1 ? one : more}`;
