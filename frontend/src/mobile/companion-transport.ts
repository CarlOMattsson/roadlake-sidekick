/**
 * CompanionRoomTransport: the mobile app's RoomTransport (room-types.ts). A room calls it the way it calls the
 * backend tools (`call("get_task", { task_id })`). Each call is mapped from a closed list to one companion route
 * (COMPANION_ROUTES) and answered as HostBridge.call answers: the tool's structuredContent, or a HostToolError with
 * the server's closed error code. The rooms cannot tell the difference.
 *
 * Why closed: no generic execute, no URL or path from the caller, and no unknown arguments passed through. A tool
 * not on the list, or arguments its route does not take, fails with NotInAppError before anything is sent.
 * update_task is answered for the tick `{ status: "completed" }`, its undo `{ status: "todo" }` and the edit fields of
 * companion-work.ts (title, note, due date, place, priority); create_task and update_project are answered by that
 * planner too. The network itself is the typed SidekickNative plugin.
 *
 * A new or edited Task or Project, a journal entry written or edited, and a Library capture (the last two held encrypted on the
 * phone) that got no answer are put in the outbox the same way, and the call succeeds with a stand-in of the record
 * (companion-queued-records.ts): the room shows what the user wrote, and `offline.queuedRecordIds` names those that still wait.
 *
 * Shopping, Journal, license, Work writes, trash, Start and Library: companion-{shopping,journal,license,work,trash,start,library}.ts.
 * Every tool the server lists as a device tool (priorities so far) goes through the one gateway branch of companion-tools.ts.
 *
 * Offline: a call that got no answer because of the connection (the native codes `network` and `timeout`) fails with
 * CompanionNetworkError, so the room says `network`. A shopping purchase that got no answer is put in
 * the phone's outbox with its key instead and fails with CompanionQueuedError: the room shows it as waiting for the
 * network, not as failed. Items added without an answer are put in the outbox the same way, but the call succeeds with
 * stand-in rows (companion-queued-adds.ts): the room reads on, and the list shows them as waiting until the outbox has
 * sent them, with the key of the first attempt so the server never adds them twice. A shopping, Agenda or Task detail
 * read may be answered from the phone's offline copy; `offline.readAt` tells when that copy was read.
 * `offline.queuedCompletions` names the Tasks ticked and not yet sent (by the widget too), for the room to draw as done.
 */
import { HostToolError } from "@/features/mcp-apps/bridge";
import { keyFor, type PendingKey } from "@/features/mcp-apps/idempotency";
import type {
  OfflineSupport,
  RoomTransport,
} from "@/features/mcp-apps/room-types";
import {
  isConnectionCode,
  nativeErrorCode,
  nativeErrorGeneration,
  type NativeQuery,
  type PhotoUploadOptions,
} from "./sidekick-native";
import { confirmGuarded, DeliveryModes } from "./decision-confirm";
import { refusalOf } from "./companion-error-code";
import { UUID, type PlanHelpers, type Planned } from "./companion-plan";
import {
  HIERARCHY_QUERY_KEYS,
  isHierarchyRead,
  isProcessTaskList,
  isProjectTaskList,
  processTaskPage,
} from "./companion-work-reads";
import {
  JOURNAL_LINK_KEYS,
  JOURNAL_TOOLS,
  planJournal,
} from "./companion-journal";
import { LIBRARY_TOOLS, planLibrary } from "./companion-library";
import { LICENSE_TOOLS, planLicense } from "./companion-license";
import {
  DeviceTickets,
  GATEWAY_TOOLS,
  planGateway,
  structuredOf,
} from "./companion-tools";
import { START_TOOLS, planStart } from "./companion-start";
import { TRASH_TOOLS, planTrash, trashCallSupported } from "./companion-trash";
import {
  WORK_WRITE_TOOLS,
  isCompletingChange,
  isProjectChange,
  isReopeningChange,
  isTaskEdit,
  planWorkWrite,
} from "./companion-work";
import { TransportOutbox, type NativeForTransport } from "./companion-queue";
import { queuedItems } from "./companion-queued-adds";
import { SHOPPING_TOOLS, planShopping } from "./companion-shopping";

