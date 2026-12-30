import type { HostBridge } from "./bridge";
import type { EntryOrigin } from "./nav-state";
import { routeForTool, toolBareName, type RoomId } from "./router";

/**
 * The room contract of the Sidekick app.
 * A room is one React component per domain: JournalRoom, ShoppingRoom, ControlRoom, WorkRoom and
 * ContactsRoom. A room owns all state of its domain, takes every read and write from `transport`,
 * and knows nothing about the host bridge, the router or other rooms. The thin entries (and later the
 * shell) mount rooms; a room may be mounted hidden and then reads for itself when `initial` is absent.
 */

/**
 * Where a link inside a room wants to go. Rooms ask; the shell decides and pushes onto the room's
 * stack. `label` is a short name for the model-context line (a contact name, a task title), never
 * journal text. RoomId has one source, router.ts.
 */
export type RoomTarget = {
  room: RoomId;
  view?: string;
  id?: string;
  label?: string;
  /** The list view the target is opened from ("agenda", "board", "hierarchy"); names the Back header when the record below has no name. */
  from?: string;
  /** True: the target takes the place of the layer the room is on (a finalized draft becomes its entry). */
  replace?: boolean;
  /** A tool-result-like payload for the target's room, when the caller already holds one (rare). */
  data?: unknown;
  /** Where the record is opened from and why (nav-state EntryOrigin). */
  origin?: EntryOrigin;
};

/**
 * What a room needs of the tool call that opened it, to read the same thing again after a failure: the tool and the
 * id of the record it read. Nothing else of the call's arguments is kept, and none is logged.
 */
export type ToolArgs = { tool: string; id?: string };

/** The argument that names the record, per tool that reads one record. */
const RECORD_ARGUMENT: Readonly<Record<string, string>> = {
  get_task: "task_id",
  get_project: "project_id",
  get_contact_context: "contact_id",
  get_library_item: "item_id",
  get_library_page: "page_id",
  get_triage_run: "run_id",
};

/**
 * The tool and record id of a call, from the tool name the host reported and the arguments of its tool input. Only a
 * tool of ours counts: any other name gives undefined, so an error without a known tool reads nothing by guess.
 */
export function toolArgsOf(
  toolName: unknown,
  input: Record<string, unknown> | undefined,
): ToolArgs | undefined {
  if (typeof toolName !== "string" || !routeForTool(toolName)) return undefined;
  const tool = toolBareName(toolName);
  const id = input?.[RECORD_ARGUMENT[tool] ?? ""];
  return typeof id === "string" && id !== "" ? { tool, id } : { tool };
}

/** `inline` is the card in the conversation, `full` is fullscreen or the expanded inline view. */
export type RoomMode = "inline" | "full";

/**
 * What a room may ask of the host: read or write through `tools/call`, ask for another display
 * mode, and tell the host model a short line. The host bridge satisfies it as it is.
 */
export type RoomTransport = Pick<
  HostBridge,
  "call" | "requestDisplayMode" | "updateModelContext"
> & {
  /**
   * Opens a mailto:, tel: or https: link through the host (bridge `openLink`). Absent where the host has no such bridge (the
   * mobile app, whose WebView opens links itself); a room then draws a plain link. A link in an iframe never navigates
   * the app by itself: where this is given, the room always goes through it.
   */
  openLink?: HostBridge["openLink"];
  /**
   * Whether a decision reserved to the owner (decision-tickets.ts) can be made from here now (bridge `holdsDecision`). Absent where
   * the host has no such bridge (the mobile app): a room then offers no decision that needs a ticket.
   */
  holdsDecision?: HostBridge["holdsDecision"];
  /** Whether many rows may be approved at once from here (bridge `surface`). Absent (the mobile app): they may not. */
  surface?: HostBridge["surface"];
  /**
   * Exposes a tool of the room to the host (bridge `registerTool`, App Tools, SIDEKICK_MCP_APP_TOOLS).
   * Absent where the host has no such bridge (the mobile app); a room then registers nothing.
   */
  registerTool?: HostBridge["registerTool"];
  /**
   * Whether the host can answer `call(name, ...)` at all. Absent: every tool (the Claude host proxies the whole
   * server). A host with a closed list of routes (the mobile app) answers false for the rest, and a room then offers
   * no menu item, button or link whose tool is not there, as it does for a view that `availableViews` leaves out.
   */
  supportsTool?: (name: string) => boolean;
  /**
   * Whether the host can answer this very call, for a tool it answers only in part (the mobile app's update_task
   * takes only the completing change). Absent: `supportsTool` alone decides. Read it through `toolOffered`.
   */
  supportsCall?: (name: string, args: object) => boolean;
  /** What a host that works offline (the mobile app) offers; absent in Claude. */
  offline?: OfflineSupport;
};

