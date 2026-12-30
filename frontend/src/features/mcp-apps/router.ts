/**
 * Router of the unified Sidekick app: which room and view a tool result belongs to.
 *
 * The tool name is the primary key (`toolInfo.tool.name` in the host context). The shape of
 * `structuredContent` is only a fallback, for hosts that do not report the name (V5, for example a
 * rehydrated conversation). Both must keep reading every historical tool result, because an old
 * conversation is redrawn with the current app HTML. Do not rename a view or tighten a shape
 * without keeping the old one working.
 *
 * `contracts/mcp-tools.generated.json` is checked against TOOL_ROUTES by a test: every tool with a
 * `_meta.ui.resourceUri` must have an entry here.
 */

export const ROOM_IDS = [
  "start",
  "work",
  "journal",
  "contacts",
  "shopping",
  "communications",
  "library",
  "control",
] as const;
export type RoomId = (typeof ROOM_IDS)[number];

/**
 * Where a room stands follows how often it is used, never what it holds, and the most used comes first.
 *
 * These stand in the strip's own cells, in order: the rooms used several times a week. The order is a design
 * decision and never follows use, so the strip does not move under the thumb. Control stays outside the strip.
 * The row holds at most four of them (`StripRow`, so a fifth does not compile): with Mer that is the five cells a
 * 360 frame has room for in both languages, and the first place is the start view. A room that would be
 * one more belongs in Mer. A daily habit that needs no room of its own (the day's review) is a block of the start
 * view and never a cell. The room of a feature the instance has not turned on is drawn in neither place
 * (enabled-rooms.ts).
 */
export const PRIMARY_ROOM_IDS = [
  "start",
  "work",
  "journal",
  "shopping",
] as const satisfies StripRow;
type StripRow = readonly RoomId[] & { readonly length: 1 | 2 | 3 | 4 };
/** Rooms used about once a week or less: rows of the strip's last cell, "Mer ⌄", in order. */
export const MORE_ROOM_IDS = ["contacts", "communications", "library"] as const;
/** Every room the strip leads to: its cells, then the rows of Mer (the narrow room picker lists them in this order). */
export const STRIP_ROOM_IDS = [...PRIMARY_ROOM_IDS, ...MORE_ROOM_IDS] as const;
/**
 * A room a strip can name. Control is one only for a host that lists it in `moreRooms` (the phone, which has no ⋯ entry
 * to it: its own settings stand there); Claude's strip never draws it.
 */
export type StripRoomId = (typeof STRIP_ROOM_IDS)[number] | "control";

/** The view of a room that was not opened by a tool result (or by one that reads the room's home): the room shows its own home. */
export const ROOT_VIEW = "root";

/**
 * The view a room opens on. The names are the room's own; a room maps an unknown view to its root.
 * start: root (the home view, get_start), suggestions (the suggestion inbox), suggestion (one suggestion, a record), decided (the receipt card of a decision or an undo, inline only),
 *   automations (the automations), automation (one automation with its approval, a record), priorities (the owner's
 *   priorities board), review (the day's review, one card at a time), facts (fact cards Claude proposes, the owner chooses).
 * work: agenda, board, hierarchy, task, project, process, changes (confirmation card), review (the review queue's card),
 *   triage (a triage run: what Claude found about the open tasks, decided row by row).
 * journal: day, entry, card (one entry as a compact card), draft, pending.
 * contacts: list, contact (with context), compact (one contact record).
 * shopping: list, lists, batch (items just added or updated).
 * communications: root (the queue, get_communications).
 * library: root (what there is to read), list (the rows of a list or a search as a card), saved (the receipt of a save, inline only),
 *   item (one source, a record), page (one wiki page, a record), settings (the library switched on or off, inline only).
 * control: trash, changes, memory, activity, connections.
 */
export type Route = { room: RoomId; view: string };

const start = (view: string): Route => ({ room: "start", view });
const work = (view: string): Route => ({ room: "work", view });
const journal = (view: string): Route => ({ room: "journal", view });
const contacts = (view: string): Route => ({ room: "contacts", view });
const shopping = (view: string): Route => ({ room: "shopping", view });
const communications = (view: string): Route => ({
  room: "communications",
  view,
});
const library = (view: string): Route => ({ room: "library", view });
const control = (view: string): Route => ({ room: "control", view });

