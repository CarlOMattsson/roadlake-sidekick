import { useState } from "react";

import type { RoomTarget } from "../mcp-apps/room-types";
import { Card } from "../mcp-apps/ui/card";
import { OpenLink } from "../mcp-apps/ui/open-link";
import { Row } from "../mcp-apps/ui/row";
import { ErrorNotice } from "../mcp-apps/ui/states";
import {
  isLibrarySearch,
  type LibraryItemResult,
  type LibraryList,
  type LibraryPageResult,
  type LibrarySearch,
} from "./contract";
import type { LibraryLabels } from "./labels";
import {
  dayText,
  itemTarget,
  originOf,
  pageTarget,
  snippetText,
  stepOf,
  titleOf,
} from "./model";
import { pageMeta } from "./page-view";
import { SourceRows } from "./parts";
import type { LibraryTransport } from "./transport";
import { useItemChange } from "./use-item";

/** Rows a card lists; the rest is behind its open link, so the card stays within one phone screen. */
export const CARD_ROWS = 3;

/** Opens the full view, on `target` when one is given. Absent where the host can show no full view. */
export type OpenFull = ((target?: RoomTarget) => void) | undefined;

/** The answer of a list or a search: how many, the first three, and the way to the rest. */
export function ListCard({
  result,
  t,
  onOpen,
}: {
  result: LibraryList | LibrarySearch;
  t: LibraryLabels;
  onOpen: OpenFull;
}) {
  const searched = isLibrarySearch(result);
  const topics =
    searched || result.view !== "topics" ? [] : (result.topics ?? []);
  const isTopics = !searched && result.view === "topics";
  // The topics a search found come first, as in the room's own search, each marked with what it is.
  const found = searched ? (result.pages ?? []).slice(0, CARD_ROWS) : [];
  const here = isTopics
    ? topics.length
    : result.items.length + (searched ? (result.pages?.length ?? 0) : 0);
  const total = Math.max(result.total ?? 0, here);
  const waits = !searched && result.view === "unprocessed";
  const title =
    total === 0
      ? searched
        ? t.noHits(result.query)
        : isTopics
          ? t.noTopics
          : t.cardNone
      : searched
        ? t.hitsFor(total, result.query)
        : {
            topics: t.cardTopics,
            unprocessed: t.cardToProcess,
            read_next: t.cardReadNext,
            unread: t.cardToRead,
            all: t.cardSources,
          }[result.view](total);
  const more = total - Math.min(here, CARD_ROWS);
  return (
    <Card eyebrow={t.title} title={title} aria-label={t.title}>
      {isTopics ? (
        <ul className="lib-rows">
          {topics.slice(0, CARD_ROWS).map((topic) => (
            <Row
              key={topic.id}
              primary={topic.title}
              secondary={`${t.sourcesCount(topic.items)} · ${dayText(topic.updated_at, t)}`}
              navigates={Boolean(onOpen)}
              onOpen={onOpen && (() => onOpen(pageTarget(topic)))}
            />
          ))}
        </ul>
      ) : here > 0 ? (
        <SourceRows
          rows={result.items.slice(0, CARD_ROWS - found.length)}
          t={t}
          label={title}
          onNavigate={onOpen}
        >
          {found.map((page) => (
            <Row
              key={page.id}
              primary={page.title}
              secondary={[t.topic, snippetText(page.snippet)]
                .filter(Boolean)
                .join(" · ")}
              navigates={Boolean(onOpen)}
              onOpen={onOpen && (() => onOpen(pageTarget(page)))}
            />
          ))}
        </SourceRows>
      ) : null}
      {waits && total > 0 ? (
        <p className="sk-card__meta">{t.toProcessHint}</p>
      ) : null}
      {onOpen ? (
        <OpenLink
          label={t.openLibrary}
          more={more > 0 ? t.more(more) : undefined}
          onOpen={() => onOpen()}
        />
      ) : null}
    </Card>
  );
}

/**
 * One source in the chat: the receipt of a save ("Bibliotek · sparad", or that it was there already), or what Claude
 * read or changed. "Läs härnäst" is the one thing worth a tap here; it stays in the card, pressed, when it is chosen.
 */
export function ItemCard({
  api,
  t,
  result,
  saved,
  onOpen,
}: {
  api: LibraryTransport;
  t: LibraryLabels;
  result: LibraryItemResult;
  saved: boolean;
  onOpen: OpenFull;
}) {
  const [item, setItem] = useState(result.item);
  const change = useItemChange(api, item, setItem);
  const row = change.shown ?? item;
  const meta = [
    originOf(row, t),
    row.reading_minutes ? t.minutesLong(row.reading_minutes) : undefined,
    stepOf(row, t),
    ...row.topics.slice(0, 2).map((topic) => topic.title),
  ].filter(Boolean);
  return (
    <Card
      eyebrow={
        saved
          ? result.already_saved
            ? t.cardSavedBefore
            : t.cardSaved
          : t.title
      }
      title={titleOf(row)}
      aria-label={t.title}
    >
      {meta.length > 0 ? (
        <p className="sk-card__meta">{meta.join(" · ")}</p>
      ) : null}
      {row.summary ? <p className="lib-card__summary">{row.summary}</p> : null}
      {row.reading_state === "read" ? null : (
        <div className="lib-card__actions">
          <button
            type="button"
            className="sk-chip"
            aria-pressed={row.read_next}
            onClick={() => void change.change({ read_next: !row.read_next })}
          >
            {t.readNext}
          </button>
        </div>
      )}
      {change.notice ? (
        <ErrorNotice
          locale={t.dateLocale}
          placement="row"
          message={t.updateFailed}
        />
      ) : null}
      <CardWay
        label={t.openItem}
        onOpen={onOpen && (() => onOpen(itemTarget(row)))}
      />
    </Card>
  );
}

/** A wiki page in the chat: its name, its first words, and the way to read it. */
export function PageCard({
  result,
  t,
  onOpen,
}: {
  result: LibraryPageResult;
  t: LibraryLabels;
  onOpen: OpenFull;
}) {
  const { page, sources } = result;
  return (
    <Card eyebrow={t.cardTopic} title={page.title} aria-label={t.title}>
      <p className="sk-card__meta">
        {`${page.body_markdown.trim() === "" ? t.unwritten : pageMeta(page, t)} · ${t.sourcesCount(sources.length)}`}
      </p>
      <CardWay
        label={t.openPage}
        onOpen={onOpen && (() => onOpen(pageTarget(page)))}
      />
    </Card>
  );
}

/** The library was switched on or off. */
export function SettingsCard({
  enabled,
  t,
  onOpen,
}: {
  enabled: boolean;
  t: LibraryLabels;
  onOpen: OpenFull;
}) {
  return (
    <Card
      eyebrow={t.title}
      title={enabled ? t.turnedOn : t.turnedOff}
      aria-label={t.title}
    >
      <p className="sk-card__meta">{enabled ? t.turnedOnHint : t.offHint}</p>
      <CardWay
        label={t.openLibrary}
        onOpen={enabled && onOpen ? () => onOpen() : undefined}
      />
    </Card>
  );
}

function CardWay({ label, onOpen }: { label: string; onOpen?: () => void }) {
  return onOpen ? <OpenLink label={label} onOpen={onOpen} /> : null;
}
