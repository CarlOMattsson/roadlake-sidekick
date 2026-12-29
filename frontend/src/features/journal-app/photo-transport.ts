/**
 * The Journal room's photo calls (ADR-014): adding a photo to a day and reading one back as thumbnail or as the full
 * file. Both tools are app-only and answer the app with base64; the phone answers them with its own routes. Offered
 * only where the host answers them; the transport leaves them out otherwise, and the day shows no photo block.
 */
import type {
  JournalPhotoRecord,
  ToolResults,
} from "../../lib/mcp/tool-results.generated";
import type { PendingKey } from "../mcp-apps/idempotency";
import type { RoomTransport } from "../mcp-apps/room-types";
import type { ShrunkPhoto } from "./photo-shrink";

export type { JournalPhotoRecord };

/** The photo and thumbnail the client made (photo-shrink.ts) and the words the owner gave, for one day. */
export type PhotoUpload = {
  journalDate: string;
  /** Base64 of the shrunk JPEG. */
  photo: string;
  thumbnail: string;
  altText?: string;
};

export type PhotoFile = {
  photo: JournalPhotoRecord;
  /** Base64 of the thumbnail or of the file, no `data:` prefix. */
  data: string;
};

/**
 * One tool call carries the photo and its thumbnail as base64, and the server reads at most 1 MiB of it: 600 KiB of
 * photo and at most 128 KiB of thumbnail make about 970 KiB of base64.
 */
export const TOOL_CALL_PHOTO_BYTES = 600 * 1024;

/** What a day read carries of its photos: the ids of those on the day itself; an older server sends none. */
export type DayPhotoIds = {
  day_attachments?: ToolResults["get_journal_day"]["day_attachments"];
};

/*
 * The photos that have been sent and that the server has not taken: running and failed uploads, one per day. They live
 * in the page's memory, so they outlive the Journal view being left, but not the page. They are not kept on the phone:
 * a photo is larger than its outbox and its kept texts take.
 */

export type SentPhoto = {
  phase: "saving" | "failed";
  photo: ShrunkPhoto;
  caption: string;
  key: NonNullable<PendingKey>;
};

/** By the day; read directly, written through the functions below. */
export const sentPhotos = new Map<string, SentPhoto>();
const listeners = new Set<(addedDate?: string) => void>();

/** A copy is walked: a listener may subscribe again while it is told. */
function tell(addedDate?: string) {
  for (const listener of [...listeners]) listener(addedDate);
}

/** How many would be lost if the page closed now. */
export const unsentPhotoCount = () => sentPhotos.size;

/** Calls `listener` at every change; with the day's date when its photo reached the server. */
export function watchUploads(listener: (addedDate?: string) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function sendPhoto(
  date: string,
  upload: SentPhoto,
  send: (idempotencyKey: string) => Promise<unknown>,
) {
  sentPhotos.set(date, upload);
  tell();
  const settle = (arrived: boolean) => {
    // An answer for an upload that was dropped or forgotten meanwhile changes nothing.
    if (sentPhotos.get(date) !== upload) return;
    if (arrived) sentPhotos.delete(date);
    else sentPhotos.set(date, { ...upload, phase: "failed" });
    tell(arrived ? date : undefined);
  };
  send(upload.key.key).then(
    () => settle(true),
    () => settle(false),
  );
}

export function dropPhoto(date: string) {
  sentPhotos.delete(date);
  tell();
}

/** The pairing ended: nothing chosen under it is sent to another server. */
export function forgetPhotoUploads() {
  sentPhotos.clear();
  tell();
}

export type PhotoTransport = {
  /** The most bytes of photo this host takes in one call; the day shrinks the picture to it. */
  maxPhotoBytes?: () => number;
  /** Adds a photo to a day (add_journal_photo). Absent: the day offers no photos. */
  addDayPhoto?: (
    input: PhotoUpload,
    idempotencyKey: string,
  ) => Promise<{ photo: JournalPhotoRecord }>;
  /** One photo's thumbnail or full file (get_journal_photo). */
  readPhoto?: (id: string, size: "thumb" | "photo") => Promise<PhotoFile>;
};

/** The photo calls over the host's tools/call, or nothing when the host does not answer both of them. */
export function createPhotoTransport(
  call: RoomTransport["call"],
  enabled: boolean,
): PhotoTransport {
  if (!enabled) return {};
  return {
    maxPhotoBytes: () => TOOL_CALL_PHOTO_BYTES,
    addDayPhoto: (input, idempotencyKey) =>
      call<ToolResults["add_journal_photo"]>("add_journal_photo", {
        journal_date: input.journalDate,
        photo: input.photo,
        thumbnail: input.thumbnail,
        ...(input.altText ? { alt_text: input.altText } : {}),
        idempotency_key: idempotencyKey,
      }),
    readPhoto: (id, size) =>
      call<ToolResults["get_journal_photo"]>("get_journal_photo", {
        photo_id: id,
        size,
      }).then(({ photo, data }) => ({ photo, data })),
  };
}