/** Tool name to route. Contact tools belong to Contacts although their resource is the Work app. */
export const TOOL_ROUTES: Readonly<Record<string, Route>> = {
  // Start
  get_start: start(ROOT_VIEW),
  list_suggestions: start("suggestions"),
  get_suggestion: start("suggestion"),
  decide_suggestions: start("decided"),
  undo_suggestion: start("decided"),
  list_automations: start("automations"),
  get_automation: start("automation"),
  get_priorities: start("priorities"),
  set_priorities: start("priorities"),
  get_review: start("review"),
  propose_review_facts: start("facts"),
  // Work
  get_work_agenda: work("agenda"),
  get_work_board: work("board"),
  get_work_hierarchy: work("hierarchy"),
  get_task: work("task"),
  get_project: work("project"),
  get_process: work("process"),
  show_work_changes: work("changes"),
  get_review_queue: work("review"),
  get_triage_run: work("triage"),
  // Contacts
  list_contacts: contacts("list"),
  get_contact_context: contacts("contact"),
  create_contact: contacts("compact"),
  update_contact: contacts("compact"),
  // Journal
  get_journal_day: journal("day"),
  get_journal_entry: journal("entry"),
  get_journal_draft: journal("draft"),
  list_pending_journal: journal("pending"),
  create_manual_journal_entry: journal("card"),
  write_journal_entry: journal("card"),
  update_journal_entry: journal("card"),
  // Shopping
  get_shopping_list: shopping("list"),
  list_shopping_lists: shopping("lists"),
  add_shopping_items: shopping("batch"),
  update_shopping_item: shopping("batch"),
  // Communications (opt-in; only get_communications opens the app)
  get_communications: communications(ROOT_VIEW),
  // Library (opt-in)
  list_library: library("list"),
  search_library: library("list"),
  get_library_item: library("item"),
  update_library_item: library("item"),
  process_library_capture: library("item"),
  save_to_library: library("saved"),
  get_library_page: library("page"),
  save_library_page: library("page"),
  update_library_settings: library("settings"),
  // Control
  list_trash: control("trash"),
  list_recent_changes: control("changes"),
  get_memory_status: control("memory"),
  list_assistant_activity: control("activity"),
  list_connections: control("connections"),
};

/**
 * A host may prefix tool names with a server or namespace; the last segment is the tool. A run of underscores is one
 * separator, so a prefix that ends in `_` (`my_server___get_task`) still leaves the tool's own name.
 */
export function toolBareName(name: string): string {
  return name.split(/_{2,}|[:/.]/).pop() ?? name;
}

/** The route of a tool name, or undefined when the name is missing or not one of ours. */
export function routeForTool(name: unknown): Route | undefined {
  if (typeof name !== "string" || name === "") return undefined;
  if (Object.hasOwn(TOOL_ROUTES, name)) return TOOL_ROUTES[name];
  const bare = toolBareName(name);
  return Object.hasOwn(TOOL_ROUTES, bare) ? TOOL_ROUTES[bare] : undefined;
}

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function hasString(value: unknown, key: string): boolean {
  return isObj(value) && typeof value[key] === "string";
}
function everyItem(list: unknown[], test: (item: unknown) => boolean) {
  return list.every(test);
}

const isWorkItem = (item: unknown) =>
  hasString(item, "kind") &&
  hasString(item, "id") &&
  hasString(item, "title") &&
  hasString(item, "status");
const isPendingItem = (item: unknown) =>
  hasString(item, "source_id") &&
  hasString(item, "journal_date") &&
  hasString(item, "state");
const isConnectionItem = (item: unknown) =>
  hasString(item, "kind") &&
  hasString(item, "status") &&
  isObj(item) &&
  Array.isArray(item.capabilities);
const isActivityItem = (item: unknown) =>
  hasString(item, "source") &&
  hasString(item, "state") &&
  hasString(item, "operation") &&
  hasString(item, "summary");
/** add_shopping_items answers `items: [{ item, merged }]`; update_shopping_item answers `item`. */
const isBatchItem = (item: unknown) => isObj(item) && isObj(item.item);

/** One outcome of decide_suggestions: `{ suggestion_id, state, ... }`. */
const isDecidedItem = (item: unknown) =>
  hasString(item, "suggestion_id") && hasString(item, "state");

/**
 * The route a result's shape implies, or undefined when the shape is not one we know. Checks run
 * from the most specific shape to the least, because several results share `items`.
 */
