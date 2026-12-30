import { useMemo } from "react";
import { createJournalTransport, type JournalTransport } from "./transport";
import { createMemoryStatusRead } from "./memory-transport";
import { createPhotoTransport } from "./photo-transport";
import {
  createOperationStatusCheck,
  OPERATION_STATUS_TOOL,
} from "../mcp-apps/operation-status";
import { roomEnabled } from "../mcp-apps/enabled-rooms";
import type { RoomTransport } from "../mcp-apps/room-types";
import { toolOffered } from "../mcp-apps/tool-support";

/**
 * What the host can answer, and the journal transport built from it. What the host cannot answer is not
 * offered (the mobile app has no originals, no drafts and no contact room).
 */
export function useRoomCapabilities(host: RoomTransport) {
  const { call, offline } = host;
  const canReadSource = toolOffered(host, "get_journal_source");
  const canListPending = toolOffered(host, "list_pending_journal");
  // A contact name opens the Contact room only where that room is on; otherwise it stays plain text.
  const contactsOn = roomEnabled("contacts");
  const canOpenContact = contactsOn && toolOffered(host, "get_contact_context");
  // A project name opens the Work room, where that room is on and the host reads a project.
  const canOpenProject =
    roomEnabled("work") && toolOffered(host, "get_project");
  // Changing a link needs rights a mobile Journal device does not hold, so the unlink is not offered there.
  const canChangeLinks = toolOffered(host, "update_journal_entry", {
    remove_contact_ids: [],
  });
  // Deleting an entry moves it to the trash and Undo restores it, so both tools must be there.
  const canTrash =
    toolOffered(host, "move_to_trash", { kind: "journal_entry" }) &&
    toolOffered(host, "restore_from_trash", { kind: "journal_entry" });
  // A linked Task shows by its title where it can be read and opened: get_task offered and the Work room on.
  // A matter in «Kommunikation» opens the Communications room, where that room is on and the host reads a matter.
  const canOpenMatter =
    roomEnabled("communications") &&
    toolOffered(host, "get_communication_item");
  const canReadTasks = roomEnabled("work") && toolOffered(host, "get_task");
  // Tags: the vocabulary needs list_tags; the filter also needs the tagged read; editing needs the tags write. The phone
  // answers none of them (its routes take no tags), so the room shows no filter and no tag editing there.
  const canListTags = toolOffered(host, "list_tags");
  const canFilterTags =
    canListTags && toolOffered(host, "list_journal_entries", { tags: [] });
  const canWriteTags = toolOffered(host, "update_journal_entry", { tags: [] });
  // Keeping an entry out of Claude's memory needs the tool.
  const canExcludeFromMemory = toolOffered(host, "exclude_from_memory");
  // The entry's information names the memory's settings where the host reads them.
  const canReadMemoryStatus = toolOffered(host, "get_memory_status");
  // A day carries photos where the host both adds and reads them (the app-only photo tools).
  const canPhotos =
    toolOffered(host, "add_journal_photo") &&
    toolOffered(host, "get_journal_photo");
  // Changing and removing are their own calls; a removal is offered only with its Undo.
  const canCaption = toolOffered(host, "update_journal_photo");
  const canRemovePhoto =
    toolOffered(host, "trash_journal_photo") &&
    toolOffered(host, "restore_journal_photo");
  // A save without an answer is asked about by its key where the host answers get_operation_status.
  const canCheckWrites = toolOffered(host, OPERATION_STATUS_TOOL);
  // The phone's outbox rides along on the transport, where the host has one.
  const transport = useMemo<JournalTransport>(
    () => ({
      ...(offline ? { offline } : {}),
      ...createJournalTransport(
        call,
        canReadSource,
        canChangeLinks,
        canTrash,
        canReadTasks,
        {
          vocabulary: canListTags,
          filter: canFilterTags,
          write: canWriteTags,
        },
        canExcludeFromMemory,
      ),
      ...createMemoryStatusRead(call, canReadMemoryStatus),
      ...createPhotoTransport(call, {
        photos: canPhotos,
        caption: canCaption,
        remove: canRemovePhoto,
      }),
      ...writeStatusOf(call, canCheckWrites),
    }),
    [
      call,
      canReadSource,
      canChangeLinks,
      canTrash,
      canReadTasks,
      canListTags,
      canFilterTags,
      canWriteTags,
      canExcludeFromMemory,
      canReadMemoryStatus,
      canPhotos,
      canCaption,
      canRemovePhoto,
      canCheckWrites,
      offline,
    ],
  );
  return {
    transport,
    canListPending,
    contactsOn,
    canOpenContact,
    canOpenProject,
    canOpenMatter,
  };
}

/** The question whether a new entry's write was recorded, or nothing where the host does not answer it. */
function writeStatusOf(
  call: RoomTransport["call"],
  enabled: boolean,
): Pick<JournalTransport, "writeStatus"> {
  const check = createOperationStatusCheck(call, enabled);
  return check
    ? { writeStatus: (key) => check(key, "write_journal_entry") }
    : {};
}
