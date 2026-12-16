import { ROOM_IDS, type RoomId } from "./router";

/**
 * The rooms that are off until the instance names them (backend `OPT_IN_ROOMS`, sidekick/shared/rooms.py). The backend
 * always declares its rooms, so a document without the declaration shows every room but these.
 */
export const OPT_IN_ROOM_IDS: readonly RoomId[] = ["communications", "library"];

/**
 * The rooms this instance shows. It is a Sidekick setting, SIDEKICK_ENABLED_ROOMS, which the backend writes
 * into the app document as `<meta name="sidekick-rooms" content="work,journal">`. A room that is off has no tools
 * on the server, so the app leaves it out of its navigation and draws no link to it. Its data is kept.
 * Every room but the opt-in ones (OPT_IN_ROOM_IDS) when the meta is missing (a host that does not declare it, or an
 * older server on the phone) and "work" always, since an instance cannot do without it. Read at call time, like
 * `appLocale`.
 */
export function enabledRooms(doc: Document = document): readonly RoomId[] {
  const declared = doc.querySelector<HTMLMetaElement>(
    `meta[name="${ROOMS_META}"]`,
  )?.content;
  if (declared === undefined)
    return ROOM_IDS.filter((room) => !OPT_IN_ROOM_IDS.includes(room));
  const named = declared.split(",").map((name) => name.trim());
  return ROOM_IDS.filter((room) => room === "work" || named.includes(room));
}

/**
 * Declares the rooms in the document, as the backend does in the app document. The phone has no such document, so it
 * writes the same meta from the server's `enabled_rooms` and every `roomEnabled` reads it. `undefined` (the server did
 * not say) removes the meta: every room.
 *
 * `named` is what the server itself lists, when that is more than the rooms the host draws: the phone has no screen for
 * Control or Communications, so it leaves them out of `rooms` (no strip cell, picker row or link) but keeps their names
 * in `named`, which `roomNamed` reads (the share sheet asks for the Library). It defaults to `rooms`.
 */
export function declareEnabledRooms(
  rooms: readonly string[] | undefined,
  doc: Document = document,
  named: readonly string[] | undefined = rooms,
): void {
  writeMeta(doc, ROOMS_META, rooms);
  writeMeta(doc, NAMED_META, named);
}

const ROOMS_META = "sidekick-rooms";
const NAMED_META = "sidekick-rooms-named";

function writeMeta(
  doc: Document,
  name: string,
  rooms: readonly string[] | undefined,
): void {
  let meta = doc.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (rooms === undefined) {
    meta?.remove();
    return;
  }
  if (!meta) {
    meta = doc.createElement("meta");
    meta.name = name;
    doc.head.append(meta);
  }
  meta.content = rooms.join(",");
}

/**
 * Whether the server names `name` among its rooms, whether or not the host draws it (the share sheet asks for the
 * Library this way). `enabledRooms` leaves a room the host does not serve out, so no
 * strip cell, picker row or link can lead to it; this reads the server's own list. A declaration that is missing (the
 * server did not say, an older server) names nothing: a server that does not know the room has no route for it.
 */
export function roomNamed(name: string, doc: Document = document): boolean {
  const declared = doc.querySelector<HTMLMetaElement>(
    `meta[name="${NAMED_META}"]`,
  )?.content;
  return (
    declared !== undefined &&
    declared.split(",").some((room) => room.trim() === name)
  );
}

/** Whether `room` is on. A cross link, a menu entry or a chip that leads to a room that is off is not drawn. */
export function roomEnabled(room: RoomId, doc: Document = document): boolean {
  return enabledRooms(doc).includes(room);
}
