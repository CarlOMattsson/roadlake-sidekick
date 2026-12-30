/**
 * The transport's side of the phone's outbox (companion-transport.ts): keeping a write that got no answer, reading what
 * waits, and answering a read with what waits added to it. The writes are purchases, items added to a shopping list, and
 * record writes (a new or edited Task, Project or journal entry). The stand-ins of the last two are made in
 * companion-queued-adds.ts and companion-queued-records.ts.
 */
import { HostToolError } from "@/features/mcp-apps/bridge";

import { forgetHeadForms } from "@/features/communications-app/head-forms";
import { forgetPhotoUploads } from "@/features/journal-app/photo-transport";
import { offerTextKeepers, type KeptSlot } from "@/features/mcp-apps/kept-text";
import type {
  RefusedPurchase,
  TakeBackResult,
  TextKeeper,
} from "@/features/mcp-apps/room-types";
import { forgetAllWrites } from "@/features/mcp-apps/uncertain-writes";

import { isRecord } from "./companion-plan";
import type { Planned, Queueable } from "./companion-plan";
import { queuedAddResult, withQueuedAdds } from "./companion-queued-adds";
import {
  isQueuedRecordId,
  KnownRecords,
  queuedJournalEntry,
  queuedJournalSource,
  queuedRecordIds,
  queuedTask,
  standInFor,
  withQueuedEntries,
} from "./companion-queued-records";
import type {
  QueuedShoppingAdd,
  SidekickNativePlugin,
} from "./sidekick-native";

/** The plugin as the transport uses it: `request`, and the outbox and its event where the plugin has them. */
export type NativeForTransport = Pick<SidekickNativePlugin, "request"> &
  Partial<
    Pick<
      SidekickNativePlugin,
      | "uploadJournalPhoto"
      | "queuePurchase"
      | "takeBackPurchase"
      | "removeQueuedWrite"
      | "queueShoppingAdd"
      | "queueRecordWrite"
      | "queuedWrites"
      | "readText"
      | "keepText"
      | "confirmDecision"
      | "addListener"
    >
  >;

/** The slots the transport hands to the page's own state; the journal's draft is taken by the journal room (`offline`). */
const PAGE_SLOTS = ["uncertain-writes", "plan-reviews", "plan-drafts"] as const;
const KEPT_SLOTS: readonly KeptSlot[] = [...PAGE_SLOTS, "journal-drafts"];

const NOTHING_QUEUED = {
  purchases: [],
  adds: [],
  completions: [],
  records: [],
  failed: [],
} as const;

/**
 * What the outbox kept: a purchase (`purchased` is the state that will be sent), or a write that is answered with a
 * stand-in (`answer`).
 */
export type Kept = { purchased: boolean } | { answer: unknown };

export class TransportOutbox {
  /** The records the answers held, the base of an edit that has to wait for the network. */
  readonly known = new KnownRecords();
  /** The shopping items the answers held, by id: a purchase that has to wait is kept with its item's name and list. */
  private readonly items = new Map<string, { name: string; listId: string }>();
  /** The room's listeners of the outbox, told also when this transport itself put something in it. */
  private readonly listeners = new Set<() => void>();
  private readonly endListeners = new Set<() => void>();

  /** The phone's encrypted places for the page's own text, by slot; none from an older phone build. */
  private readonly keepers = new Map<KeptSlot, TextKeeper>();

  constructor(private readonly native: NativeForTransport) {
    // Writes whose answer never came belong to this pairing: they are forgotten with it.
    this.onPairingEnded(forgetAllWrites);
    this.onPairingEnded(() => this.items.clear());
    this.onPairingEnded(forgetPhotoUploads);
    this.onPairingEnded(forgetHeadForms);
    if (!native.readText || !native.keepText) return;
    for (const slot of KEPT_SLOTS) this.keepers.set(slot, this.keeperOf(slot));
    // What the page keeps for itself on the phone: the open writes and an AI plan's review and changes.
    offerTextKeepers(
      Object.fromEntries(
        PAGE_SLOTS.map((slot) => [slot, this.keepers.get(slot)]),
      ),
    );
  }

  /** The outbox as the phone holds it; nothing when it cannot be read. */
  async writes() {
    if (!this.native.queuedWrites) return NOTHING_QUEUED;
    try {
      // `completions`, `records` and `failed` are absent from an older phone build.
      const { purchases, adds, completions, records, failed } =
        await this.native.queuedWrites();
      return {
        purchases,
        adds,
        completions: completions ?? [],
        records: records ?? [],
        failed: failed ?? [],
      };
    } catch {
      return NOTHING_QUEUED;
    }
  }

