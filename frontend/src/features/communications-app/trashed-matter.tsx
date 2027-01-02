/**
 * The matter in the trash (item-pane.tsx): the line with Ångra, and for a matter another device threw away while the
 * owner was writing, the trash lookup for the record Ångra restores and the text that was written.
 */
import { useEffect, useId } from "react";

import { appLocale } from "../mcp-apps/app-locale";
import { roomEnabled } from "../mcp-apps/enabled-rooms";
import { controlEntry } from "../mcp-apps/ui/control-entry";
import { ErrorNotice } from "../mcp-apps/ui/states";

import type { CommunicationsLabels } from "./labels";

/** What the owner has written of the reply and not saved. */
export type UnsavedDraft = {
  reply?: string | undefined;
  recipients?: string | undefined;
  subject?: string | undefined;
};

/** What the owner has written about the matter and not saved. */
export type Unsaved = UnsavedDraft & {
  title?: string | undefined;
  note?: string | undefined;
};

export function hasUnsaved(unsaved: Unsaved): boolean {
  return Object.values(unsaved).some(Boolean);
}

/**
 * Looks the matter up in the trash once `wanted`, and hands `found` the trash record's version. A matter that is not
 * there, or a trash that cannot be read, changes nothing: the matter then stands as no longer here.
 */
export function useFindTrashed(
  find: ((id: string) => Promise<number | undefined>) | undefined,
  id: string,
  wanted: boolean,
  found: (version: number) => void,
) {
  useEffect(() => {
    if (!wanted || !find) return;
    let live = true;
    find(id).then(
      (version) => {
        if (live && version !== undefined) found(version);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [find, id, wanted, found]);
}

/** The unsaved text as read-only fields, so it can be read and copied while the matter is away. */
export function KeptText({
  unsaved,
  labels,
}: {
  unsaved: Unsaved;
  labels: CommunicationsLabels;
}) {
  const id = useId();
  const m = labels.matterView;
  if (!hasUnsaved(unsaved)) return null;
  const fields = [
    { key: "title", label: m.keptTitle, text: unsaved.title },
    { key: "note", label: m.keptNote, text: unsaved.note },
    { key: "recipients", label: m.keptRecipients, text: unsaved.recipients },
    { key: "subject", label: m.keptSubject, text: unsaved.subject },
    { key: "reply", label: m.keptReply, text: unsaved.reply },
  ];
  return (
    <div className="comm-trashed">
      <p className="comm-hint">{m.keptHint}</p>
      {fields.map(({ key, label, text }) =>
        text ? (
          <div key={key} className="comm-note-edit">
            <label className="comm-hint" htmlFor={`${id}-${key}`}>
              {label}
            </label>
            <textarea
              id={`${id}-${key}`}
              className="comm-textarea"
              rows={4}
              readOnly
              value={text}
            />
          </div>
        ) : null,
      )}
    </div>
  );
}

/** That the matter is in the trash, with Ångra and where to find it later. */
export function TrashedLine({
  labels,
  locale,
  busy,
  failed,
  onUndo,
}: {
  labels: CommunicationsLabels;
  locale: string;
  /** The restore is on its way. */
  busy: boolean;
  /** It did not go through. */
  failed: boolean;
  onUndo: () => void;
}) {
  const m = labels.matterView;
  return (
    <div className="comm-trashed">
      <div className="comm-trashed__line">
        <p role="status">{m.trashed}</p>
        <button
          type="button"
          className="sk-btn sk-btn--secondary sk-btn--compact"
          disabled={busy}
          onClick={onUndo}
        >
          {labels.undo}
        </button>
      </div>
      {roomEnabled("control") ? (
        <p className="comm-hint">
          {m.trashedWhere(controlEntry(appLocale()).label)}
        </p>
      ) : null}
      {failed ? (
        <ErrorNotice
          placement="row"
          locale={locale}
          message={m.restoreFailed}
          retrying={busy}
          onRetry={onUndo}
        />
      ) : null}
    </div>
  );
}