/** The routes, for reading and for the contract tests that compare them with the backend. Nothing is built from it. */
export const COMPANION_ROUTES = {
  get_work_agenda: { method: "GET", path: "/companion/v1/work/agenda" },
  get_task: { method: "GET", path: "/companion/v1/tasks/{task_id}" },
  complete_task: {
    method: "POST",
    path: "/companion/v1/tasks/{task_id}/complete",
  },
  reopen_task: {
    method: "POST",
    path: "/companion/v1/tasks/{task_id}/reopen",
  },
  list_task_steps: {
    method: "GET",
    path: "/companion/v1/tasks/{task_id}/steps",
  },
  list_task_contacts: {
    method: "GET",
    path: "/companion/v1/tasks/{task_id}/contacts",
  },
  list_task_external_references: {
    method: "GET",
    path: "/companion/v1/tasks/{task_id}/external-references",
  },
  get_work_hierarchy: { method: "GET", path: "/companion/v1/work/hierarchy" },
  get_project: { method: "GET", path: "/companion/v1/projects/{project_id}" },
  list_project_tasks: {
    method: "GET",
    path: "/companion/v1/projects/{project_id}/tasks",
  },
  get_domain: { method: "GET", path: "/companion/v1/domains/{domain_id}" },
  get_process: { method: "GET", path: "/companion/v1/processes/{process_id}" },
  complete_task_step: {
    method: "POST",
    path: "/companion/v1/steps/{step_id}/complete",
  },
  reopen_task_step: {
    method: "POST",
    path: "/companion/v1/steps/{step_id}/reopen",
  },
} as const;

/** The tool names the transport answers. update_task is answered only for the changes `supportsCall` names. */
export const COMPANION_TOOLS = [
  "get_work_agenda",
  "get_task",
  "complete_task",
  "update_task",
  "list_task_steps",
  "list_task_contacts",
  "list_task_external_references",
  "get_work_hierarchy",
  "get_project",
  "list_tasks",
  "get_domain",
  "get_process",
  "complete_task_step",
  "update_task_step",
  ...WORK_WRITE_TOOLS,
  ...SHOPPING_TOOLS,
  ...JOURNAL_TOOLS,
  ...LICENSE_TOOLS,
  ...TRASH_TOOLS,
  ...START_TOOLS,
  ...LIBRARY_TOOLS,
  ...GATEWAY_TOOLS,
] as const;

/** The arguments get_work_agenda takes (contracts/mcp-tools.generated.json); anything else is refused. */
const AGENDA_QUERY_KEYS: ReadonlySet<string> = new Set([
  "actionable",
  "archive",
  "attention",
  "cursor",
  "estimate",
  "group",
  "include_undated",
  "kind",
  "limit",
  "max_minutes",
  "priority",
  "q",
  "sort",
  "status",
  "tag_match",
  "tags",
  "waiting",
]);

/**
 * No answer came because of the connection (no network, or none in time). Not a HostToolError: the room's error notice
 * reads it as the connection (`networkFailure`, `maybeConnection` match by name). The code is the native one.
 */
export class CompanionNetworkError extends Error {
  constructor(readonly code: "network" | "timeout") {
    super("No connection");
    this.name = "CompanionNetworkError";
  }
}

/**
 * A purchase that got no answer now waits in the phone's outbox, which sends it with the same key once a network
 * exists. `purchased` is the state that will be sent. Matched by name (`isQueuedPurchase`).
 */
export class CompanionQueuedError extends Error {
  constructor(readonly purchased: boolean) {
    super("Waiting for network");
    this.name = "CompanionQueuedError";
  }
}

/** The tool is not offered in the mobile app (yet). A room shows it as its ordinary failure state. */
export class NotInAppError extends HostToolError {
  constructor() {
    super("not_in_app");
    this.name = "NotInAppError";
    this.message = "Not available in the app yet";
  }
}

type Args = Record<string, unknown>;

