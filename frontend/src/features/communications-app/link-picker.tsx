import { useEffect, useRef, useState } from "react";

import { PlusIcon } from "../mcp-apps/ui/icons";
import { SearchSheet, useSheetSearch } from "../mcp-apps/ui/search-sheet";
import { Segmented } from "../mcp-apps/ui/segmented";
import { ErrorNotice } from "../mcp-apps/ui/states";
import type { CommunicationsLabels } from "./labels";
import { LinkGlyph } from "./links-section";
import {
  LINK_KINDS,
  type CommunicationsTransport,
  type ItemDetail,
  type LinkHit,
  type LinkKind,
  type MadeTask,
} from "./transport";
import { useMakeTask } from "./use-make-task";

/** The search tool takes at most 100 characters. */
const SEARCH_MAX_LENGTH = 100;

type Saved = "saved" | "stale" | "failed";

/** The id the matter is linked to now, per kind: its hit says so and a pick of it changes nothing. */
function linkedId(item: ItemDetail, kind: LinkKind): string | null {
  return kind === "contact"
    ? item.contact_id
    : kind === "project"
      ? item.project_id
      : item.task_id;
}

/**
 * "Koppla" (design 2026-12-01 §2.4): Work's search sheet made common (`SearchSheet`), at the window's foot over the
 * host's reply field, its field at the foot and the hits growing upwards. A segment Kontakt | Projekt | Uppgift chooses
 * what it finds; the record linked now carries "Linked now", and a pick of another kind's record replaces that kind's
 * link. Under Uppgift the first row makes a Task of the matter in Work (create_task, with its project and contact) and
 * links it: the typed words or, before any, the matter's title. The new Task's id is kept, so a link that failed is
 * tried again without making a second Task. What a pick writes is the caller's (`onLink`, `onMade`).
 */
export function LinkSheet({
  item,
  labels,
  search,
  createTask,
  busy,
  onLink,
  onMade,
  onClose,
}: {
  item: ItemDetail;
  labels: CommunicationsLabels;
  search: NonNullable<CommunicationsTransport["search"]>;
  createTask?: CommunicationsTransport["createTask"];
  busy: boolean;
  onLink: (kind: LinkKind, id: string, name: string) => Promise<Saved>;
  /** Links a Task the sheet has just made. */
  onMade: (task: MadeTask, name: string) => Promise<Saved>;
  onClose: () => void;
}) {
  const m = labels.matterView;
  const [kind, setKind] = useState<LinkKind>("contact");
  const input = useRef<HTMLInputElement>(null);
  const state = useSheetSearch<LinkHit>((query, cursor) =>
    search(kind, query, cursor),
  );
  const { rerun } = state;
  const shown = useRef(kind);
  useEffect(() => {
    if (shown.current === kind) return;
    shown.current = kind;
    rerun();
  }, [kind, rerun]);
  // Opening the sheet puts the cursor in its field.
  useEffect(() => {
    input.current?.focus();
  }, []);

  const typed = state.query.trim();
  const newTitle = typed || item.title;
  const current = linkedId(item, kind);

  const {
    make,
    creating,
    failed: createFailed,
  } = useMakeTask(item, createTask, onMade);

  const working = busy || creating;
  return (
    <SearchSheet<LinkHit>
      title={m.linkSheet}
      words={{
        close: labels.closeLinkSearch,
        placeholder: labels.linkSearch(labels[kind]),
        hint: labels.linkSearchHint,
        loading: labels.linkSearching,
        noMatches: labels.linkNoMatches,
        more: labels.loadMore,
      }}
      locale={labels.dateLocale}
      search={state}
      busy={working}
      maxLength={SEARCH_MAX_LENGTH}
      inputRef={input}
      onClose={onClose}
      before={
        <>
          <Segmented<LinkKind>
            label={m.linkKinds}
            options={LINK_KINDS.map((value) => ({
              value,
              label: labels[value],
            }))}
            value={kind}
            disabled={working}
            onChange={setKind}
          />
          {kind === "task" && createTask ? (
            <button
              type="button"
              className="sk-search-sheet__row comm-sheet-row"
              disabled={working}
              aria-busy={creating || undefined}
              onClick={() => void make(newTitle)}
            >
              <span className="comm-link-glyph" aria-hidden="true">
                <PlusIcon />
              </span>
              <span className="sk-search-sheet__name">
                {m.newTask(newTitle)}
                <span className="sk-search-sheet__meta">{m.newTaskMeta}</span>
              </span>
            </button>
          ) : null}
          {createFailed ? (
            <ErrorNotice
              placement="row"
              locale={labels.dateLocale}
              message={m.newTaskFailed}
              retrying={creating}
              onRetry={() => void make(newTitle)}
            />
          ) : null}
        </>
      }
      renderHit={(hit) => {
        const meta =
          hit.id === current
            ? m.current
            : kind === "task" && hit.status
              ? m.taskStatus[hit.status]
              : undefined;
        return (
          <button
            type="button"
            className="sk-search-sheet__row comm-sheet-row"
            disabled={working}
            aria-current={hit.id === current || undefined}
            onClick={() => {
              if (hit.id === current) return onClose();
              void onLink(kind, hit.id, hit.title);
            }}
          >
            <LinkGlyph kind={kind} name={hit.title} status={hit.status} />
            <span className="sk-search-sheet__name">
              {hit.title}
              {meta ? (
                <span className="sk-search-sheet__meta">{meta}</span>
              ) : null}
            </span>
          </button>
        );
      }}
    />
  );
}
