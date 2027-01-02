import { useEffect, useSyncExternalStore } from "react";

import { heldByMatter, subscribeHeld } from "./held";
import type { ItemChangeRow, ItemChanges, ItemDetail } from "./transport";

/** An edit under way: the field and the version the owner has last been shown, and whether a save was refused since. */
type Began = { text: string; version: number; refused?: boolean };

type Edits = {
  note?: string | undefined;
  noteFrom: Began;
  title?: string | undefined;
  titleFrom: Began;
};

const NOT_BEGUN: Began = { text: "", version: 0 };
const NO_EDITS: Edits = { noteFrom: NOT_BEGUN, titleFrom: NOT_BEGUN };

/** The edits under way, by matter (held.ts). */
const edits = heldByMatter<Edits>();

const editsOf = (id: string) => edits.get(id) ?? NO_EDITS;

function change(id: string, patch: Partial<Edits>) {
  const next = { ...editsOf(id), ...patch };
  const none = next.note === undefined && next.title === undefined;
  edits.set(id, none ? undefined : next);
}

/** The text being written when it says something else than the field did when the edit began. */
function written(text: string | undefined, began: Began): string | undefined {
  return text?.trim() === began.text.trim() ? undefined : text;
}

type Write = (
  changes: ItemChanges,
  clear?: ItemChangeRow["clear"],
  since?: number,
) => Promise<"saved" | "stale" | "failed">;

/**
 * The note and the title of the open matter as the owner edits them. What they are writing is held by matter, so that
 * it stays when the view goes (the draft over the matter, Back, another matter), and over whatever a read brings
 * meanwhile (`changedUnder` says that it brought another text). A field that was opened and not changed closes with the
 * view. When someone else changed the field since the owner was last shown it, the save names that version, so it is
 * refused and said; what the matter holds with that message is then what they have been shown, so their next save goes
 * on it, and a still later change is refused again. An edit that changed nothing saves nothing. `unsaved` is what the
 * owner has changed and not saved, for the views that take the fields away (the matter in the trash).
 */
export function useMatterEdits(
  id: string,
  item: ItemDetail | undefined,
  write: Write,
  saved: (field: "note" | "title") => void,
) {
  const { note, noteFrom, title, titleFrom } = useSyncExternalStore(
    subscribeHeld,
    () => editsOf(id),
  );
  // After a refusal the version the matter is read at next is the one the message stands over.
  useEffect(() => {
    if (!item) return;
    if (noteFrom.refused && item.version !== noteFrom.version)
      change(id, {
        noteFrom: { text: item.note ?? "", version: item.version },
      });
    if (titleFrom.refused && item.version !== titleFrom.version)
      change(id, {
        titleFrom: { text: item.title, version: item.version },
      });
  }, [id, item, noteFrom, titleFrom]);
  useEffect(
    () => () => {
      const last = editsOf(id);
      change(id, {
        note: written(last.note, last.noteFrom),
        title: written(last.title, last.titleFrom),
      });
    },
    [id],
  );

  async function save(
    began: Began,
    now: string,
    refused: (next: Began) => void,
    changes: ItemChanges,
    clear?: ItemChangeRow["clear"],
  ) {
    const since = began.text === now ? undefined : began.version;
    const result = await write(changes, clear, since);
    if (result === "stale") refused({ ...began, refused: true });
    return result;
  }

  return {
    note,
    title,
    unsaved: {
      note: written(note, noteFrom),
      title: written(title, titleFrom),
    },
    setTitle: (text: string | undefined) => change(id, { title: text }),
    editTitle: () => {
      if (!item) return;
      change(id, {
        titleFrom: { text: item.title, version: item.version },
        title: item.title,
      });
    },
    writeNote: (text: string | undefined) =>
      change(id, {
        note: text,
        ...(editsOf(id).note === undefined
          ? {
              noteFrom: {
                text: item?.note ?? "",
                version: item?.version ?? 0,
              },
            }
          : {}),
      }),
    saveNote: async () => {
      if (note === undefined || !item) return;
      const text = note.trim();
      // Nothing written: what is there stays, also when someone else wrote it meanwhile.
      if (text === noteFrom.text.trim()) return change(id, { note: undefined });
      const result = await save(
        noteFrom,
        item.note ?? "",
        (next) => change(id, { noteFrom: next }),
        text ? { note: text } : {},
        text ? undefined : ["note"],
      );
      if (result !== "saved") return;
      // What was written after the save went out, in a view opened again, stays.
      if (editsOf(id).note === note) change(id, { note: undefined });
      saved("note");
    },
    saveTitle: async () => {
      const text = (title ?? "").trim();
      if (!item || !text || text === item.title || text === titleFrom.text)
        return change(id, { title: undefined });
      const result = await save(
        titleFrom,
        item.title,
        (next) => change(id, { titleFrom: next }),
        { title: text },
      );
      if (result !== "saved") return;
      if (editsOf(id).title === title) change(id, { title: undefined });
      saved("title");
    },
    changedUnder:
      (note !== undefined && noteFrom.text !== (item?.note ?? "")) ||
      (title !== undefined && titleFrom.text !== item?.title),
  };
}