function isArgs(value: unknown): value is Args {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The arguments were outside what the route takes. Nothing was sent. */
function invalid(): never {
  throw new HostToolError("validation_error");
}

function uuidOf(id: unknown): string {
  if (typeof id !== "string" || !UUID.test(id)) invalid();
  return id.toLowerCase();
}

function idOf(args: Args, key: string): string {
  return uuidOf(args[key]);
}

function taskIdOf(args: Args): string {
  return idOf(args, "task_id");
}

function versionValue(version: unknown): number {
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1)
    invalid();
  return version;
}

function versionOf(args: Args): number {
  return versionValue(args.version);
}

function onlyKeys(args: Args, allowed: readonly string[]) {
  for (const key of Object.keys(args)) if (!allowed.includes(key)) invalid();
}

/** Query text for one agenda argument; null and undefined mean "not given". */
function queryValue(value: unknown): string | string[] | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value) && value.every((item) => typeof item === "string"))
    return value;
  return invalid();
}

/** The query of a sub-list: only the keys the tool takes, null/undefined meaning "not given". The id is the path's. */
function listQuery(
  args: Args,
  allowed: readonly string[],
  idKey = "task_id",
): NativeQuery {
  const query: NativeQuery = {};
  for (const [key, value] of Object.entries(args)) {
    if (key === idKey) continue;
    if (!allowed.includes(key)) invalid();
    const text = queryValue(value);
    if (text !== undefined) query[key] = text;
  }
  return query;
}

function agendaQuery(args: Args): NativeQuery {
  const query: NativeQuery = {};
  for (const [key, value] of Object.entries(args)) {
    if (!AGENDA_QUERY_KEYS.has(key)) invalid();
    const text = queryValue(value);
    if (text !== undefined) query[key] = text;
  }
  return query;
}

/** What was planned for one call: the request, the key to forget when the write is settled, and what to queue. */
type Plan = Planned;

export class CompanionRoomTransport implements RoomTransport {
  /** Keys of writes that were sent without a key of the room's own, until the write is settled. */
  /** Which replies read here become drafts at the service, for the question before an approval. */
  private readonly modes = new DeliveryModes();
  private readonly pending = new Map<string, PendingKey>();
  /** The answers that came from the phone's offline copy, with when that copy was read. */
  private readonly copies = new WeakMap<object, number>();
  /** What waits in the phone's outbox, and what is kept in it. */
  private readonly outbox: TransportOutbox;
  /** The decision tickets the server handed this device, kept for the decision they are for (companion-tools.ts). */
  private readonly tickets = new DeviceTickets();

  constructor(private readonly native: NativeForTransport) {
    this.outbox = new TransportOutbox(native);
    // The journal's unsaved draft is kept by the phone too, where the phone has a store for it.
    this.offline.journalDrafts = this.outbox.keeper("journal-drafts");
  }

  /** Arrow properties, so a room may take `transport.call` out of the object (WorkRoom does). */
  call = async <T>(name: string, args: object): Promise<T> => {
    const queued = this.outbox.readOf(name, args);
    if (queued) return (await queued) as T;
    if (isArgs(args)) {
      await confirmGuarded(this.native, name, args, this.modes); // before a ticket is taken
      args = await this.tickets.prepare(name, args, this.call);
    }
    const plan = this.plan(name, args);
    let answer;
    try {
      answer = plan.photo
        ? await this.uploadPhoto(plan.photo)
        : await this.native.request(plan.request);
    } catch (error) {
      // No answer came. The write may or may not have reached the server: its key stays for the retry.
      const code = nativeErrorCode(error);
      if (!isConnectionCode(code)) throw new HostToolError(undefined);
      const kept = plan.queue
        ? await this.outbox.keep(plan, plan.queue, nativeErrorGeneration(error))
        : undefined;
      if (kept) {
        // The outbox owns the action now; its key is no longer the transport's to keep.
        if (plan.signature !== undefined) this.pending.delete(plan.signature);
        if ("purchased" in kept) throw new CompanionQueuedError(kept.purchased);
        return kept.answer as T;
      }
      throw new CompanionNetworkError(code);
    }
    const { status } = answer;
    const { body } = answer;
    // Any definite answer below 500 settles the action, so its key is forgotten; a 5xx may be retried with it.
    if (plan.signature !== undefined && status < 500)
      this.pending.delete(plan.signature);
    if (status < 200 || status >= 300) throw refusalOf(status, body);
    if (!isArgs(body)) throw new HostToolError(undefined);
    let page: Args = body;
    if (plan.unwrap) {
      this.tickets.remember(body);
      const structured = structuredOf(body);
      if (!structured) throw new HostToolError(undefined);
      page = structured;
      this.modes.learn(name, structured);
    }
    if (name === "get_shopping_list")
      page = await this.outbox.withAdds(args as Args, body);
    else if (name === "list_tasks" && "process_id" in args)
      page = processTaskPage(body);
    else if (name === "get_journal_day")
      page = await this.outbox.withEntries(args as Args, body);
    this.outbox.known.remember(page);
    if (typeof answer.cachedAt === "number")
      this.copies.set(page, answer.cachedAt);
    return page as T;
  };