/** What taking back a queued purchase did; see `OfflineSupport.takeBackPurchase`. */
export type TakeBackResult = "removed" | "undo_queued" | "none";

/**
 * A purchase the phone will not send: the server refused it (`rejected`) or it waited too long (`expired`). `purchased` is
 * the state the owner asked for; `key` names it for `forgetRefused`.
 */
export type RefusedPurchase = {
  key: string;
  itemId: string;
  purchased: boolean;
  reason: "expired" | "rejected";
};

/**
 * The mobile app's offline help (frontend/src/mobile/companion-transport.ts). A read that got no answer may be answered
 * from the phone's copy of what was last read, and a purchase that got no answer waits in the phone's outbox, which
 * sends it once a network exists. Only the Shopping room uses it.
 */
export type OfflineSupport = {
  /** When `result` is the phone's offline copy: the epoch millis it was read from the server. Else undefined. */
  readAt: (result: object) => number | undefined;
  /** The purchases waiting in the outbox: item id → the state that will be sent. */
  queuedPurchases: () => Promise<ReadonlyMap<string, boolean>>;
  /**
   * The ids of the Tasks whose completion waits in the outbox (ticked in the widget or the app, not yet sent), so a
   * room can draw them as done though the server still has them open. Absent where the host has no such outbox.
   */
  queuedCompletions?: () => Promise<ReadonlySet<string>>;
  /**
   * The ids (lower case) of the records with a write still waiting in the outbox: a Task, Project or journal entry that
   * was edited, and the stand-in of one that was made, without a network. A room draws them as waiting. Absent where the
   * host has no such outbox.
   */
  queuedRecordIds?: () => Promise<ReadonlySet<string>>;
  /**
   * Takes back a purchase that waits in the outbox: `removed` when it had not been tried and left the outbox (nothing was
   * sent); `undo_queued` when it is being sent or has been tried, so the opposite purchase is queued behind it and the
   * row waits with the other state; `none` when none waits or the phone could not do it. Absent where the host has no
   * such outbox.
   */
  takeBackPurchase?: (itemId: string) => Promise<TakeBackResult>;
  /**
   * The purchases the phone kept because they were refused or grew too old, oldest first. They stay there, also when the
   * app is closed, until `forgetRefused`. Absent where the host has no such outbox.
   */
  refusedPurchases?: () => Promise<readonly RefusedPurchase[]>;
  /** The owner has settled these refused purchases (their keys): the phone forgets them. */
  forgetRefused?: (keys: readonly string[]) => Promise<void>;
  /**
   * The keys of the refused purchases a room on screen tells of (none when it is hidden), so the host does not tell of
   * them a second time.
   */
  refusedShown?: (keys: readonly string[]) => void;
  /** The host changed the outbox itself (a write removed on its card): `onQueueChanged` listeners read it again. */
  queueChanged?: () => void;
  /** Calls `listener` when a run of the outbox has ended; returns the unsubscribe. */
  onQueueChanged: (listener: () => void) => () => void;
  /**
   * Where the journal keeps what is begun and not saved, encrypted on the phone (journal-app/draft-store.ts), so it
   * outlives the app being closed. The text is opaque here. Absent where the phone build has no such store.
   */
  journalDrafts?: TextKeeper;
  /** The page's pairing ended because the owner disconnected the phone: what belonged to it is forgotten. */
  pairingEnded?: () => void;
};

/** An encrypted place for one opaque text: `read` gives undefined when none is kept; `keep("")` erases it. */
export type TextKeeper = {
  read: () => Promise<string | undefined>;
  keep: (text: string) => Promise<boolean>;
  /**
   * Calls `listener` when the pairing the text belongs to has ended (unpaired here, or refused by the server): the page
   * forgets what it holds of it. Returns the unsubscribe.
   */
  onEnded?: (listener: () => void) => () => void;
};

