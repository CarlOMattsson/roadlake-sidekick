import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { keyFor } from "../mcp-apps/idempotency";
import { onEnterKey, preventSubmit } from "../mcp-apps/ui/enter-key";
import { PhotoIcon } from "../mcp-apps/ui/icons";
import { PhotoGrid } from "../mcp-apps/ui/photos";
import type { JournalLabels } from "./labels";
import { CAPTION_MAX, tileOf, usePhotoLayer } from "./photo-layer";
import { shrinkPhoto, type ShrunkPhoto } from "./photo-shrink";
import {
  dropPhoto,
  sendPhoto,
  sentPhotos,
  watchUploads,
  type PhotoTransport,
} from "./photo-transport";
import { dataUrl, useThumbnails } from "./use-thumbnails";
import "./journal.css";
import "./day-photos.css";

/** What the add row holds before the photo is sent; a sent one is kept in photo-transport.ts. */
type Choice =
  | { phase: "preparing" }
  | { phase: "ready"; photo: ShrunkPhoto }
  | { phase: "unreadable" };

/** The add row: choose a file, see it prepared, give it a caption, add it. Absent without the host's photo tools. */
function AddPhoto({
  transport,
  labels: t,
  journalDate,
  onAdded,
}: {
  transport: PhotoTransport;
  labels: JournalLabels;
  journalDate: string;
  onAdded: () => void;
}) {
  const [choice, setChoice] = useState<Choice>();
  const [typed, setCaption] = useState<string>();
  const [, redraw] = useState<object>();
  const held = sentPhotos.get(journalDate);
  const adding = held ?? choice;
  const caption = typed ?? held?.caption ?? "";
  const chooser = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const captionId = useId();
  const hintId = useId();
  // Drawn again at every upload change; the day is read again when its photo arrives, also one sent before it was left.
  useEffect(
    () =>
      watchUploads((addedDate) => {
        redraw({});
        if (addedDate === journalDate) onAdded();
      }),
    [journalDate, onAdded],
  );
  const add = transport.addDayPhoto;
  if (!add) return null;

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // The same file can be chosen again afterwards.
    event.target.value = "";
    if (!file) return;
    setChoice({ phase: "preparing" });
    setCaption(undefined);
    shrinkPhoto(file, transport.maxPhotoBytes?.()).then(
      (photo) => setChoice({ phase: "ready", photo }),
      // A file that is no picture, or too large to shrink, is told so; the cause is never kept.
      () => setChoice({ phase: "unreadable" }),
    );
  }

  function close() {
    setChoice(undefined);
    dropPhoto(journalDate);
    // The focus returns to where the choice began.
    requestAnimationFrame(() => addButton.current?.focus());
  }

  function save(photo: ShrunkPhoto) {
    if (!add) return;
    const altText = caption.trim() || undefined;
    const signature = [
      journalDate,
      altText ?? "",
      photo.photo.length,
      photo.photo.slice(0, 48),
      photo.photo.slice(-48),
    ].join("|");
    const key = keyFor(held?.key, signature);
    setChoice(undefined);
    sendPhoto(journalDate, { phase: "saving", photo, caption, key }, (id) =>
      add(
        {
          journalDate,
          photo: photo.photo,
          thumbnail: photo.thumbnail,
          altText,
        },
        id,
      ),
    );
  }

  const photo = adding && "photo" in adding ? adding.photo : undefined;
  const busy = adding?.phase === "preparing" || adding?.phase === "saving";
  return (
    <div className="journal-photos-add">
      <input
        ref={chooser}
        type="file"
        accept="image/*"
        hidden
        tabIndex={-1}
        onChange={choose}
      />
      {adding === undefined && (
        <button
          ref={addButton}
          type="button"
          className="sk-btn--quiet journal-photos-add-button"
          onClick={() => chooser.current?.click()}
        >
          {/* A photo glyph, not a second +: the + in the head writes an entry. */}
          <PhotoIcon />
          <span>{t.photosAdd}</span>
        </button>
      )}
      {adding?.phase === "preparing" && (
        <p role="status" className="journal-muted">
          {t.photosPreparing}
        </p>
      )}
      {adding?.phase === "unreadable" && (
        <div role="alert" className="journal-photos-problem">
          <p>{t.photosUnreadable}</p>
          <button type="button" className="sk-btn--quiet" onClick={close}>
            {t.photosCancel}
          </button>
        </div>
      )}
      {photo && (
        <form className="journal-photos-form" onSubmit={preventSubmit}>
          <img
            className="journal-photos-preview"
            src={dataUrl(photo.mediaType, photo.thumbnail)}
            alt=""
          />
          <label htmlFor={captionId}>{t.photosCaption}</label>
          <input
            id={captionId}
            type="text"
            maxLength={CAPTION_MAX}
            aria-describedby={hintId}
            value={caption}
            disabled={busy}
            onChange={(event) => setCaption(event.target.value)}
            onKeyDown={(event) =>
              onEnterKey(event, () => {
                if (!busy) save(photo);
              })
            }
          />
          <p id={hintId} className="journal-photos-hint">
            {t.photosCaptionHint}
          </p>
          {adding?.phase === "saving" && (
            <p role="status" className="journal-muted">
              {t.photosSaving}
            </p>
          )}
          {adding?.phase === "failed" && (
            <p role="alert" className="journal-photos-problem">
              {t.photosFailed}
            </p>
          )}
          <div className="journal-actions">
            <button
              type="button"
              className="sk-btn--primary"
              disabled={busy}
              onClick={() => save(photo)}
            >
              {adding?.phase === "failed" ? t.photosRetry : t.photosSave}
            </button>
            <button
              type="button"
              className="sk-btn--quiet"
              disabled={busy}
              onClick={close}
            >
              {t.photosCancel}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

type DayPhotosInput = {
  transport: PhotoTransport;
  labels: JournalLabels;
  journalDate: string;
  /** The ids of the photos on the day (`day_attachments.ids`); none from an older server. */
  ids: readonly string[];
  /** The viewer's arrow keys and Esc work in fullscreen only. */
  fullscreen: boolean;
  /** A photo was added: the view reads the day again and confirms. */
  onAdded: () => void;
  /** A photo was removed or taken back: the view reads the day again. */
  onChanged: () => void;
};

/**
 * The day's photos: the block under the day's summary (the tiles and the add row), and the viewer, which the day
 * view puts in place of the day while a photo is open. Both are null where the host has no photo tools. `present` says
 * that the block holds more than the add row.
 */
export function useDayPhotos({
  transport,
  labels: t,
  journalDate,
  ids,
  fullscreen,
  onAdded,
  onChanged,
}: DayPhotosInput): {
  block: ReactNode;
  viewer: ReactNode;
  present: boolean;
} {
  const offered = transport.addDayPhoto !== undefined;
  const thumbnails = useThumbnails(offered ? transport.readPhoto : undefined);
  const layer = usePhotoLayer({
    transport,
    labels: t,
    thumbnails,
    idsOf: () => ids,
    fullscreen,
    onChanged,
  });
  const shown = layer.visible(journalDate);
  const { want } = thumbnails;
  const key = shown.join(",");
  useEffect(() => {
    if (key) want(key.split(","));
  }, [want, key]);
  if (!offered) return { block: null, viewer: null, present: false };

  const missing = thumbnails.failed.filter((id) => shown.includes(id));
  const notice = layer.notice(journalDate);
  const block = (
    <section className="journal-photos">
      {notice}
      <PhotoGrid
        photos={shown.map((id) =>
          tileOf(id, journalDate, thumbnails.photos.get(id)),
        )}
        locale={t.dateLocale}
        layout="fill"
        onOpen={(id) => layer.openPhoto(journalDate, id)}
      />
      {missing.length > 0 && (
        <p role="status" className="journal-muted">
          {t.photosLoadFailed}{" "}
          <button
            type="button"
            className="sk-more"
            onClick={() => thumbnails.retry(missing)}
          >
            {t.photosRetry}
          </button>
        </p>
      )}
      <AddPhoto
        // What was chosen for one day is never offered on another.
        key={journalDate}
        transport={transport}
        labels={t}
        journalDate={journalDate}
        onAdded={onAdded}
      />
    </section>
  );
  return {
    block,
    viewer: layer.viewer,
    present: shown.length > 0 || notice !== null,
  };
}
