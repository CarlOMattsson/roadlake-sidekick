import { HostToolError } from "../mcp-apps/bridge";
import type { RoomTransport } from "../mcp-apps/room-types";
import { toolOffered } from "../mcp-apps/tool-support";
import type {
  LibraryItemResult,
  LibraryList,
  LibraryPageResult,
  LibrarySearch,
  LibraryView,
  ReadingState,
} from "./contract";

/** Rows one read of a list asks for (the server's own most). */
export const LIST_PAGE = 25;

/**
 * What the owner can change on a source with one tap. The `restore_*` times are an Undo's: the times the source had
 * before the tap, sent with the state they belong to, so it keeps its place in Read next.
 */
export type ItemChange = {
  reading_state?: ReadingState;
  read_next?: boolean;
  restore_skimmed_at?: string;
  restore_read_next_at?: string;
};

/** What the + sends: a web address, a pasted text, or both. */
export type Capture = { url?: string; text?: string };

/** One fact kept from a source, as list_review_facts answers it. */
export type SourceFact = { id: string; prompt: string; answer: string };

/**
 * The library's reads and writes, each a tool called through the host's tools/call: no credential and no request of
 * the app's own, and no web address is ever read here (a link is handed to the host). An entry is absent where the
 * host cannot answer its tool, and the room then draws no control for it.
 */
export type LibraryTransport = {
  list: (
    view: LibraryView,
    options?: { topicId?: string; cursor?: string },
  ) => Promise<LibraryList>;
  search: (query: string) => Promise<LibrarySearch>;
  /** The source with its text from `offset` on. */
  item: (id: string, offset?: number) => Promise<LibraryItemResult>;
  page: (id: string) => Promise<LibraryPageResult>;
  update: (
    id: string,
    version: number,
    changes: ItemChange,
    key: string,
  ) => Promise<LibraryItemResult>;
  /** Turns the library on for the owner. */
  enable?: (key: string) => Promise<unknown>;
  /** The saved source, or undefined when the phone kept the capture to send when there is a network. */
  capture?: (
    capture: Capture,
    key: string,
  ) => Promise<LibraryItemResult | undefined>;
  facts?: (itemId: string) => Promise<SourceFact[]>;
  trashFact?: (factId: string, key: string) => Promise<unknown>;
  /** A source to the trash at its version, answering the trash record's version, and back out of it. */
  trash?: {
    move: (id: string, version: number, key: string) => Promise<number>;
    restore: (id: string, trashVersion: number, key: string) => Promise<void>;
  };
};

export function createLibraryTransport(
  transport: RoomTransport,
): LibraryTransport {
  const { call } = transport;
  const offered = (name: string) => toolOffered(transport, name);
  return {
    list: (view, options = {}) =>
      call<LibraryList>("list_library", {
        view,
        limit: LIST_PAGE,
        ...(options.topicId ? { topic_id: options.topicId } : {}),
        ...(options.cursor ? { cursor: options.cursor } : {}),
      }),
    search: (query) => call<LibrarySearch>("search_library", { query }),
    item: (id, offset) =>
      call<LibraryItemResult>("get_library_item", {
        item_id: id,
        include_body: true,
        ...(offset ? { body_offset: offset } : {}),
      }),
    page: (id) => call<LibraryPageResult>("get_library_page", { page_id: id }),
    update: (id, version, changes, key) =>
      call<LibraryItemResult>("update_library_item", {
        item_id: id,
        expected_version: version,
        changes,
        idempotency_key: key,
      }),
    ...(offered("update_library_settings")
      ? {
          enable: (key: string) =>
            call("update_library_settings", {
              enabled: true,
              idempotency_key: key,
            }),
        }
      : {}),
    ...(offered("capture_to_library")
      ? {
          capture: (capture: Capture, key: string) =>
            call<LibraryItemResult | { capture: { id: string } }>(
              "capture_to_library",
              { ...capture, idempotency_key: key },
            ).then((result) => ("item" in result ? result : undefined)),
        }
      : {}),
    ...(offered("list_review_facts")
      ? {
          facts: (itemId: string) =>
            call<{ facts: SourceFact[] }>("list_review_facts", {
              item_id: itemId,
            }).then((result) => result.facts),
        }
      : {}),
    ...(offered("trash_review_fact")
      ? {
          trashFact: (factId: string, key: string) =>
            call("trash_review_fact", {
              fact_id: factId,
              idempotency_key: key,
            }),
        }
      : {}),
    ...(offered("move_to_trash") && offered("restore_from_trash")
      ? {
          trash: {
            move: (id: string, version: number, key: string) =>
              call<{ version: number }>("move_to_trash", {
                kind: "library_item",
                record_id: id,
                version,
                idempotency_key: key,
              }).then((result) => result.version),
            restore: async (id: string, trashVersion: number, key: string) => {
              await call("restore_from_trash", {
                kind: "library_item",
                record_id: id,
                version: trashVersion,
                idempotency_key: key,
              });
            },
          },
        }
      : {}),
  };
}

/** The owner has the library switched off: the tools answer this instead of an empty list. */
export function isLibraryOff(error: unknown): boolean {
  return error instanceof HostToolError && error.code === "library_off";
}

/** A write against a version someone else has moved on from: read again and let the owner choose. */
export function isStale(error: unknown): boolean {
  return error instanceof HostToolError && error.code === "conflict";
}

const WEB_ADDRESS = /^https?:\/\/\S+$/i;

/**
 * What the pasted text is: one web address alone, an address on its first line with a text under it, or a text. The
 * text goes to the server as it came; nothing here reads the address.
 */
export function captureOf(pasted: string): Capture | undefined {
  const text = pasted.trim();
  if (text === "") return undefined;
  if (WEB_ADDRESS.test(text)) return { url: text };
  const [first = "", ...rest] = text.split("\n");
  const body = rest.join("\n").trim();
  if (WEB_ADDRESS.test(first.trim()) && body !== "")
    return { url: first.trim(), text: body };
  return { text };
}
