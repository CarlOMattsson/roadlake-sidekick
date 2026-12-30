/**
 * The Communications room's reads and writes (issue #61). Every call goes through the host's tools/call; the room holds
 * no credential and no URL, and sends nothing anywhere: the owner approves here, and Claude sends when asked.
 *
 * The shapes are the generated tool results (contracts/mcp-tools.generated.json). How the poll behaves, which the
 * schemas do not say, is in docs/reference/mcp/communications.md.
 */
import type {
  CountsRecord,
  DraftSummaryRecord,
  ItemRowRecord,
  ToolInputs,
  ToolResults,
} from "@/lib/mcp/tool-results.generated";
import { HostToolError } from "../mcp-apps/bridge";
import {
  createOperationStatusCheck,
  OPERATION_STATUS_TOOL,
  type OperationStatus,
} from "../mcp-apps/operation-status";
import type { RoomTransport } from "../mcp-apps/room-types";

export type ItemRow = ItemRowRecord;
export type DraftSummary = DraftSummaryRecord;
export type Counts = CountsRecord;
export type Attention = ItemRow["attention"];
export type Responsibility = ItemRow["responsibility"];
export type ItemState = ItemRow["state"];
export type DraftState = DraftSummary["state"];
export type QueueRead = ToolResults["get_communications"];
/** `server_now` (UTC) is what the source text's end is counted from; a server from before it does not say. */
export type ItemRead = Omit<
  ToolResults["get_communication_item"],
  "server_now"
> & {
  server_now?: string;
  /**
   * The decisions about the open draft that can be made from here: the ones this read brought a ticket for. Empty in a
   * host that drops the tickets (transport `holdsDecision`), so the room can say so.
   */
  decisions?: readonly Decision[];
};
export type ItemDetail = ItemRead["item"];
export type Draft = ItemRead["drafts"][number];
export type SourceKind = ItemRow["source_kind"];
/** The message or thread a reply answers, and one attempt to send it (what Sidekick was told, never any text). */
export type ReplyTarget = NonNullable<Draft["reply_target"]>;
export type Delivery = Draft["deliveries"][number];
/** What the owner decides about one draft, in the app only (decide_communication_draft). */
export type Decision = ToolInputs["decide_communication_draft"]["decision"];
/** What an approval allows: that Claude sends the reply, or saves it as a draft at the service. */
export type DeliveryMode = DraftSummary["destination"]["delivery_mode"];
/** A file that goes with a reply, as Claude described it. Sidekick has the words and never the file. */
export type Attachment = Draft["attachments"][number];
/**
 * What this room tells the server it shows of a reply (`shows_digest`): every attachment and the delivery mode, before the
 * approve button (draft-review.tsx). The server gives no way to approve a reply that has them to an app that does not say
 * so. It is a promise about the screen, so it is sent only from here: a view that shows less (a card on Start) does not
 * send it and leads to the room. Raise it only together with a screen that shows what the newer digest covers.
 */
export const SHOWS_DIGEST = "v3";
const DECISIONS: readonly Decision[] = ["approve", "revoke", "reopen"];
const DECIDE_TOOL = "decide_communication_draft";
/** A short excerpt or summary of the source: text from another service, kept at most 24 hours (use-source-text.ts). */
export type ContextRow = ItemDetail["context"][number];
/** What Claude looked at in one source, and when. */
export type Review = QueueRead["reviews"][number];
export type PollRead = ToolResults["poll_communications"];
export type SavedItems = ToolResults["save_communication_items"];
export type SavedDraft = ToolResults["save_communication_draft"];
export type SearchRead = ToolResults["search"];
type ReadyList = ToolResults["list_ready_conversations"];

/** Hits a link search asks for: enough to find one record, few enough to stay on a phone screen. */
const LINK_HITS = 6;

/** The hits of one kind in a `search` answer, as the id and the title (a contact's name) to show. */
export function linkHits(kind: LinkKind, read: SearchRead): LinkHit[] {
  return linkPage(kind, read).items;
}

/** One page of a `search` answer for one kind: the hits, with a Task's or Project's status, and the next page. */
export function linkPage(kind: LinkKind, read: SearchRead): LinkPage {
  switch (kind) {
    case "contact":
      return {
        items: (read.contacts?.hits ?? []).map((hit) => ({
          id: hit.id,
          title: hit.display_name,
        })),
        next_cursor: read.contacts?.next_cursor ?? null,
      };
    case "project":
      return {
        items: (read.projects?.hits ?? []).map((hit) => ({
          id: hit.id,
          title: hit.title,
          status: hit.status,
        })),
        next_cursor: read.projects?.next_cursor ?? null,
      };
    case "task":
      return {
        items: (read.tasks?.hits ?? []).map((hit) => ({
          id: hit.id,
          title: hit.title,
          status: hit.status,
        })),
        next_cursor: read.tasks?.next_cursor ?? null,
      };
  }
}

