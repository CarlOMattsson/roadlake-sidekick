import type { QueueFilter } from "./transport";

/** How many chosen matters the line names; more are counted. */
const NAMED = 5;

/**
 * The line the room gives the host model when the owner opens or chooses (plan §5, phase 1): the room, the filter,
 * the open matter and its draft by id and version, and up to five chosen matters. Never a title, a note or draft text;
 * the bridge cuts it at 500 characters anyway.
 */
export function modelContextLine({
  filter,
  open,
  selected,
}: {
  filter: QueueFilter;
  open?: {
    id: string;
    version: number;
    draft?: { id: string; version: number; digest: string } | null;
  };
  selected: readonly string[];
}): string {
  const parts = [
    `Sidekick Communications: filter states=${filter.states.join("+")}` +
      (filter.attention ? ` attention=${filter.attention}` : "") +
      (filter.responsibility ? ` responsibility=${filter.responsibility}` : ""),
  ];
  if (open) {
    const draft = open.draft
      ? `, draft ${open.draft.id} v${open.draft.version} digest ${open.draft.digest.slice(0, 12)}`
      : ", no open draft";
    parts.push(`open item ${open.id} v${open.version}${draft}`);
  }
  if (selected.length > 0) {
    const named = selected.slice(0, NAMED).join(", ");
    parts.push(
      selected.length > NAMED
        ? `${selected.length} selected, first ${NAMED}: ${named}`
        : `selected: ${named}`,
    );
  }
  return `${parts.join("; ")}.`;
}
