import { useState } from "react";

import type { ItemChangeRow, ItemChanges, ItemDetail } from "./transport";

/** An edit under way: the field and the version the owner has last been shown, and whether a save was refused since. */
type Began = { text: string; version: number; refused?: boolean };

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
 * The note and the title of the open matter as the owner edits them. What they are writing is held here, over whatever a
 * read brings meanwhile (`changedUnder` says that it brought another text). When someone else changed the field since
 * the owner was last shown it, the save names that version, so it is refused and said; what the matter holds with that
 * message is then what they have been shown, so their next save goes on it, and a still later change is refused again.
 * An edit that changed nothing saves nothing. `unsaved` is what the owner has changed and not saved, for the views that
 * take the fields away (the matter in the trash).
 */
export function useMatterEdits(
  item: ItemDetail | undefined,
  write: Write,
  saved: (field: "note" | "title") => void,
) {
  const [note, setNote] = useState<string | undefined>(undefined);
  const [noteFrom, setNoteFrom] = useState<Began>({ text: "", version: 0 });
  const [title, setTitle] = useState<string | undefined>(undefined);
  const [titleFrom, setTitleFrom] = useState<Began>({ text: "", version: 0 });
  // After a refusal the version the matter is read at next is the one the message stands over.
  if (item && noteFrom.refused && item.version !== noteFrom.version)
    setNoteFrom({ text: item.note ?? "", version: item.version });
  if (item && titleFrom.refused && item.version !== titleFrom.version)
    setTitleFrom({ text: item.title, version: item.version });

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
    setTitle,
    editTitle: () => {
      if (!item) return;
      setTitleFrom({ text: item.title, version: item.version });
      setTitle(item.title);
    },
    writeNote: (text: string | undefined) => {
      if (note === undefined)
        setNoteFrom({ text: item?.note ?? "", version: item?.version ?? 0 });
      setNote(text);
    },
    saveNote: async () => {
      if (note === undefined || !item) return;
      const text = note.trim();
      // Nothing written: what is there stays, also when someone else wrote it meanwhile.
      if (text === noteFrom.text.trim()) return setNote(undefined);
      const result = await save(
        noteFrom,
        item.note ?? "",
        setNoteFrom,
        text ? { note: text } : {},
        text ? undefined : ["note"],
      );
      if (result !== "saved") return;
      setNote(undefined);
      saved("note");
    },
    saveTitle: async () => {
      const text = (title ?? "").trim();
      if (!item || !text || text === item.title || text === titleFrom.text)
        return setTitle(undefined);
      const result = await save(titleFrom, item.title, setTitleFrom, {
        title: text,
      });
      if (result !== "saved") return;
      setTitle(undefined);
      saved("title");
    },
    changedUnder:
      (note !== undefined && noteFrom.text !== (item?.note ?? "")) ||
      (title !== undefined && titleFrom.text !== item?.title),
  };
}