export const ATTENTIONS: readonly Attention[] = [
  "needs_reply",
  "needs_decision",
  "needs_follow_up",
  "fyi",
  "unknown",
];
export const RESPONSIBILITIES: readonly Responsibility[] = [
  "me",
  "other",
  "shared",
  "unknown",
];

/** The queue's filter: one of the server's filters, never a search over text. */
export type QueueFilter = {
  states: readonly ItemState[];
  attention?: Attention;
  responsibility?: Responsibility;
};

export const DEFAULT_FILTER: QueueFilter = { states: ["open"] };

/** What one row of save_communication_items changes. `clear` names the fields to empty. */
export type ItemChanges = {
  title?: string;
  note?: string;
  attention?: Attention;
  responsibility?: Responsibility;
  state?: ItemState;
  deferred_until?: string;
  follow_up_on?: string;
  contact_id?: string;
  project_id?: string;
  task_id?: string;
};
export type ItemChangeRow = {
  item_id?: string;
  expected_version?: number;
  changes: ItemChanges;
  clear?: ("note" | "follow_up_on" | "contact_id" | "project_id" | "task_id")[];
};

/** The text of a draft the owner writes: its body and where it goes ("Anna, e-post"). */
export type DraftText = { body: string; label: string };

/** Where a reply goes, as the owner writes it over the text. */
export type DraftHead = { recipients: string[]; subject?: string };

/** A draft write: the matter's open draft (`itemId`) or a known draft at its version. */
export type DraftWrite =
  | { itemId: string; text: DraftText; state?: DraftState }
  | {
      draftId: string;
      expectedVersion: number;
      text?: DraftText;
      /** Who the reply goes to and, for an e-mail, its subject. */
      head?: DraftHead;
      state?: DraftState;
    };

/** The three kinds of record a matter can be linked to, as the room names them. */
export type LinkKind = "contact" | "project" | "task";
export const LINK_KINDS: readonly LinkKind[] = ["contact", "project", "task"];
/** One record a search found for a link: its id, the title to show and, for a Task or Project, its status. */
export type LinkHit = { id: string; title: string; status?: string };
/** One page of hits; `next_cursor` reads the next. */
export type LinkPage = { items: LinkHit[]; next_cursor: string | null };

/** The Task "Ny uppgift" makes of a matter: its title, and the matter's project and contact when it has them. */
export type NewTask = {
  title: string;
  projectId?: string | null;
  contactId?: string | null;
};

/** A Task just made, at the version it was made with. */
export type MadeTask = { id: string; version: number };

/** What the recurring review is saved as: a ready conversation of Start, written in the owner's words for Claude. */
export type ReviewPlan = { title: string; instruction: string };

/**
 * When the recurring review becomes ready: weekdays from half past eight. It is the owner's to change in Start. The
 * review reads nothing itself (no ingredients): Claude reads through its own connectors when the review starts.
 */
export const REVIEW_CADENCE = {
  frequency: "weekly",
  weekdays: [0, 1, 2, 3, 4],
  local_time: "08:30",
} as const;

