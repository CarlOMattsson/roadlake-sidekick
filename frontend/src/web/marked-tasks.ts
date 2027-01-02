/**
 * The Tasks the owner has marked in a list of the page, for Claude to be told of (ADR-019). Ids only, at most as many as
 * the server takes. A mark stays while a list that is shown holds its Task, and a list that is read again may have moved
 * it; it goes with the Task, with the list, and when another view is chosen.
 */

/** As the server's MAX_MARKED_TASKS (backend/src/sidekick/open_view/domain.py). */
export const MAX_MARKED = 25;

export type Marked = {
  /** Whether the page lets Tasks be marked: a wide page with a mouse or a keyboard. */
  on: boolean;
  /** In the order they were marked. */
  ids: readonly string[];
  /** How many of them have no row now: in a closed group, or taken out by a search. */
  unseen: number;
  /** How many more the last press asked for than there was room for. */
  refused: number;
};

/** Work's own views; any other name is the id of a Project or a Process whose page is open. */
const VIEWS = new Set(["agenda", "board", "hierarchy", "unsorted"]);

export class MarkedTasks {
  private now: Marked = { on: false, ids: [], unseen: 0, refused: 0 };
  private view?: string;
  /** The layers of Work on the page that are shown. */
  private layers = 0;
  /** What each list holds. */
  private readonly lists = new Map<string, ReadonlySet<string>>();
  /** The lists that hold a marked Task, by its id. */
  private readonly homes = new Map<string, Set<string>>();
  /** How many rows each Task has on the page now. */
  private readonly rows = new Map<string, number>();
  /** A run of rows: where it began, where it has come to, and what was marked before it. */
  private run?: { from: string; to: string; before: readonly string[] };
  private readonly heard = new Set<() => void>();
  private readonly followers = new Set<(id: string) => void>();

  readonly subscribe = (hear: () => void): (() => void) => {
    this.heard.add(hear);
    return () => this.heard.delete(hear);
  };

  readonly marked = (): Marked => this.now;

  /** The row the last press was on. */
  get last(): string | undefined {
    return this.run?.to;
  }

  allow(on: boolean): void {
    if (on === this.now.on) return;
    this.now = { ...this.now, on };
    this.clear();
  }

  /** Work is shown, until the returned function is called; where it gives way to another room the marks go. */
  shown(): () => void {
    this.layers += 1;
    return () => {
      this.layers -= 1;
      // One layer of Work may take the other's place in the same moment.
      queueMicrotask(() => {
        if (this.layers === 0) this.clear();
      });
    };
  }

  /** Work's view that is pressed: another one starts without marks. */
  show(view: string | undefined): void {
    if (view === undefined || view === this.view) return;
    this.view = view;
    this.clear();
  }

  readonly clear = (): void => {
    this.run = undefined;
    this.set([]);
  };

  toggle(id: string): void {
    const { ids } = this.now;
    const next = ids.includes(id)
      ? ids.filter((one) => one !== id)
      : [...ids, id];
    this.set(next);
    this.run = { from: id, to: id, before: this.now.ids };
  }

  /** Marks the rows from where the run began to `to`; rows the run has gone back over are as they were before it. */
  extend(order: readonly string[], to: string): void {
    const run =
      this.run && order.includes(this.run.from)
        ? this.run
        : { from: to, before: this.now.ids };
    const [start, end] = [order.indexOf(run.from), order.indexOf(to)];
    const rows =
      start <= end
        ? order.slice(start, end + 1)
        : order.slice(end, start + 1).reverse();
    this.set([...new Set([...run.before, ...rows])]);
    this.run = { ...run, to };
  }

  /** Takes the next row, or the one before, into a run that begins on `at`. Returns the row it came to. */
  step(order: readonly string[], at: string, by: 1 | -1): string {
    if (this.run?.to !== at)
      this.run = { from: at, to: at, before: this.now.ids };
    const to = order[order.indexOf(at) + by] ?? at;
    this.extend(order, to);
    return to;
  }

  readonly list = (
    name: string,
    ids: readonly string[],
    whole: boolean,
  ): void => {
    const held = new Set(ids);
    this.lists.set(name, held);
    if (!this.counts(name)) return;
    for (const [id, homes] of this.homes)
      if (held.has(id)) homes.add(name);
      else if (whole) homes.delete(name);
    this.sweep();
  };

  readonly drop = (name: string): void => {
    this.lists.delete(name);
    for (const homes of this.homes.values()) homes.delete(name);
    this.sweep();
  };

  readonly follow = (stand: (id: string) => void): (() => void) => {
    this.followers.add(stand);
    return () => this.followers.delete(stand);
  };

  /** The lists with a selection of their own put it on this row. */
  stand(id: string): void {
    for (const follower of this.followers) follower(id);
  }

  /** The Task has a row, until the returned function is called. */
  drawn(id: string): () => void {
    const count = (by: number) => {
      const rows = (this.rows.get(id) ?? 0) + by;
      if (rows > 0) this.rows.set(id, rows);
      else this.rows.delete(id);
      if (this.now.ids.includes(id)) this.tell({});
    };
    count(1);
    return () => count(-1);
  }

  /** A view that is not pressed stays on the page, hidden: its list keeps no mark. */
  private counts(name: string): boolean {
    return !VIEWS.has(name) || name === this.view;
  }

  /** Takes away the marks whose Task no list holds any more. */
  private sweep(): void {
    const left = (id: string) => this.homes.get(id)?.size !== 0;
    if (this.now.ids.every(left)) return;
    if (this.run)
      this.run = { ...this.run, before: this.run.before.filter(left) };
    this.set(this.now.ids.filter(left));
  }

  private set(wanted: readonly string[]): void {
    const ids = wanted.slice(0, MAX_MARKED);
    for (const id of this.homes.keys())
      if (!ids.includes(id)) this.homes.delete(id);
    for (const id of ids)
      if (!this.homes.has(id))
        this.homes.set(
          id,
          new Set(
            [...this.lists]
              .filter(([name, held]) => this.counts(name) && held.has(id))
              .map(([name]) => name),
          ),
        );
    this.tell({ ids, refused: wanted.length - ids.length });
  }

  private tell(change: Partial<Marked>): void {
    const next = { ...this.now, ...change };
    next.unseen = next.ids.filter((id) => !this.rows.has(id)).length;
    this.now = next;
    for (const hear of this.heard) hear();
  }
}
