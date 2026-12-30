import { useCallback, useRef, useState } from "react";
import type { JournalPhotoRecord, PhotoTransport } from "./photo-transport";

/** A photo's record with its thumbnail as a `data:` URL. */
export type Thumbnail = { record: JournalPhotoRecord; src: string };

export const dataUrl = (mediaType: string, base64: string) =>
  `data:${mediaType};base64,${base64}`;

/**
 * The thumbnails a view has asked for, each read once. `want` reads those not asked for yet, so a view can ask as
 * its photos come into sight; a failed one stays without a picture until `retry`. `refresh` reads one again after
 * another client changed it, and `put` takes the record a write answered with.
 */
export function useThumbnails(read: PhotoTransport["readPhoto"]) {
  const [photos, setPhotos] = useState<ReadonlyMap<string, Thumbnail>>(
    () => new Map(),
  );
  const [failed, setFailed] = useState<readonly string[]>([]);
  const asked = useRef(new Set<string>());

  const refresh = useCallback(
    (id: string) => {
      void read?.(id, "thumb").then(
        ({ photo, data }) =>
          setPhotos((now) =>
            new Map(now).set(id, {
              record: photo,
              src: dataUrl(photo.media_type, data),
            }),
          ),
        () => setFailed((now) => (now.includes(id) ? now : [...now, id])),
      );
    },
    [read],
  );
  const want = useCallback(
    (ids: readonly string[]) => {
      for (const id of ids) {
        if (!read || asked.current.has(id)) continue;
        asked.current.add(id);
        refresh(id);
      }
    },
    [read, refresh],
  );
  function retry(ids: readonly string[]) {
    setFailed((now) => now.filter((id) => !ids.includes(id)));
    ids.forEach(refresh);
  }
  const put = useCallback((record: JournalPhotoRecord) => {
    setPhotos((now) => {
      const held = now.get(record.id);
      return held ? new Map(now).set(record.id, { ...held, record }) : now;
    });
  }, []);
  return { photos, failed, want, retry, refresh, put };
}

export type Thumbnails = ReturnType<typeof useThumbnails>;
