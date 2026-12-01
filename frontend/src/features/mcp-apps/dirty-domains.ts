/**
 * Which rooms a tool call may have changed. The shell re-reads a room another room wrote to
 * (docs/explanation/architecture/mcp-apps.md, "Entry, navigation and durable context"), so the adapters ask this after every tool
 * call a room makes. A read changes nothing. Writes are sorted by the tool name, not by arguments,
 * and err on the side of marking too many rooms: a needless re-read is cheap, a stale room is not.
 */
import type { RoomId } from "@/features/mcp-apps/router";

// poll_communications is a read too: the Communications room calls it every few seconds.
const READS = /^(get|list|search|show|recall|poll)(_|$)/;

/** Tools that move or restore records of any domain. */
const EVERYWHERE = /^(move_to_trash|restore_from_trash|exclude_from_memory)$/;

/**
 * The domains a tool call with this name may have changed. Empty for a read. Control (Ändringar,
 * Papperskorg, Aktivitet, Minne) shows what every write changes, so every write marks it too.
 */
export function dirtyDomains(toolName: string): RoomId[] {
  if (READS.test(toolName)) return [];
  return [...domainsOfWrite(toolName), "control"];
}

/** The domains of a write other than Control, which every write marks (see dirtyDomains). */
function domainsOfWrite(toolName: string): RoomId[] {
  if (EVERYWHERE.test(toolName))
    return [
      "start",
      "work",
      "journal",
      "contacts",
      "shopping",
      "communications",
    ];
  if (toolName.includes("shopping")) return ["shopping"];
  // A matter or its draft is shown only in Communications, which links to Contacts and Work by id alone.
  if (toolName.includes("communication")) return ["communications"];
  // An automation's approval or report mark changes only what Start shows of it.
  if (toolName.includes("automation")) return ["start"];
  // An approved suggestion creates Tasks and Contacts, and may write a journal entry.
  if (toolName.includes("suggestion"))
    return ["start", "work", "contacts", "journal"];
  // A draft that is finalized may create Tasks and link Contacts; an entry edit may link Contacts.
  if (toolName === "finalize_journal_draft")
    return ["journal", "work", "contacts"];
  if (toolName.includes("journal")) return ["journal", "contacts"];
  // Journal entries show Contact names, so a Contact write makes the Journal read again too.
  if (toolName.includes("contact")) return ["contacts", "work", "journal"];
  // Memory settings are shown only in Control, which every write marks.
  if (toolName === "set_memory_settings") return [];
  // A Project write makes the Journal read again too (as for Contacts).
  if (toolName.includes("project")) return ["work", "contacts", "journal"];
  // Tasks, Steps, saved views, processes, domains: Work, and the Contact pages list Tasks.
  return ["work", "contacts"];
}