export type CommunicationsTransport = {
  list: (filter: QueueFilter, cursor?: string) => Promise<QueueRead>;
  item: (id: string) => Promise<ItemRead>;
  saveItems: (rows: ItemChangeRow[], key: string) => Promise<SavedItems>;
  saveDraft: (write: DraftWrite, key: string) => Promise<SavedDraft>;
  /**
   * The owner's decision about the draft with this digest, the one on screen; the server refuses it when the draft has
   * changed since. Absent where the host cannot call it.
   */
  decide?: (
    draft: { id: string; digest: string },
    decision: Decision,
    key: string,
  ) => Promise<DraftSummary>;
  /**
   * Whether a decision sent with this key was recorded (get_operation_status): `unknown` is safe to send again with the
   * same key. Absent where the host cannot answer; the room then reads the matter again and tells from the draft.
   */
  decisionStatus?: (key: string) => Promise<OperationStatus>;
  /**
   * Searches the owner's records of one kind by words (the `search` tool, two letters or more). Absent where the
   * host cannot call it: the room then keeps the links it shows and offers only Remove.
   */
  search?: (
    kind: LinkKind,
    query: string,
    cursor?: string,
  ) => Promise<LinkPage>;
  /** Makes a Task in Work (create_task) and answers it; absent where the host cannot. */
  createTask?: (task: NewTask, key: string) => Promise<MadeTask>;
  /** A Task just made to the trash, as deleting one in Work does; absent where the host cannot. */
  trashTask?: (task: MadeTask, key: string) => Promise<void>;
  /** Erases the matter's temporary source text now (set_communication_context without a text). */
  eraseSourceText?: (id: string, key: string) => Promise<void>;
  /**
   * The matter to the trash at its version (move_to_trash, kind communication_item), answering the trash record's
   * version, and back out of it (restore_from_trash). Both or neither: a host that offers one gets no delete.
   * `find` answers the trash record's version of a matter another device threw away (list_trash); absent where the
   * host cannot list the trash.
   */
  trash?: {
    move: (id: string, version: number, key: string) => Promise<number>;
    restore: (id: string, trashVersion: number, key: string) => Promise<void>;
    find?: (id: string) => Promise<number | undefined>;
  };
  /**
   * The recurring review, a ready conversation of Start. Absent where the host cannot save one. `titles` names the
   * ready conversations that exist (so the room does not offer a second review); `create` saves the review.
   */
  review?: {
    titles?: () => Promise<string[]>;
    create: (plan: ReviewPlan, key: string) => Promise<void>;
  };
  /** The app-only poll; absent where the host cannot call it, and the room then reads again only on request. */
  poll?: (cursor: string | undefined) => Promise<PollRead>;
};

/** The arguments of get_communications for a filter: only what differs from the server's defaults. */
export function listArgs(filter: QueueFilter, cursor?: string): object {
  return {
    states: [...filter.states],
    ...(filter.attention ? { attention: filter.attention } : {}),
    ...(filter.responsibility ? { responsibility: filter.responsibility } : {}),
    ...(cursor ? { cursor } : {}),
  };
}

export function draftArgs(write: DraftWrite, key: string): object {
  const text =
    "text" in write && write.text
      ? {
          body: write.text.body,
          // An empty label clears the destination on the server.
          destination: { label: write.text.label.trim() },
        }
      : {};
  return {
    ...("itemId" in write
      ? { item_id: write.itemId }
      : { draft_id: write.draftId, expected_version: write.expectedVersion }),
    ...text,
    ...("head" in write && write.head ? { destination: write.head } : {}),
    ...(write.state ? { state: write.state } : {}),
    idempotency_key: key,
  };
}

/** The arguments of create_task for a matter's new Task: the title, and its project and contact when it has them. */
export function newTaskArgs(task: NewTask, key: string): object {
  return {
    title: task.title,
    ...(task.projectId ? { project_id: task.projectId } : {}),
    ...(task.contactId ? { contact_ids: [task.contactId] } : {}),
    idempotency_key: key,
  };
}

/** The arguments that save the review: a custom ready conversation on weekdays, with no ingredients of its own. */
export function reviewArgs(plan: ReviewPlan, key: string): object {
  return {
    changes: {
      title: plan.title,
      kind: "custom",
      instruction: plan.instruction,
      ingredients: [],
      cadence: { ...REVIEW_CADENCE, weekdays: [...REVIEW_CADENCE.weekdays] },
    },
    idempotency_key: key,
  };
}