  /** A photo goes to the native upload, which builds the form; a phone build without it answers not in the app. */
  private uploadPhoto(photo: PhotoUploadOptions) {
    if (!this.native.uploadJournalPhoto) throw new NotInAppError();
    return this.native.uploadJournalPhoto(photo);
  }

  /**
   * Whether the owner can make this decision from here now: the read of the matter handed this phone its ticket (the
   * Communications room offers a decision only then). The tools that read their own ticket at the call need no entry.
   */
  holdsDecision: NonNullable<RoomTransport["holdsDecision"]> = (name, args) =>
    this.tickets.holds(name, args as Args);

  /**
   * The closed list is the answer: a room hides what it would call outside it (saved views, Control, archived).
   * update_task is listed for the two changes it answers, the completing tick and the reopening.
   */
  supportsTool: NonNullable<RoomTransport["supportsTool"]> = (name) =>
    (COMPANION_TOOLS as readonly string[]).includes(name);

  /**
   * The call itself, for the tools the list answers in part: update_task with the completing change, with the
   * reopening change when the asker names a completed Task (`from_status`; a question without it is answered no), and
   * with the edit fields of companion-work.ts; update_project with its edit fields. A room hides a choice that would
   * be refused (a status other than done and open, tags, repeat, waiting, an estimate), and keeps `markDone`, `undo`
   * and `reopenTask`.
   * update_journal_entry is answered no when the asker names a link change (the Journal device has no right to it) or tags,
   * and list_journal_entries when it asks for tags: the companion routes take neither, so the Journal room shows no tag
   * filter or tag editing on the phone.
   */
  supportsCall: NonNullable<RoomTransport["supportsCall"]> = (name, args) => {
    if (name === "list_tasks")
      return (
        isArgs(args) && (isProjectTaskList(args) || isProcessTaskList(args))
      );
    if (name === "get_work_hierarchy")
      return isArgs(args) && isHierarchyRead(args);
    if (name === "update_task_step")
      return isArgs(args) && isReopeningChange(args.changes);
    if (name === "list_journal_entries")
      return this.supportsTool(name) && isArgs(args) && !("tags" in args);
    if (name === "update_journal_entry")
      return (
        this.supportsTool(name) &&
        isArgs(args) &&
        !("tags" in args) &&
        JOURNAL_LINK_KEYS.every((key) => !(key in args))
      );
    // The trash tools that name a kind of record: `trashCallSupported` checks the kind.
    if (["move_to_trash", "restore_from_trash", "list_trash"].includes(name))
      return this.supportsTool(name) && trashCallSupported(args);
    if (name === "update_project")
      return (
        this.supportsTool(name) &&
        (!isArgs(args) || !("changes" in args) || isProjectChange(args.changes))
      );
    if (name !== "update_task") return this.supportsTool(name);
    if (!isArgs(args)) return false;
    if (isCompletingChange(args.changes) || isTaskEdit(args.changes))
      return true;
    return isReopeningChange(args.changes) && args.from_status === "completed";
  };

