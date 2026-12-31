/**
 * What this page wrote itself, so that the poll can tell the owner's own changes from Claude's: the ids named in a
 * write's arguments and answer, until a poll has told of them once or they are too old. A second change of the same
 * record is then news, whoever made it, also when the first was told of before the write's own answer came.
 */
const KEPT_MS = 15_000;
const ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

/** One write under way: `done` with its answer, or `refused` when the server changed nothing. */
export type OwnWrite = { done: (answer: unknown) => void; refused: () => void };

const idsIn = (value: unknown): string[] =>
  [...(JSON.stringify(value) ?? "").matchAll(ID)].map(([id]) => id);

export class OwnWrites {
  private readonly until = new Map<string, number>();
  /** The ids that polls have told of while each write was under way. */
  private readonly told = new Set<Set<string>>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** A write goes out: every record it names is the page's own doing, before its answer too, as a poll may come first. */
  begin(sent: unknown): OwnWrite {
    const told = new Set<string>();
    this.told.add(told);
    const named = idsIn(sent);
    this.note(named);
    return {
      done: (answer) => {
        this.told.delete(told);
        this.note([...named, ...idsIn(answer)].filter((id) => !told.has(id)));
      },
      refused: () => {
        this.told.delete(told);
        for (const id of named) this.until.delete(id);
      },
    };
  }

  private note(ids: readonly string[]): void {
    const until = this.now() + KEPT_MS;
    for (const id of ids) this.until.set(id, until);
  }

  /** The ids of a poll that something else changed; the page's own are told of here and then forgotten. */
  others(ids: readonly string[]): string[] {
    const now = this.now();
    for (const told of this.told) for (const id of ids) told.add(id);
    for (const [id, until] of this.until)
      if (until < now) this.until.delete(id);
    return ids.filter((id) => !this.until.delete(id));
  }
}
