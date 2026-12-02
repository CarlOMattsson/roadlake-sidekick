import type { ToolResults } from "../../../lib/mcp/tool-results.generated";
import type { RoomTransport } from "../../mcp-apps/room-types";
import { toolOffered } from "../../mcp-apps/tool-support";
import type { SearchPage } from "../../mcp-apps/ui/search-sheet";
import type { PriorityLinkKind } from "./model";

/** One record a link search found: `id` is unique across kinds (`kind:id`), `recordId` is the record's own. */
export type LinkHit = {
  id: string;
  kind: PriorityLinkKind;
  recordId: string;
  title: string;
};

/**
 * Finds records to link by words. `withContacts: false` leaves people out, since Inte nu takes none.
 */
export type LinkSearch = (
  query: string,
  options: { withContacts: boolean },
) => Promise<SearchPage<LinkHit>>;

/** Hits a link search shows: enough to find one record, few enough for a phone screen. */
export const LINK_HITS = 6;
/** The Areas and Processes read once to match names on (an owner has few of either). */
const NAMED_PAGE = 100;
/** Records that are finished or put away: a link to one reads as unverified, so they are not offered. */
const CLOSED: ReadonlySet<string> = new Set([
  "completed",
  "archived",
  "done",
  "cancelled",
]);

type Named = { id: string; name: string; status: string };

const hitOf = (kind: PriorityLinkKind, id: string, title: string): LinkHit => ({
  id: `${kind}:${id}`,
  kind,
  recordId: id,
  title,
});

/** The open Areas or Processes whose name holds the words, in any case. */
function matching(
  kind: "domain" | "process",
  records: readonly Named[],
  query: string,
): LinkHit[] {
  const words = query.trim().toLocaleLowerCase();
  return records
    .filter(
      (record) =>
        !CLOSED.has(record.status) &&
        record.name.toLocaleLowerCase().includes(words),
    )
    .map((record) => hitOf(kind, record.id, record.name));
}

/** A read that is made once and kept, and made again after it failed. */
function once<T>(read: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | undefined;
  return () => {
    kept ??= read().catch((cause: unknown) => {
      kept = undefined;
      throw cause;
    });
    return kept;
  };
}

/**
 * The link search of the priorities card, or undefined where the host has no `search`. Projects, Contacts and Tasks
 * come from `search`; Areas and Processes, which it does not cover, from the first page of list_domains and
 * list_processes, matched here on their names. Every read goes through the host's tools/call. Hits come in the order
 * Area, Project, Process, Contact, Task, at most LINK_HITS, with no next page.
 */
export function createLinkSearch(
  transport: RoomTransport,
): LinkSearch | undefined {
  if (!toolOffered(transport, "search")) return undefined;
  const { call } = transport;
  const none = (): Promise<Named[]> => Promise.resolve([]);
  const domains = toolOffered(transport, "list_domains")
    ? once(() =>
        call<ToolResults["list_domains"]>("list_domains", {
          limit: NAMED_PAGE,
        }).then((read) => read.domains),
      )
    : none;
  const processes = toolOffered(transport, "list_processes")
    ? once(() =>
        call<ToolResults["list_processes"]>("list_processes", {
          limit: NAMED_PAGE,
        }).then((read) => read.processes),
      )
    : none;
  const open = (hit: { status: string }) => !CLOSED.has(hit.status);
  return (query, { withContacts }) =>
    Promise.all([
      // An Area or Process list that cannot be read leaves those kinds out; the search itself still answers.
      domains().catch(none),
      processes().catch(none),
      call<ToolResults["search"]>("search", {
        query,
        kinds: withContacts
          ? ["project", "contact", "task"]
          : ["project", "task"],
        limit: LINK_HITS,
      }),
    ]).then(([areas, procs, read]) => {
      const contacts = withContacts ? (read.contacts?.hits ?? []) : [];
      const items = [
        ...matching("domain", areas, query),
        ...(read.projects?.hits ?? [])
          .filter(open)
          .map((hit) => hitOf("project", hit.id, hit.title)),
        ...matching("process", procs, query),
        ...contacts.map((hit) => hitOf("contact", hit.id, hit.display_name)),
        ...(read.tasks?.hits ?? [])
          .filter(open)
          .map((hit) => hitOf("task", hit.id, hit.title)),
      ];
      return { items: items.slice(0, LINK_HITS), next_cursor: null };
    });
}