export function createCommunicationsTransport(
  call: RoomTransport["call"],
  supportsTool?: RoomTransport["supportsTool"],
  holdsDecision?: RoomTransport["holdsDecision"],
): CommunicationsTransport {
  return {
    list: (filter, cursor) =>
      call<QueueRead>("get_communications", listArgs(filter, cursor)),
    item: async (id) => {
      const read = await call<ItemRead>("get_communication_item", {
        item_id: id,
        shows_digest: SHOWS_DIGEST,
      });
      const open = read.drafts.find((draft) => draft.closed_at === null);
      return {
        ...read,
        decisions: open
          ? DECISIONS.filter((decision) =>
              holdsDecision?.(DECIDE_TOOL, { draft_id: open.id, decision }),
            )
          : [],
      };
    },
    saveItems: (rows, key) =>
      call<SavedItems>("save_communication_items", {
        items: rows,
        idempotency_key: key,
      }),
    saveDraft: (write, key) =>
      call<SavedDraft>("save_communication_draft", draftArgs(write, key)),
    ...(supportsTool?.(DECIDE_TOOL) === false
      ? {}
      : {
          decide: (draft, decision, key) =>
            call<ToolResults["decide_communication_draft"]>(DECIDE_TOOL, {
              draft_id: draft.id,
              digest: draft.digest,
              decision,
              shows_digest: SHOWS_DIGEST,
              idempotency_key: key,
            }).then((answer) => answer.draft),
        }),
    ...(supportsTool?.("search") === false
      ? {}
      : {
          search: (kind: LinkKind, query: string, cursor?: string) =>
            call<SearchRead>("search", {
              query,
              kinds: [kind],
              limit: LINK_HITS,
              ...(cursor ? { cursor } : {}),
            }).then((read) => linkPage(kind, read)),
        }),
    ...(supportsTool?.("create_task") === false
      ? {}
      : {
          createTask: (task: NewTask, key: string) =>
            call<ToolResults["create_task"]>(
              "create_task",
              newTaskArgs(task, key),
            ).then(({ task: { id, version } }) => ({ id, version })),
        }),
    ...(supportsTool?.("move_to_trash") === false
      ? {}
      : {
          trashTask: async ({ id, version }: MadeTask, key: string) => {
            await call("move_to_trash", {
              kind: "task",
              record_id: id,
              version,
              idempotency_key: key,
            });
          },
        }),
    ...(supportsTool?.("set_communication_context") === false
      ? {}
      : {
          eraseSourceText: async (id: string, key: string) => {
            await call("set_communication_context", {
              item_id: id,
              idempotency_key: key,
            });
          },
        }),
    ...(supportsTool?.("move_to_trash") === false ||
    supportsTool?.("restore_from_trash") === false
      ? {}
      : {
          trash: {
            move: (id: string, version: number, key: string) =>
              call<ToolResults["move_to_trash"]>("move_to_trash", {
                kind: "communication_item",
                record_id: id,
                version,
                idempotency_key: key,
              }).then((out) => out.version),
            restore: async (id: string, trashVersion: number, key: string) => {
              await call("restore_from_trash", {
                kind: "communication_item",
                record_id: id,
                version: trashVersion,
                idempotency_key: key,
              });
            },
            ...(supportsTool?.("list_trash") === false
              ? {}
              : {
                  // Newest first, so a matter thrown away just now is on the first page.
                  find: (id: string) =>
                    call<ToolResults["list_trash"]>("list_trash", {
                      kind: "communication_item",
                      limit: 100,
                    }).then(
                      (read) =>
                        read.items.find((one) => one.id === id)?.version,
                    ),
                }),
          },
        }),
    ...(supportsTool?.("save_ready_conversation") === false
      ? {}
      : {
          review: {
            ...(supportsTool?.("list_ready_conversations") === false
              ? {}
              : {
                  titles: () =>
                    call<ReadyList>("list_ready_conversations", {}).then(
                      (read) => read.items.map((one) => one.title),
                    ),
                }),
            create: async (plan: ReviewPlan, key: string) => {
              await call("save_ready_conversation", reviewArgs(plan, key));
            },
          },
        }),
    ...decisionStatus(call, supportsTool),
    ...(supportsTool?.("poll_communications") === false
      ? {}
      : {
          poll: (cursor: string | undefined) =>
            call<PollRead>("poll_communications", cursor ? { cursor } : {}),
        }),
  };
}

/** Asks whether a decision sent with this key was recorded; absent where the host does not answer the tool. */
function decisionStatus(
  call: RoomTransport["call"],
  supportsTool?: RoomTransport["supportsTool"],
): Pick<CommunicationsTransport, "decisionStatus"> {
  const check = createOperationStatusCheck(
    call,
    supportsTool?.(OPERATION_STATUS_TOOL) !== false,
  );
  return check
    ? {
        decisionStatus: (key) => check(key, "decide_communication_draft"),
      }
    : {};
}

/** A write the server refused because the version read is stale: read again and let the owner decide. */
export function isStale(error: unknown): boolean {
  return (
    error instanceof HostToolError &&
    error.code === "conflict" &&
    !needsNewerApp(error)
  );
}

/** An approval the server refused because the reply holds something this version of the app does not say it shows. */
export function needsNewerApp(error: unknown): boolean {
  return (
    error instanceof HostToolError && error.reason === "client_update_required"
  );
}

/**
 * The version the server says the record has now, when its stale-version refusal names one (a bare number, never text).
 * The host bridge hands it on as `currentVersion` of the error; a bridge that does not leaves it absent, and the room
 * then reads the matter again as it always did.
 */
export function currentVersionOf(error: unknown): number | undefined {
  const value = (error as { currentVersion?: unknown } | null)?.currentVersion;
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : undefined;
}

/** A decision the server refused because it came without a ticket that holds: none, an old one or a used one. */
export function isTicketRefusal(error: unknown): boolean {
  return error instanceof HostToolError && error.reason === "app_only";
}

/** A record that went to the trash, or was never there. */
export function isGone(error: unknown): boolean {
  return error instanceof HostToolError && error.code === "not_found";
}