  /** Calls `listener` when a run of the outbox has ended or this transport put something in it; returns the unsubscribe. */
  listen(listener: () => void): () => void {
    this.listeners.add(listener);
    const handle = this.native.addListener?.("queueChanged", listener);
    return () => {
      this.listeners.delete(listener);
      void handle?.then((h) => h.remove()).catch(() => undefined);
    };
  }

  /**
   * Calls `listener` when the pairing ends: the owner disconnected the phone here (`pairingEnded`), or the server
   * refused the credential (the phone's `pairingLost`). Returns the unsubscribe.
   */
  onPairingEnded(listener: () => void): () => void {
    this.endListeners.add(listener);
    const handle = this.native.addListener?.("pairingLost", listener);
    return () => {
      this.endListeners.delete(listener);
      void handle?.then((h) => h.remove()).catch(() => undefined);
    };
  }

  /** The owner disconnected the phone: everyone listening through `onPairingEnded` forgets what it held. */
  pairingEnded() {
    for (const listener of [...this.endListeners]) listener();
  }

  /** Tells the listeners that the outbox changed. */
  notify() {
    for (const listener of [...this.listeners]) listener();
  }

  /**
   * Puts the write that got no answer in the outbox with the key it was sent with, bound to the pairing generation the
   * request began under (a late failure after an unpair is refused by the phone). Undefined when it cannot be kept: the
   * caller fails with the connection error. Items added and record writes are answered with stand-ins, and the room's
   * listeners are told before the answer, so it lists them as waiting.
   */
  async keep(
    plan: Planned,
    queue: Queueable,
    generation: number | undefined,
  ): Promise<Kept | undefined> {
    const key = plan.request.idempotencyKey;
    // Without the generation the failed request began under, the phone could not tell a pairing that has since ended.
    if (!key || generation === undefined) return undefined;
    switch (queue.kind) {
      case "purchase":
        return this.keepPurchase(queue, key, generation);
      case "add":
        return this.keepAdd(queue, key, generation);
      case "record":
        return this.keepRecord(queue, key, generation);
    }
  }

  /**
   * Takes back a purchase that waits in the outbox, and the room's listeners are told when the outbox changed. `removed`
   * when it had not been tried (nothing was sent); `undo_queued` when it is being sent or has been tried, so the opposite
   * purchase waits behind it; `none` when none waits, or the phone cannot do it.
   */
  async takeBackPurchase(itemId: string): Promise<TakeBackResult> {
    if (!this.native.takeBackPurchase) return "none";
    try {
      const { takenBack, undoQueued } = await this.native.takeBackPurchase({
        itemId,
      });
      if (!takenBack && !undoQueued) return "none";
      this.notify();
      return takenBack ? "removed" : "undo_queued";
    } catch {
      return "none";
    }
  }

  /** The purchases that will not be sent unless the owner says so, oldest first. */
  async refusedPurchases(): Promise<RefusedPurchase[]> {
    const { failed } = await this.writes();
    return failed.flatMap(({ kind, key, itemId, purchased, reason }) =>
      kind === "purchase" && itemId !== undefined && purchased !== undefined
        ? [{ key, itemId, purchased, reason }]
        : [],
    );
  }

  /** Removes refused purchases the owner has settled. One the phone could not remove stays, and is told of again. */
  async forgetRefused(keys: readonly string[]): Promise<void> {
    for (const key of keys)
      await this.native.removeQueuedWrite?.({ key }).catch(() => undefined);
    this.notify();
  }

  private async keepPurchase(
    queue: Extract<Queueable, { kind: "purchase" }>,
    key: string,
    generation: number,
  ): Promise<Kept | undefined> {
    if (!this.native.queuePurchase) return undefined;
    try {
      const kept = await this.native.queuePurchase({
        itemId: queue.itemId,
        version: queue.version,
        purchased: queue.purchased,
        generation,
        idempotencyKey: key,
        ...this.items.get(queue.itemId),
      });
      return kept.queued
        ? { purchased: kept.purchased ?? queue.purchased }
        : undefined;
    } catch {
      return undefined;
    }
  }

  private async keepAdd(
    queue: Extract<Queueable, { kind: "add" }>,
    key: string,
    generation: number,
  ): Promise<Kept | undefined> {
    if (!this.native.queueShoppingAdd) return undefined;
    try {
      const kept = await this.native.queueShoppingAdd({
        generation,
        listId: queue.listId,
        idempotencyKey: key,
        body: queue.body,
      });
      if (!kept.queued) return undefined;
    } catch {
      return undefined;
    }
    const add: QueuedShoppingAdd = {
      listId: queue.listId,
      key,
      queuedAt: Date.now(),
      items: queue.body.items,
      mergeDuplicates: queue.body.merge_duplicates === true,
    };
    // Before the answer: the room reads the list next, and must already know which of its rows are waiting.
    this.notify();
    return { answer: queuedAddResult(add) };
  }