  /** The phone's offline copy and outbox, for the Shopping room (room-types.ts `OfflineSupport`). */
  offline: OfflineSupport = {
    takeBackPurchase: (itemId) => this.outbox.takeBackPurchase(itemId),
    refusedPurchases: () => this.outbox.refusedPurchases(),
    forgetRefused: (keys) => this.outbox.forgetRefused(keys),
    queueChanged: () => this.outbox.notify(),
    readAt: (result) => this.copies.get(result),
    // Items added without a network are listed with the purchases, by the id of their stand-in row: waiting, not bought.
    queuedPurchases: async () => {
      const { purchases, adds } = await this.outbox.writes();
      const waiting = new Map<string, boolean>(
        purchases.map((entry) => [entry.itemId, entry.purchased] as const),
      );
      for (const add of adds)
        for (const item of queuedItems(add)) waiting.set(item.id, false);
      return waiting;
    },
    // The Tasks ticked and not yet sent, whoever ticked them (the widget shares the outbox): drawn as done.
    queuedCompletions: () => this.outbox.completedTaskIds(),
    // The Tasks, Projects and journal entries with a write still waiting, and the stand-ins of the new ones: drawn as waiting.
    queuedRecordIds: () => this.outbox.recordIds(),
    onQueueChanged: (listener) => this.outbox.listen(listener),
    pairingEnded: () => this.outbox.pairingEnded(),
  };

  /** The mobile app is always full: the room that asks is told it already is. */
  requestDisplayMode: RoomTransport["requestDisplayMode"] = () =>
    Promise.resolve("fullscreen");

  /** The mobile app has no model to tell. */
  updateModelContext: RoomTransport["updateModelContext"] = () =>
    Promise.resolve();

  private plan(name: string, rawArgs: object): Plan {
    if (!isArgs(rawArgs)) invalid();
    switch (name) {
      case "get_work_agenda":
        return {
          request: {
            method: "GET",
            path: COMPANION_ROUTES.get_work_agenda.path,
            query: agendaQuery(rawArgs),
          },
        };
      case "get_task":
        onlyKeys(rawArgs, ["task_id"]);
        return {
          request: {
            method: "GET",
            path: `/companion/v1/tasks/${taskIdOf(rawArgs)}`,
          },
        };
      case "list_task_steps":
        return this.taskList(rawArgs, "steps", ["limit", "cursor"]);
      case "list_task_contacts":
        return this.taskList(rawArgs, "contacts", ["limit", "cursor"]);
      case "list_task_external_references":
        return this.taskList(rawArgs, "external-references", [
          "limit",
          "cursor",
        ]);
      case "get_work_hierarchy": {
        if (!isHierarchyRead(rawArgs)) invalid();
        const query = listQuery(rawArgs, HIERARCHY_QUERY_KEYS);
        if (typeof query.process_id === "string")
          query.process_id = query.process_id.toLowerCase();
        return {
          request: {
            method: "GET",
            path: COMPANION_ROUTES.get_work_hierarchy.path,
            ...(Object.keys(query).length > 0 ? { query } : {}),
          },
        };
      }
      case "get_project":
        onlyKeys(rawArgs, ["project_id"]);
        return {
          request: {
            method: "GET",
            path: `/companion/v1/projects/${idOf(rawArgs, "project_id")}`,
          },
        };
      case "list_tasks": {
        if (isProcessTaskList(rawArgs)) {
          // One node is enough: the Tasks of the Process come whatever the node page holds.
          return {
            request: {
              method: "GET",
              path: COMPANION_ROUTES.get_work_hierarchy.path,
              query: {
                limit: "1",
                include_tasks: "true",
                process_id: idOf(rawArgs, "process_id"),
              },
            },
          };
        }
        if (!isProjectTaskList(rawArgs)) throw new NotInAppError();
        const query = listQuery(rawArgs, ["limit", "cursor"], "project_id");
        return {
          request: {
            method: "GET",
            path: `/companion/v1/projects/${idOf(rawArgs, "project_id")}/tasks`,
            ...(Object.keys(query).length > 0 ? { query } : {}),
          },
        };
      }
      case "get_domain":
        onlyKeys(rawArgs, ["domain_id"]);
        return {
          request: {
            method: "GET",
            path: `/companion/v1/domains/${idOf(rawArgs, "domain_id")}`,
          },
        };
      case "get_process":
        onlyKeys(rawArgs, ["process_id"]);
        return {
          request: {
            method: "GET",
            path: `/companion/v1/processes/${idOf(rawArgs, "process_id")}`,
          },
        };
      case "complete_task_step":
        onlyKeys(rawArgs, ["step_id", "version", "idempotency_key"]);
        return this.completion(rawArgs, "complete", "steps");
      case "update_task_step":
        onlyKeys(rawArgs, ["step_id", "version", "idempotency_key", "changes"]);
        if (!isReopeningChange(rawArgs.changes)) throw new NotInAppError();
        return this.completion(rawArgs, "reopen", "steps");
      case "complete_task":
        onlyKeys(rawArgs, ["task_id", "version", "idempotency_key"]);
        return this.completion(rawArgs);
      case "update_task": {
        onlyKeys(rawArgs, ["task_id", "version", "idempotency_key", "changes"]);
        if (isCompletingChange(rawArgs.changes))
          return this.completion(rawArgs);
        if (isReopeningChange(rawArgs.changes))
          return this.completion(rawArgs, "reopen");
        const planned = planWorkWrite(name, rawArgs, this.helpers());
        if (!planned) throw new NotInAppError();
        return planned;
      }
      default: {
        // The closed lists of the Work writes, Shopping, Journal, license, trash, Start and Library; a name in none is not in the app.
        const helpers = this.helpers();
        const planned =
          planWorkWrite(name, rawArgs, helpers) ??
          planShopping(name, rawArgs, helpers) ??
          planJournal(name, rawArgs, helpers) ??
          planLicense(name, rawArgs, helpers) ??
          planTrash(name, rawArgs, helpers) ??
          planStart(name, rawArgs, helpers) ??
          planLibrary(name, rawArgs, helpers) ??
          planGateway(name, rawArgs, helpers);
        if (!planned) throw new NotInAppError();
        return planned;
      }
    }
  }

