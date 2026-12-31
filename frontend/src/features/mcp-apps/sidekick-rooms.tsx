/**
 * The rooms of the Sidekick app: every room behind its adapter (room-adapter.tsx), which is all a host needs that draws
 * them all. A host with a few rooms (the browser workspace) takes the adapter alone and makes its own registry.
 */
import { CommunicationsRoom } from "@/features/communications-app/room";
import { ControlRoom } from "@/features/control-app/room";
import { JournalRoom } from "@/features/journal-app/room";
import { LibraryRoom } from "@/features/library-app/room";
import { ShoppingRoom } from "@/features/shopping-app/room";
import { ContactsRoom } from "@/features/work-app/contacts/contacts-room";
import { StartRoom } from "@/features/start-app/room";
import { WorkRoom } from "@/features/work-app/room";
import { adapt } from "@/features/mcp-apps/room-adapter";
import type { RoomRegistry } from "@/features/mcp-apps/sidekick-shell";

export {
  entryOfTarget,
  idInData,
  initialFor,
  RoomAdapter,
  RoomHostContext,
  type RoomHost,
} from "@/features/mcp-apps/room-adapter";

/** The rooms, each behind its adapter. */
export const SIDEKICK_ROOMS: RoomRegistry = {
  start: adapt(StartRoom),
  work: adapt(WorkRoom),
  journal: adapt(JournalRoom),
  contacts: adapt(ContactsRoom),
  shopping: adapt(ShoppingRoom),
  communications: adapt(CommunicationsRoom),
  library: adapt(LibraryRoom),
  control: adapt(ControlRoom),
};
