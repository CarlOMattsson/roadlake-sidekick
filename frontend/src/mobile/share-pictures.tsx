/**
 * The share sheet for pictures another app shared to Sidekick: a preview of each, and one button that adds them to
 * today's journal through the same call as the journal's own "Add photo" (add_journal_photo). Each picture is read from
 * the phone one at a time and shrunk here, which also leaves its metadata behind, before anything is sent. Nothing is
 * sent before the button is pressed and nothing is queued: a failed picture is sent again with its own key, so a lost
 * answer never adds it twice. A picture the server refuses for good is passed over, so it does not hold back the rest,
 * and a full day ends the run; both are said. No bytes or names are logged.
 */
import { useEffect, useRef, useState } from "react";

import {
  shrinkPhoto,
  type ShrunkPhoto,
} from "@/features/journal-app/photo-shrink";
import {
  createPhotoTransport,
  TOOL_CALL_PHOTO_BYTES,
} from "@/features/journal-app/photo-transport";
import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { ownerToday } from "@/features/mcp-apps/app-timezone";
import { roomEnabled } from "@/features/mcp-apps/enabled-rooms";
import { keyFor } from "@/features/mcp-apps/idempotency";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { toolOffered } from "@/features/mcp-apps/tool-support";
import { Button } from "@/features/mcp-apps/ui/button";
import { KeyScope } from "@/features/mcp-apps/ui/key-scope";
import { AppFrame } from "@/features/mcp-apps/ui/layout";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import { useMounted } from "@/features/mcp-apps/ui/use-mounted";
import { writeFailure } from "@/lib/mcp/errors";
import { shareLabelsFor } from "./share-labels";
import {
  nativeErrorCode,
  type SharedPictures,
  type SidekickNativePlugin,
} from "./sidekick-native";
import "./share-sheet.css";

type Picture = { photo: ShrunkPhoto; key: string };

/** The pictures read so far; `unreadable` and `tooLarge` count those that could not be used. */
type Prepared = {
  ready: Picture[];
  unreadable: number;
  tooLarge: number;
  done: boolean;
};

/** How far the adding has come: `next` is the first not yet dealt with, `refused` were passed over. */
type Progress = { next: number; refused: number; full: boolean };

function blobOf(base64: string): Blob {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at += 1) bytes[at] = text.charCodeAt(at);
  return new Blob([bytes]);
}

export type SharePicturesProps = {
  transport: RoomTransport;
  native: Pick<SidekickNativePlugin, "readSharedPicture">;
  pictures: SharedPictures;
  locale: AppLocale;
  /** Cancel, Done after saving, and system Back. */
  onClose: () => void;
  /** Adding started (true) or ended (false). */
  onSaving?: (saving: boolean) => void;
};