  /** An edit with nothing to lay its change over (the record was never read here) is not kept: nothing the room could not show is queued. */
  private async keepRecord(
    queue: Extract<Queueable, { kind: "record" }>,
    key: string,
    generation: number,
  ): Promise<Kept | undefined> {
    if (!this.native.queueRecordWrite) return undefined;
    const standIn = standInFor(
      { kind: queue.write, subjectId: queue.subjectId, body: queue.body },
      key,
      this.known,
      Date.now(),
    );
    if (!standIn) return undefined;
    try {
      const kept = await this.native.queueRecordWrite({
        generation,
        kind: queue.write,
        ...(queue.subjectId ? { subjectId: queue.subjectId } : {}),
        ...(queue.version ? { version: queue.version } : {}),
        idempotencyKey: key,
        body: queue.body,
      });
      if (!kept.queued) return undefined;
    } catch {
      return undefined;
    }
    // The edit stands in for the record from now on, so a second edit lays its change over this one.
    this.known.remember(standIn);
    this.notify();
    return { answer: standIn };
  }

  /** A shopping list page with the items still waiting appended; the page as it is when nothing waits or it is not this list's. */
  async withAdds(
    args: Record<string, unknown>,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const { list_id: listId, store } = args;
    if (typeof listId !== "string") return body;
    this.rememberItems(listId.toLowerCase(), body.items);
    const { adds } = await this.writes();
    return withQueuedAdds(
      body,
      listId.toLowerCase(),
      typeof store === "string" ? store : undefined,
      adds,
    );
  }

  private rememberItems(listId: string, rows: unknown) {
    if (!Array.isArray(rows)) return;
    for (const row of rows as unknown[])
      if (
        isRecord(row) &&
        typeof row.id === "string" &&
        typeof row.name === "string"
      )
        this.items.set(row.id.toLowerCase(), { name: row.name, listId });
  }

  /** A journal day page with the entries still waiting for that day appended. */
  async withEntries(
    args: Record<string, unknown>,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const { journal_date: day } = args;
    if (typeof day !== "string") return body;
    const { records } = await this.writes();
    return withQueuedEntries(body, day, records, this.known);
  }

  /**
   * The read of a record made without a network, answered from the outbox: a stand-in Task, a stand-in journal entry
   * and its words. Undefined for every other read, which goes to the server.
   */
  readOf(name: string, args: object): Promise<unknown> | undefined {
    if (!isRecord(args)) return undefined;
    if (name === "get_task" && isQueuedRecordId(args.task_id))
      return this.task(args.task_id);
    if (name === "get_journal_entry" && isQueuedRecordId(args.entry_id))
      return this.journalEntry(args.entry_id);
    if (name === "get_journal_source" && isQueuedRecordId(args.source_id))
      return this.journalSource(args.source_id);
    return undefined;
  }

  /** The ids (lower case) of the Tasks whose completion waits in the outbox. */
  async completedTaskIds(): Promise<ReadonlySet<string>> {
    const { completions } = await this.writes();
    return new Set(completions.map((entry) => entry.taskId.toLowerCase()));
  }

  /** The ids of the records with a write still waiting, and of the stand-ins of new ones (`queuedRecordIds`). */
  async recordIds(): Promise<ReadonlySet<string>> {
    return queuedRecordIds((await this.writes()).records);
  }

  /**
   * The phone's encrypted place for the page's own text in `slot` (room-types.ts `TextKeeper`): the journal's unsaved draft,
   * the writes whose answer never came, an AI plan's review and changes. Undefined from an older phone build, which has no
   * such store: the state then lives in the page only.
   */
  keeper(slot: KeptSlot): TextKeeper | undefined {
    return this.keepers.get(slot);
  }

  private keeperOf(slot: KeptSlot): TextKeeper {
    return {
      read: async () => (await this.native.readText?.({ slot }))?.text,
      keep: async (text) =>
        (await this.native.keepText?.({ slot, text }))?.kept === true,
      onEnded: (listener) => this.onPairingEnded(listener),
    };
  }

  /** The stand-in of a journal entry written without a network, for the room that opens it; not found once it is sent. */
  async journalEntry(id: string) {
    const { records } = await this.writes();
    const entry = queuedJournalEntry(records, id, this.known);
    if (!entry) throw new HostToolError("not_found");
    return { entry };
  }

  /** The words of a journal entry written without a network, as they wait in the outbox; not found once it is sent. */
  async journalSource(id: string) {
    const { records } = await this.writes();
    const source = queuedJournalSource(records, id);
    if (!source) throw new HostToolError("not_found");
    return { source };
  }

  /** The stand-in Task of one made without a network, for the room that opens it; not found once it has been sent. */
  async task(id: string) {
    const { records } = await this.writes();
    const task = queuedTask(records, id, this.known);
    if (!task) throw new HostToolError("not_found");
    return { task };
  }
}