export function routeForShape(structured: unknown): Route | undefined {
  if (!isObj(structured)) return undefined;
  const data = structured;
  // get_communications: the queue with its poll marker, a key no other result has.
  if (
    typeof data.poll_cursor === "string" &&
    isObj(data.counts) &&
    Array.isArray(data.items)
  )
    return communications(ROOT_VIEW);
  // get_priorities and set_priorities without a tool name: the board's three tiers, keys no other result has.
  if (
    typeof data.version === "number" &&
    Array.isArray(data.top) &&
    Array.isArray(data.important) &&
    Array.isArray(data.not_now)
  )
    return start("priorities");
  if (
    Array.isArray(data.groups) &&
    Array.isArray(data.items) &&
    typeof data.hidden === "number"
  )
    return start("suggestions");
  // The library: a page has its text, a source its reading step, and an empty list names the view it answers.
  if (hasString(data.page, "body_markdown")) return library("page");
  if (hasString(data.item, "reading_state"))
    return library("already_saved" in data ? "saved" : "item");
  if (
    Array.isArray(data.items) &&
    (data.items.length > 0
      ? everyItem(data.items, (item) => hasString(item, "reading_state"))
      : typeof data.view === "string" && Array.isArray(data.topics))
  )
    return library("list");
  // get_start: the owner's day with its weekday and zone, which every answer has, even on a quiet day. A view opened
  // from a global entry point starts on this result, with no conversation and maybe no tool name.
  if (
    typeof data.day === "string" &&
    typeof data.weekday === "string" &&
    typeof data.timezone === "string"
  )
    return start(ROOT_VIEW);
  // get_review: how many cards are due; propose_review_facts: the facts that wait for the owner's choice.
  if (typeof data.due === "number" && typeof data.done_today === "number")
    return start("review");
  if (typeof data.proposal_id === "string" && Array.isArray(data.facts))
    return start("facts");
  if (hasString(data.suggestion, "id")) return start("suggestion");
  if (
    Array.isArray(data.items) &&
    data.items.length > 0 &&
    everyItem(data.items, isDecidedItem)
  )
    return start("decided");
  if (typeof data.suggestion_id === "string" && "trashed" in data)
    return start("decided");
  if (isObj(data.card) && data.card.kind === "work_changes")
    return work("changes");
  if (
    Array.isArray(data.tasks) &&
    typeof data.remaining_total === "number" &&
    isObj(data.bucket_counts)
  )
    return work("review");
  // get_triage_run: the run is null when there is none, so the keys decide.
  if ("run" in data && Array.isArray(data.chapters)) return work("triage");
  if (hasString(data.task, "id")) return work("task");
  const contact = data.contact;
  if (hasString(contact, "id")) {
    const withContext =
      isObj(data.projects) &&
      Array.isArray(data.projects.items) &&
      isObj(data.tasks) &&
      Array.isArray(data.tasks.items);
    return contacts(withContext ? "contact" : "compact");
  }
  if (hasString(data.project, "id")) return work("project");
  if (hasString(data.process, "id")) return work("process");
  if (Array.isArray(data.contacts)) return contacts("list");
  if (
    typeof data.journal_date === "string" &&
    Array.isArray(data.entries) &&
    isObj(data.summary)
  )
    return journal("day");
  if (hasString(data.shopping_list, "id") && Array.isArray(data.items))
    return shopping("list");
  if (
    isObj(data.settings) &&
    typeof data.provider === "string" &&
    Array.isArray(data.sources)
  )
    return control("memory");
  if (Array.isArray(data.changes)) return control("changes");
  if (Array.isArray(data.nodes) && typeof data.truncated === "boolean")
    return work("hierarchy");
  if (isObj(data.columns)) return work("board");
  if (hasString(data.draft, "id")) return journal("draft");
  if (hasString(data.entry, "id")) return journal("entry");
  if (
    (Array.isArray(data.items) &&
      data.items.length > 0 &&
      everyItem(data.items, isBatchItem)) ||
    (isObj(data.item) && typeof data.list_name === "string")
  )
    return shopping("batch");
  if (
    Array.isArray(data.items) &&
    typeof data.truncated === "boolean" &&
    everyItem(data.items, isConnectionItem)
  )
    return control("connections");
  if (Array.isArray(data.items)) {
    const items = data.items;
    if (typeof data.has_more === "boolean") return control("trash");
    if (items.length === 0) {
      // No element to look at: the other keys of each result decide.
      if ("filters" in data) return work("agenda");
      if ("next_cursor" in data) return control("activity");
      return journal("pending");
    }
    if (everyItem(items, isWorkItem)) return work("agenda");
    if (everyItem(items, isPendingItem)) return journal("pending");
    if ("next_cursor" in data && everyItem(items, isActivityItem))
      return control("activity");
  }
  return undefined;
}

/**
 * The route of a tool result: by tool name when the host reported one we know, otherwise by the
 * shape of the result. An error result routes by name only, since it has no shape.
 */
export function routeFor(input: {
  toolName?: unknown;
  structuredContent?: unknown;
  isError?: boolean;
}): Route | undefined {
  const byName = routeForTool(input.toolName);
  if (byName) return byName;
  if (input.isError) return undefined;
  return routeForShape(input.structuredContent);
}

/** True for a room id; narrows an untrusted string. */
export function isRoomId(value: unknown): value is RoomId {
  return (
    typeof value === "string" && (ROOM_IDS as readonly string[]).includes(value)
  );
}
