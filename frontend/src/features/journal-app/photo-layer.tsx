/**
 * What the day and the week share about photos: the viewer that takes the view's place while a photo is open, its
 * caption form, and removing a photo with Undo. A removed photo is in the trash, so its file is erased only when the
 * trash is emptied.
 */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { onEnterKey, preventSubmit } from "../mcp-apps/ui/enter-key";
import { onEscapeKey } from "../mcp-apps/ui/key-scope";
import type { Photo } from "../mcp-apps/ui/photos";
import { PhotoViewer } from "../mcp-apps/ui/photo-viewer";
import { ErrorNotice } from "../mcp-apps/ui/states";
import type { JournalLabels } from "./labels";
import {
  dropCaption,
  sendCaption,
  sentCaptions,
  watchUploads,
  type PhotoTransport,
} from "./photo-transport";
import { writeFailure, type WriteFailure } from "./transport";
import { dataUrl, type Thumbnail, type Thumbnails } from "./use-thumbnails";
import "./journal.css";
import "./day-photos.css";

/** The longest caption the server keeps (MAX_ALT_TEXT). */
export const CAPTION_MAX = 500;

/** A photo as the shared tiles and viewer take it: its thumbnail and what the server says about it. */
export function tileOf(
  id: string,
  date: string,
  thumbnail: Thumbnail | undefined,
): Photo {
  if (!thumbnail) return { id, date };
  const { record, src } = thumbnail;
  return {
    id,
    thumb: src,
    alt: record.alt_text ?? undefined,
    date: record.journal_date ?? date,
    width: record.width,
    height: record.height,
    taken_at: record.taken_at ?? undefined,
    location: record.location
      ? {
          lat: record.location.lat,
          lon: record.location.lon,
          name: record.location.name ?? undefined,
        }
      : undefined,
    camera: record.camera ?? undefined,
    orientation: record.orientation ?? undefined,
  };
}

/** The caption field over the viewer's caption: Return or Save keeps it, Escape or Cancel leaves it as it was. */
function CaptionForm({
  labels: t,
  initial,
  busy,
  failure,
  onSave,
  onCancel,
}: {
  labels: JournalLabels;
  initial: string;
  busy: boolean;
  failure: WriteFailure | undefined;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const fieldId = useId();
  const hintId = useId();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  const save = () => {
    if (!busy) onSave(text.trim());
  };
  return (
    <form className="journal-photos-form" onSubmit={preventSubmit}>
      <label htmlFor={fieldId}>{t.photosCaption}</label>
      <input
        ref={field}
        id={fieldId}
        type="text"
        maxLength={CAPTION_MAX}
        aria-describedby={hintId}
        value={text}
        readOnly={busy}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          onEscapeKey(event, onCancel);
          onEnterKey(event, save);
        }}
      />
      <p id={hintId} className="journal-photos-hint">
        {t.photosCaptionHint}
      </p>
      {busy && (
        <p role="status" className="journal-muted">
          {t.photosCaptionSaving}
        </p>
      )}
      {failure && (
        <p role="alert" className="journal-photos-problem">
          {failure === "forbidden"
            ? t.forbiddenWrite
            : failure === "conflict"
              ? t.photosCaptionChanged
              : t.photosCaptionFailed}
        </p>
      )}
      <div className="journal-actions">
        <button
          type="button"
          className="sk-btn--primary"
          disabled={busy}
          onClick={save}
        >
          {t.save}
        </button>
        <button
          type="button"
          className="sk-btn--quiet"
          disabled={busy}
          onClick={onCancel}
        >
          {t.cancel}
        </button>
      </div>
    </form>
  );
}

type Open = { date: string; id: string };
type Removed = { id: string; date: string; version: number };
type Failed = { date: string; how: WriteFailure };

/** A copy of `map` with `id` set, or without it when `value` is absent. */
function withEntry<T>(
  map: ReadonlyMap<string, T>,
  id: string,
  value?: T,
): ReadonlyMap<string, T> {
  const next = new Map(map);
  if (value === undefined) next.delete(id);
  else next.set(id, value);
  return next;
}