export function SharePictures({
  transport,
  native,
  pictures,
  locale,
  onClose,
  onSaving,
}: SharePicturesProps) {
  const labels = shareLabelsFor(locale);
  const root = useRef<HTMLDivElement>(null);
  const mounted = useMounted();
  const offered =
    roomEnabled("journal") && toolOffered(transport, "add_journal_photo");
  const [prepared, setPrepared] = useState<Prepared>({
    ready: [],
    unreadable: 0,
    tooLarge: 0,
    done: false,
  });
  const [progress, setProgress] = useState<Progress>({
    next: 0,
    refused: 0,
    full: false,
  });
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown } | undefined>();
  // The day is the one of the first press: a retry past midnight adds to the same day.
  const day = useRef<string | undefined>(undefined);

  useEffect(() => {
    root.current?.focus();
  }, []);
  // A sheet that goes while it saves (the phone was unpaired) leaves nothing marked as saving.
  useEffect(() => () => onSaving?.(false), [onSaving]);

  useEffect(() => {
    if (!offered) return;
    let live = true;
    async function prepare() {
      const ready: Picture[] = [];
      let unreadable = 0;
      let tooLarge = 0;
      for (let index = 0; index < pictures.count && live; index += 1) {
        try {
          const { data } = await native.readSharedPicture({
            id: pictures.id,
            index,
          });
          const photo = await shrinkPhoto(blobOf(data), TOOL_CALL_PHOTO_BYTES);
          ready.push({ photo, key: keyFor(undefined, "picture").key });
        } catch (error) {
          if (nativeErrorCode(error) === "too_large") tooLarge += 1;
          else unreadable += 1;
        }
        if (live)
          setPrepared({
            ready: [...ready],
            unreadable,
            tooLarge,
            done: index + 1 === pictures.count,
          });
      }
    }
    void prepare();
    return () => {
      live = false;
    };
  }, [native, pictures, offered]);

  const total = prepared.ready.length;
  const { next, refused, full } = progress;
  const added = next - refused;
  const finished = prepared.done && total > 0 && (next === total || full);

  async function add() {
    const { addDayPhoto } = createPhotoTransport(transport.call, {
      photos: true,
      caption: false,
      remove: false,
    });
    if (!addDayPhoto) return;
    const journalDate = (day.current ??= ownerToday());
    setFailure(undefined);
    setSaving(true);
    onSaving?.(true);
    let passed = refused;
    // From the first that is not yet dealt with.
    for (let at = next; at < total && mounted.current; at += 1) {
      const { photo, key } = prepared.ready[at]!;
      try {
        await addDayPhoto(
          { journalDate, photo: photo.photo, thumbnail: photo.thumbnail },
          key,
        );
      } catch (cause) {
        if (!mounted.current) return;
        const how = writeFailure(cause);
        // A conflict on a new photo: the day holds as many as it can, so the rest are refused too.
        if (how === "conflict") {
          setProgress({ next: at, refused: passed, full: true });
          break;
        }
        // Anything but a refusal of this very picture may pass another time: stop here and offer to try again.
        if (how !== "invalid") {
          setFailure({ cause });
          break;
        }
        passed += 1;
      }
      if (!mounted.current) return;
      setProgress({ next: at + 1, refused: passed, full: false });
    }
    setSaving(false);
    onSaving?.(false);
  }

  return (
    <AppFrame mode="full">
      <KeyScope
        ref={root}
        role="region"
        className="mobile-share"
        aria-label={labels.title}
        tabIndex={-1}
        lang={locale}
        onEscape={saving ? undefined : onClose}
      >
        <h1 className="mobile-share__title">{labels.title}</h1>
        {!offered ? (
          <p className="mobile-share__saved">{labels.picturesUnavailable}</p>
        ) : finished ? (
          <p role="status" className="mobile-share__saved">
            {labels.picturesAdded(added)}
          </p>
        ) : (
          <p className="mobile-share__saved">
            {labels.picturesIntro(pictures.count)}
          </p>
        )}
        {offered && total > 0 ? (
          <ul className="mobile-share__pictures">
            {prepared.ready.map(({ photo, key }, at) => (
              <li key={key}>
                <img
                  src={`data:image/jpeg;base64,${photo.thumbnail}`}
                  alt={labels.pictureName(at + 1)}
                />
              </li>
            ))}
          </ul>
        ) : null}
        {offered && pictures.left > 0 ? (
          <p className="mobile-share__note">
            {labels.picturesLeft(pictures.left)}
          </p>
        ) : null}
        {offered && prepared.unreadable > 0 ? (
          <p role="status" className="mobile-share__note">
            {labels.picturesUnreadable(prepared.unreadable)}
          </p>
        ) : null}
        {offered && prepared.tooLarge > 0 ? (
          <p role="status" className="mobile-share__note">
            {labels.picturesTooLarge(prepared.tooLarge)}
          </p>
        ) : null}
        {refused > 0 ? (
          <p role="status" className="mobile-share__note">
            {labels.picturesRefused(refused)}
          </p>
        ) : null}
        {full ? (
          <p role="status" className="mobile-share__note">
            {labels.picturesDayFull(total - next)}
          </p>
        ) : null}
        {offered && !prepared.done ? (
          <p role="status" className="mobile-share__note">
            {labels.picturesPreparing}
          </p>
        ) : null}
        {failure ? (
          <ErrorNotice
            locale={locale}
            message={labels.picturesFailed(added, total)}
            cause={failure.cause}
            placement="row"
          />
        ) : null}
        <div className="mobile-share__actions">
          {!offered || finished || (prepared.done && total === 0) ? (
            <Button variant="primary" onClick={onClose}>
              {finished ? labels.done : labels.close}
            </Button>
          ) : (
            <>
              <Button
                variant="primary"
                aria-disabled={saving || !prepared.done || undefined}
                onClick={() => {
                  if (!saving && prepared.done) void add();
                }}
              >
                {saving
                  ? labels.picturesAdding(next + 1, total)
                  : failure
                    ? labels.retry
                    : labels.picturesAdd}
              </Button>
              <Button variant="quiet" disabled={saving} onClick={onClose}>
                {next > 0 || failure ? labels.close : labels.cancel}
              </Button>
            </>
          )}
        </div>
      </KeyScope>
    </AppFrame>
  );
}