  /** The transport's own checks, handed to the per-room planners. */
  private helpers(): PlanHelpers {
    return {
      invalid,
      onlyKeys,
      uuidOf,
      versionOf: versionValue,
      keyOf: (given, signature) => this.keyOf(given, signature),
    };
  }

  private taskList(args: Args, tail: string, allowed: readonly string[]): Plan {
    const taskId = taskIdOf(args);
    const query = listQuery(args, [...allowed]);
    return {
      request: {
        method: "GET",
        path: `/companion/v1/tasks/${taskId}/${tail}`,
        ...(Object.keys(query).length > 0 ? { query } : {}),
      },
    };
  }

  /**
   * The complete route, or the reopen route, of a Task or of a Step: the same body, the same key, the same answer
   * (`{ task }` or `{ step }`).
   */
  private completion(
    args: Args,
    route: "complete" | "reopen" = "complete",
    collection: "tasks" | "steps" = "tasks",
  ): Plan {
    const taskId = idOf(args, collection === "steps" ? "step_id" : "task_id");
    const version = versionOf(args);
    const signature = `${collection}:${route}:${taskId}:${version}`;
    return {
      request: {
        method: "POST",
        path: `/companion/v1/${collection}/${taskId}/${route}`,
        body: { version },
        idempotencyKey: this.keyOf(args.idempotency_key, signature),
      },
      signature,
    };
  }

  /**
   * One action, one key. The room's own key wins (it already reuses it for the retry of the same action); without
   * one, the key of this task and version is kept until the write is settled, so a retry sends the same key.
   */
  private keyOf(given: unknown, signature: string): string {
    if (given !== undefined) {
      if (typeof given !== "string" || given.length < 8 || given.length > 128)
        invalid();
      return given;
    }
    const pending = keyFor(this.pending.get(signature), signature);
    this.pending.set(signature, pending);
    return pending.key;
  }
}