export function usePhotoLayer({
  transport,
  labels: t,
  thumbnails,
  idsOf,
  fullscreen,
  onChanged,
}: {
  transport: PhotoTransport;
  labels: JournalLabels;
  thumbnails: Thumbnails;
  /** The ids of the photos on a day, as the day read lists them. */
  idsOf: (date: string) => readonly string[];
  /** The viewer's arrow keys and Esc work in fullscreen only. */
  fullscreen: boolean;
  /** A photo of `date` was removed or taken back: the view reads that day again. */
  onChanged: (date: string) => void;
}) {
  const [open, setOpen] = useState<Open>();
  /** The photo whose caption form the owner opened. */
  const [editing, setEditing] = useState<string>();
  // Every write belongs to its photo: what runs, what failed and what can be undone, by the photo's id.
  const [running, setRunning] = useState<ReadonlySet<string>>(() => new Set());
  const [trashFailed, setTrashFailed] = useState<ReadonlyMap<string, Failed>>(
    () => new Map(),
  );
  const [restoreFailed, setRestoreFailed] = useState<
    ReadonlyMap<string, Failed>
  >(() => new Map());
  // The removals that can be undone, the latest last.
  const [removed, setRemoved] = useState<readonly Removed[]>([]);
  // Removed here and not yet gone from the day that was read.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const keys = useRef(new Map<string, PendingKey>());
  // The open photo as an answer finds it, which may be another than the one the write was made from.
  const shown = useRef<Open>(undefined);
  useLayoutEffect(() => {
    shown.current = open;
  }, [open]);
  // Where the focus goes at the next draw: a day's Undo (the week has one per day), or a photo's tile.
  const focus = useRef<{ undo: string } | { photo: string }>(undefined);
  useEffect(() => {
    const wanted = focus.current;
    if (!wanted) return;
    const node = document.querySelector<HTMLElement>(
      "undo" in wanted
        ? `[data-photo-undo="${wanted.undo}"]`
        : `[data-photo-id="${wanted.photo}"]`,
    );
    node?.focus();
    // The Undo button is waited for: an effect of the draw before it may still be pending when the wish is made.
    // A tile folded into "+n" is never drawn, so its wish ends once the photo is back in the list.
    if (node || ("photo" in wanted && !hidden.has(wanted.photo)))
      focus.current = undefined;
  });

  // Caption saves are kept outside the view (photo-transport.ts): draw them again as they change.
  const [, redraw] = useState({});
  const { put, refresh } = thumbnails;
  useEffect(
    () =>
      watchUploads((_added, caption) => {
        if (caption?.saved) {
          put(caption.saved);
          setEditing((now) => (now === caption.id ? undefined : now));
        }
        // A stale version: the photo is read again, so the next try is made against what it is now.
        if (caption?.failure === "conflict") refresh(caption.id);
        redraw({});
      }),
    [put, refresh],
  );

  const visible = (date: string) => idsOf(date).filter((id) => !hidden.has(id));
  const busy = (id: string) => {
    const caption = sentCaptions.get(id);
    return running.has(id) || (caption !== undefined && !caption.failure);
  };

  function openPhoto(date: string, id: string) {
    setEditing(undefined);
    setOpen({ date, id });
    thumbnails.want(visible(date));
  }

  /** `id` was on screen when the viewer closed, so what it showed there has been seen. */
  function close(id: string) {
    focus.current = { photo: id };
    setEditing(undefined);
    setTrashFailed((now) => withEntry(now, id));
    setOpen(undefined);
  }

  /** One write at a time for a photo; a retry of the same action sends the same key. */
  function write<T>(
    id: string,
    signature: unknown[],
    send: (key: string) => Promise<T>,
    done: (result: T) => void,
    failed: (how: WriteFailure) => void,
  ) {
    if (busy(id)) return;
    const pending = keyFor(keys.current.get(id), JSON.stringify(signature));
    keys.current.set(id, pending);
    setRunning((now) => new Set(now).add(id));
    send(pending.key)
      .then(
        (result) => {
          keys.current.delete(id);
          done(result);
        },
        (error: unknown) => {
          const how = writeFailure(error);
          if (how === "conflict") thumbnails.refresh(id);
          failed(how);
        },
      )
      .finally(() =>
        setRunning((now) => new Set([...now].filter((held) => held !== id))),
      );
  }

  function saveCaption(date: string, id: string, text: string) {
    const record = thumbnails.photos.get(id)?.record;
    const save = transport.setPhotoCaption;
    if (!record || !save || busy(id)) return;
    if (text === (record.alt_text ?? "")) return leaveEditing(id);
    const key = keyFor(
      sentCaptions.get(id)?.key,
      JSON.stringify([id, record.version, text]),
    );
    setEditing(id);
    sendCaption(id, { date, text, key }, (idempotencyKey) =>
      save(id, record.version, text, idempotencyKey),
    );
  }

  /** Cancel and Escape give the typed text up; a save on its way is left to end. */
  function leaveEditing(id: string) {
    const caption = sentCaptions.get(id);
    if (caption && !caption.failure) return;
    setEditing(undefined);
    if (caption) dropCaption(id);
  }

  function remove(date: string, id: string) {
    const record = thumbnails.photos.get(id)?.record;
    const trash = transport.trashPhoto;
    if (!record || !trash) return;
    setTrashFailed((now) => withEntry(now, id));
    write(
      id,
      ["trash", record.version],
      (key) => trash(id, record.version, key),
      ({ version }) => {
        setHidden((now) => new Set(now).add(id));
        setRemoved((now) => [...now, { id, date, version }]);
        dropCaption(id);
        // The viewer closes only if it still shows the photo that went; on another one it stays.
        if (shown.current?.id === id) {
          focus.current = { undo: date };
          setEditing(undefined);
          setOpen(undefined);
        }
        onChanged(date);
      },
      (how) => setTrashFailed((now) => withEntry(now, id, { date, how })),
    );
  }

  function undo({ id, date, version }: Removed) {
    const restore = transport.restorePhoto;
    if (!restore) return;
    setRestoreFailed((now) => withEntry(now, id));
    write(
      id,
      ["restore", version],
      (key) => restore(id, version, key),
      () => {
        setHidden((now) => new Set([...now].filter((held) => held !== id)));
        setRemoved((now) => now.filter((item) => item.id !== id));
        focus.current = { photo: id };
        // The record's version moved with the trash and back.
        thumbnails.refresh(id);
        onChanged(date);
      },
      (how) => setRestoreFailed((now) => withEntry(now, id, { date, how })),
    );
  }

  const trashMessage = (how: WriteFailure) =>
    how === "forbidden" ? t.forbiddenWrite : t.photosRemoveFailed;

  /** A save that failed for a photo that is not on screen: what went wrong, and the way to the photo. */
  function problem(date: string, id: string, message: string): ReactNode {
    return (
      <div key={`${id}:${message}`} className="journal-photos-failed">
        <p role="alert" className="journal-photos-problem">
          {message}
        </p>
        <button
          type="button"
          className="sk-btn--secondary"
          onClick={() => openPhoto(date, id)}
        >
          {t.photosShow}
        </button>
      </div>
    );
  }

  /**
   * The lines under a day's photos: the latest removal with Undo (a failed Undo says so and the same button tries
   * again), and the saves that failed for its photos.
   */
  function notice(date: string): ReactNode {
    const gone = removed.filter((item) => item.date === date);
    const latest = gone.at(-1);
    const undoFailure = latest && restoreFailed.get(latest.id);
    const onDay = new Set(visible(date));
    const problems = [
      ...[...sentCaptions]
        .filter(([id, sent]) => sent.failure && onDay.has(id))
        .map(([id, sent]) =>
          problem(
            date,
            id,
            sent.failure === "forbidden"
              ? t.forbiddenWrite
              : t.photosCaptionFailed,
          ),
        ),
      ...[...trashFailed]
        .filter(([id]) => onDay.has(id))
        .map(([id, failed]) => problem(date, id, trashMessage(failed.how))),
    ];
    if (!latest && !problems.length) return null;
    return (
      <div className="journal-photos-removed">
        {latest && (
          <div className="journal-undo">
            <p role="status">
              {gone.length > 1
                ? t.photosRemovedSeveral(gone.length)
                : t.photosRemoved}
            </p>
            <button
              data-photo-undo={date}
              type="button"
              className="sk-btn--secondary"
              // Not `disabled`: the button keeps the focus while the Undo runs.
              aria-disabled={busy(latest.id) || undefined}
              onClick={() => undo(latest)}
            >
              {t.undo}
            </button>
          </div>
        )}
        {undoFailure && (
          <p role="alert" className="journal-photos-problem">
            {undoFailure.how === "forbidden"
              ? t.forbiddenWrite
              : t.photosRestoreFailed}
          </p>
        )}
        {problems}
      </div>
    );
  }

  const read = transport.readPhoto;
  const ids = open ? visible(open.date) : [];
  const current = open && ids.includes(open.id) ? open.id : ids[0];
  const held = current ? thumbnails.photos.get(current) : undefined;
  const caption = current ? sentCaptions.get(current) : undefined;
  const trashFailure = current ? trashFailed.get(current) : undefined;
  const actions = [
    ...(transport.setPhotoCaption
      ? [
          {
            label: t.photosEditCaption,
            disabled: !held || busy(held.record.id),
            onChoose: (photo: Photo) => setEditing(photo.id),
          },
        ]
      : []),
    ...(transport.trashPhoto && transport.restorePhoto
      ? [
          {
            label: t.photosRemove,
            danger: true,
            disabled: !held || busy(held.record.id),
            onChoose: (photo: Photo) => open && remove(open.date, photo.id),
          },
        ]
      : []),
  ];
  const viewer =
    open && read && current ? (
      <PhotoViewer
        photos={ids.map((id) =>
          tileOf(id, open.date, thumbnails.photos.get(id)),
        )}
        currentId={current}
        onChange={(id) => {
          setEditing(undefined);
          setOpen({ date: open.date, id });
        }}
        onClose={() => close(current)}
        load={(id) =>
          read(id, "photo").then(({ photo, data }) =>
            dataUrl(photo.media_type, data),
          )
        }
        backLabel={t.photosBack}
        locale={t.dateLocale}
        keys={fullscreen}
        actions={actions}
        editor={
          held && (editing === current || caption) ? (
            <CaptionForm
              key={current}
              labels={t}
              initial={caption?.text ?? held.record.alt_text ?? ""}
              busy={caption !== undefined && !caption.failure}
              failure={caption?.failure}
              onSave={(text) => saveCaption(open.date, current, text)}
              onCancel={() => leaveEditing(current)}
            />
          ) : undefined
        }
        notice={
          trashFailure ? (
            <ErrorNotice
              locale={t.dateLocale}
              placement="row"
              message={trashMessage(trashFailure.how)}
              retrying={running.has(current)}
              onRetry={
                trashFailure.how === "forbidden"
                  ? undefined
                  : () => remove(open.date, current)
              }
            />
          ) : undefined
        }
      />
    ) : null;

  return { viewer, visible, openPhoto, notice };
}

export type PhotoLayer = ReturnType<typeof usePhotoLayer>;
