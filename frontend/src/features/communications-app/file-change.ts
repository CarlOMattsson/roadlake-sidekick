/**
 * Which files a change added to, removed from and replaced in a reply since the owner approved it, or since the copy
 * under review. Pure, no React. The full draft names them (`approval_withdrawn_attachments`); while this screen held the
 * earlier copy it is compared with that one instead, as the recipients are (recipient-change.ts).
 */
import type { DraftEditor } from "./draft-state";
import type { ServerDraft } from "./server-draft";
import { comparesCopies } from "./recipient-change";

/** Names of files, as written; one that is another file under the same name is `replaced`. */
export type FileChange = {
  added: readonly string[];
  removed: readonly string[];
  replaced: readonly string[];
};

/** Null when it is not known or no file changed. */
export function fileChange(
  editor: Pick<DraftEditor, "notice" | "approvedFiles">,
  draft: ServerDraft,
): FileChange | null {
  if (!comparesCopies(editor, draft)) return null;
  const before = editor.approvedFiles;
  if (before !== null) {
    const written = (files: ServerDraft["files"]) =>
      files.map((file) => JSON.stringify(file));
    const [had, has] = [written(before), written(draft.files)];
    const found = sorted(
      draft.files.filter((_, at) => !had.includes(has[at] ?? "")),
      before.filter((_, at) => !has.includes(had[at] ?? "")),
    );
    if (found) return found;
  }
  const named = draft.withdrawn?.files;
  return named
    ? sorted(named.added.map(called), named.removed.map(called))
    : null;
}

const called = (file_name: string) => ({ file_name });

function sorted(
  came: readonly { file_name: string }[],
  went: readonly { file_name: string }[],
): FileChange | null {
  const added = came.map((file) => file.file_name);
  const removed = went.map((file) => file.file_name);
  if (added.length + removed.length === 0) return null;
  return {
    added: added.filter((name) => !removed.includes(name)),
    removed: removed.filter((name) => !added.includes(name)),
    replaced: added.filter((name) => removed.includes(name)),
  };
}