export type RoomProps = {
  /**
   * The structuredContent of the newest tool result that opened this room. May be absent: a room
   * mounted hidden (or before any result) reads its own start view through `transport`.
   */
  initial?: unknown;
  /**
   * Changes when the room should read its data again because something elsewhere may have changed it
   * (a write in another room, or a long absence). The value at mount is not a request. A room reads
   * again IN PLACE: it keeps the open tab, column, day, detail, scroll and anything the user typed or
   * left unsaved, and replaces only the data when the answer arrives. It must not remount or show a skeleton.
   */
  refreshKey?: number;
  /** The newest tool result was an error (isError). `initial` is then its structuredContent, often absent. */
  initialError?: boolean;
  /**
   * Counts delivered tool results. A room treats a changed `resultId`, `initial` or `initialError`
   * as a new result that re-roots it; this also covers two error results with no content.
   */
  resultId?: number;
  /** The tool and record id of the call that opened the room, given with an error result so Try again reads that again. */
  toolArgs?: ToolArgs;
  /** A named start view when the router knows one and `initial` carries none (for example "board"). Unknown names are ignored. */
  view?: string;
  mode: RoomMode;
  /**
   * True when the host offers fullscreen and the room is not there already. Open then asks
   * `transport.requestDisplayMode("fullscreen")`; otherwise a room expands its full view inline.
   */
  fullscreenAvailable?: boolean;
  transport: RoomTransport;
  /**
   * The views of this room that the host can serve (for the Work room: "agenda", "board", "hierarchy").
   * Absent: every view. A room offers no tab, menu item or link for a view that is not listed; a host
   * whose server has no route for a view lists the others only.
   */
  availableViews?: readonly string[];
  /**
   * False when the host does not let the app call tools (its hostCapabilities lack serverTools): a room then offers no
   * control that only reads again. Absent: true.
   */
  toolCalls?: boolean;
  /** Sends a message to Claude in the chat (ui/message). Absent when the host offers no messages. */
  sendMessage?: (text: string) => Promise<boolean>;
  /** A link to another room or view. Absent: the room shows no cross links. */
  onNavigate?: (target: RoomTarget) => void;
  /**
   * Goes one layer back, as the shell's Back row does: a room on a layer of the shell's stack that is done with it (a
   * Task marked done returns to the list it was opened from). Absent at the root, inline, and where the shell cannot
   * navigate.
   */
  onBack?: () => void;
  /** The list view this layer was opened from (RoomTarget.from), when it was one. */
  from?: string;
  /** A write may have changed these domains ("work", "journal", "contacts", ...); the shell re-reads other rooms. */
  onDirty?: (domains: string[]) => void;
  /**
   * The room asked the host for another display mode and the host granted it. The caller may switch
   * `mode` at once instead of waiting for the host's own context change. Optional; a caller may ignore it.
   * `inPlace`: the host offered fullscreen and then refused it, so the view opens where the card stands.
   */
  onModeGranted?: (
    mode: RoomMode,
    target?: RoomTarget,
    options?: { inPlace?: boolean },
  ) => void;
  /** False while the room is mounted but hidden. Defaults to true. */
  active?: boolean;
  /**
   * The host's own settings, in Control's place at the end of the room's ⋯ menu (the phone's settings). Given
   * only by a host that has settings of its own; Claude gives none.
   */
  hostSettings?: HostSettingsEntry;
};

/**
 * A menu entry the host draws its own screen for: the label, and what opens it. `onSwitchPhone` opens the phone's screen
 * about switching to a new one, which this phone's own row in Connections leads to; absent where the host is no phone.
 */
export type HostSettingsEntry = {
  label: string;
  onOpen: () => void;
  onSwitchPhone?: () => void;
};

/** The mode a room is in for a host display mode: fullscreen is `full`; inline and pip are `inline`. */
export function roomModeOf(displayMode: string | undefined): RoomMode {
  return displayMode === "fullscreen" ? "full" : "inline";
}

/** Whether the host offers fullscreen and the app is not in it. */
export function fullscreenOffered(
  availableDisplayModes: string[] | undefined,
  displayMode: string | undefined,
): boolean {
  return (
    (availableDisplayModes ?? []).includes("fullscreen") &&
    displayMode !== "fullscreen"
  );
}
