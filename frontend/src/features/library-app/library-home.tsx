import { useEffect, useRef, useState, type ReactNode } from "react";

import type { HostSettingsEntry } from "../mcp-apps/room-types";
import { shellLabelsForDateLocale } from "../mcp-apps/sidekick-shell-labels";
import { ReceiptBar, useReceipt } from "../mcp-apps/ui/receipt";
import { Row } from "../mcp-apps/ui/row";
import { SearchSheet, useSheetSearch } from "../mcp-apps/ui/search-sheet";
import { useRoomShortcuts } from "../mcp-apps/ui/shortcut-registry";
import { EmptyState } from "../mcp-apps/ui/states";
import { TagFilter } from "../mcp-apps/ui/tags";
import { CaptureField } from "./capture-field";
import type { LibraryItemResult, SourceHit, TopicHit } from "./contract";
import { HomeHead, type LibraryTab } from "./home-head";
import type { LibraryLabels } from "./labels";
import {
  dayText,
  itemTarget,
  pageTarget,
  rowMeta,
  snippetText,
  titleOf,
  without,
} from "./model";
import {
  AskClaude,
  LibraryOff,
  ListWait,
  MoreRows,
  Section,
  SourceRows,
  type Ways,
} from "./parts";
import { isLibraryOff, type LibraryTransport } from "./transport";
import { useLibraryList, type ListState } from "./use-library-list";

/** Captures the reading tab lists before "Visa fler": what waits for Claude never pushes the reading down. */
const WAITING_ROWS = 3;

/** How many rows a list holds in all: what the server counted, or what is here once nothing more waits. */
function totalOf(list: ListState): number | undefined {
  if (!list.hasMore) return list.rows.length;
  return list.read.phase === "ready"
    ? (list.read.value.total ?? undefined)
    : undefined;
}

/**
 * The heading of what is left to read besides "Läs härnäst": "Övrigt att läsa (2)" under it, "Kvar att läsa (4)" when
 * nothing is marked. Its count is its own rows only (not the marked ones, not what waits for Claude); without a count
 * (more rows wait and the server gave no total) the name alone.
 */
function restHeading(
  t: LibraryLabels,
  afterMarked: boolean,
  count: number | undefined,
): string {
  if (count === undefined) return afterMarked ? t.unread : t.leftToRead;
  return afterMarked ? t.unreadHeading(count) : t.leftToReadHeading(count);
}

/**
 * The room in the full view: "Att läsa" (what the owner marked to read next, then the rest unread, then what Claude has
 * not tidied), "Ämnen" (the wiki pages) and "Alla". The topic chips narrow the two lists of sources. + saves a link or
 * a text, search lies at the window's foot, and every row opens its record: a layer on a phone, beside the list in a
 * wide frame. A new `refreshKey` reads the lists again in place.
 */
export function LibraryHome({
  api,
  t,
  initialTab = "reading",
  refreshKey = 0,
  control,
  onNavigate,
  sendMessage,
}: {
  api: LibraryTransport;
  t: LibraryLabels;
  initialTab?: LibraryTab;
  refreshKey?: number;
  control?: HostSettingsEntry;
} & Ways) {
  const [tab, setTab] = useState(initialTab);
  const [topicId, setTopicId] = useState<string>();
  const [tick, setTick] = useState(0);
  const [adding, setAdding] = useState(false);
  const [searching, setSearching] = useState(false);
  const receipt = useReceipt();
  const root = useRef<HTMLElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  const reads = refreshKey + tick;
  const reread = () => setTick((value) => value + 1);
  const next = useLibraryList(api, "read_next", topicId, reads);
  const unread = useLibraryList(api, "unread", topicId, reads);
  const waiting = useLibraryList(api, "unprocessed", undefined, reads);
  const topics = useLibraryList(api, "topics", undefined, reads);
  // What the owner marked, apart from what the server would put next by itself.
  const marked = next.rows.filter((row) => row.read_next);
  const rest = without(unread.rows, [...marked, ...waiting.rows]);
  const reading = [next, unread, waiting];
  const nothingToRead =
    reading.every((list) => list.read.phase === "ready") &&
    marked.length + rest.length === 0 &&
    !unread.hasMore;
  // "Alla" is read once it is shown, and to tell an empty library from one that has been read.
  const all = useLibraryList(
    api,
    "all",
    topicId,
    reads,
    tab === "all" ||
      (nothingToRead && topicId === undefined && waiting.rows.length === 0),
  );
  const topicRows =
    topics.read.phase === "ready" ? (topics.read.value.topics ?? []) : [];

  const step = (by: number) => {
    const rows = Array.from(
      root.current?.querySelectorAll<HTMLElement>("[data-sk-open]") ?? [],
    );
    const at = rows.indexOf(document.activeElement as HTMLElement);
    rows[at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + by))]?.focus();
  };
  const keys = shellLabelsForDateLocale(t.dateLocale).shortcuts;
  useRoomShortcuts(
    { j: () => step(1), k: () => step(-1) },
    {
      id: "library",
      title: t.title,
      labels: { j: keys.nextRow, k: keys.previousRow },
    },
  );

  const closeSearch = () => {
    setSearching(false);
    searchButton.current?.focus();
  };
  const closeAdd = () => {
    setAdding(false);
    addButton.current?.focus();
  };
  // No result: the phone kept the capture for the network, so there is no source to show yet.
  const onSaved = (result: LibraryItemResult | undefined) => {
    closeAdd();
    reread();
    receipt.show({
      message: result?.already_saved ? t.savedBefore : t.saved,
      action: onNavigate &&
        result && {
          label: t.show,
          onClick: () => onNavigate(itemTarget(result.item)),
        },
    });
  };

  const off = [...reading, topics, all].some(
    ({ read }) => read.phase === "failed" && isLibraryOff(read.cause),
  );
  if (off)
    return (
      <article className="sidekick-library lib-home">
        <HomeHead t={t} control={control} onRefresh={reread} />
        <LibraryOff api={api} t={t} onTurnedOn={reread} />
      </article>
    );

  const topicFilter = (
    <TagFilter
      locale={t.dateLocale}
      words={{
        tags: t.topicFilterWord,
        filter: t.topicFilter,
        clear: t.clear,
        clearLabel: t.clearTopic,
      }}
      options={topicRows.map((topic) => ({
        slug: topic.id,
        label: topic.title,
        count: topic.items,
      }))}
      selected={topicId ? [topicId] : []}
      // One topic at a time: the last one pressed.
      onChange={(ids) => setTopicId(ids.at(-1))}
    />
  );
  const noneInTopic = (title: string) => (
    <EmptyState title={title}>
      <button
        type="button"
        className="sk-btn sk-btn--secondary"
        onClick={() => setTopicId(undefined)}
      >
        {t.showAllTopics}
      </button>
    </EmptyState>
  );

  let body: ReactNode;
  if (tab === "topics")
    body =
      topics.read.phase !== "ready" ? (
        <ListWait list={topics} t={t} />
      ) : topicRows.length === 0 ? (
        <EmptyState
          title={t.noTopics}
          hint={t.noTopicsHint}
          ask={{
            locale: t.dateLocale,
            example: t.noTopicsAsk,
            onSend:
              sendMessage &&
              (() => void sendMessage(t.noTopicsAsk).catch(() => undefined)),
          }}
        />
      ) : (
        <ul className="lib-rows" aria-label={t.topics}>
          {topicRows.map((topic) => (
            <Row
              key={topic.id}
              primary={topic.title}
              secondary={`${t.sourcesCount(topic.items)} · ${dayText(topic.updated_at, t)}`}
              navigates={Boolean(onNavigate)}
              onOpen={onNavigate && (() => onNavigate(pageTarget(topic)))}
              record={{ room: "library", view: "page", id: topic.id }}
            />
          ))}
        </ul>
      );
  else if (tab === "all")
    body =
      all.read.phase !== "ready" ? (
        <ListWait list={all} t={t} />
      ) : all.rows.length === 0 && topicId === undefined ? (
        <EmptyLibrary t={t} />
      ) : (
        <>
          {topicFilter}
          {all.rows.length === 0 ? (
            noneInTopic(t.nothingInTopicAll)
          ) : (
            <SourceRows
              rows={all.rows}
              t={t}
              label={t.tabs.all}
              onNavigate={onNavigate}
            />
          )}
          <MoreRows list={all} t={t} />
        </>
      );
  else {
    const held =
      reading.find((list) => list.read.phase !== "ready") ??
      // Nothing waits: whether there is anything at all decides what the page says.
      (nothingToRead &&
      waiting.rows.length === 0 &&
      topicId === undefined &&
      all.read.phase !== "ready"
        ? all
        : undefined);
    const total = totalOf(unread);
    // The lists fail together when the server is away, so one Try again reads every one that failed.
    const retry = () => {
      for (const list of [...reading, topics, all])
        if (list.read.phase === "failed") list.retry();
    };
    if (held) body = <ListWait list={{ ...held, retry }} t={t} />;
    else if (
      nothingToRead &&
      waiting.rows.length === 0 &&
      topicId === undefined &&
      all.rows.length === 0
    )
      body = <EmptyLibrary t={t} />;
    else
      body = (
        <>
          {topicFilter}
          {marked.length > 0 ? (
            <Section title={t.readNextHeading(marked.length)}>
              <SourceRows rows={marked} t={t} onNavigate={onNavigate} />
            </Section>
          ) : null}
          {rest.length > 0 || unread.hasMore ? (
            <Section
              title={restHeading(
                t,
                marked.length > 0,
                unread.hasMore && total === undefined
                  ? undefined
                  : unread.hasMore
                    ? Math.max(
                        rest.length,
                        total! -
                          marked.length -
                          (totalOf(waiting) ?? waiting.rows.length),
                      )
                    : rest.length,
              )}
            >
              <SourceRows rows={rest} t={t} onNavigate={onNavigate} />
              <MoreRows list={unread} t={t} />
            </Section>
          ) : null}
          {!nothingToRead ? null : topicId ? (
            noneInTopic(t.nothingInTopic)
          ) : waiting.rows.length === 0 ? (
            <EmptyState title={t.allRead} hint={t.allReadHint} />
          ) : null}
          {waiting.rows.length > 0 && topicId === undefined ? (
            <Waiting
              list={waiting}
              t={t}
              onNavigate={onNavigate}
              sendMessage={sendMessage}
            />
          ) : null}
        </>
      );
  }

  return (
    <article className="sidekick-library lib-home" ref={root}>
      <HomeHead
        t={t}
        control={control}
        onRefresh={reread}
        tabs={{ value: tab, onChange: setTab }}
        search={{
          ref: searchButton,
          open: searching,
          onPress: () => (searching ? closeSearch() : setSearching(true)),
          onKey: () => setSearching(true),
        }}
        add={
          api.capture && {
            ref: addButton,
            open: adding,
            onPress: () => (adding ? closeAdd() : setAdding(true)),
          }
        }
      />
      {adding && api.capture ? (
        <CaptureField
          capture={api.capture}
          t={t}
          onSaved={onSaved}
          onClose={closeAdd}
        />
      ) : null}
      {body}
      {searching ? (
        <LibrarySearchSheet
          api={api}
          t={t}
          onNavigate={onNavigate}
          onClose={closeSearch}
        />
      ) : null}
      <ReceiptBar receipt={receipt} />
    </article>
  );
}

/** What was saved and waits for Claude: the newest three, what tidying means, and the way to ask for it. */
function Waiting({
  list,
  t,
  onNavigate,
  sendMessage,
}: { list: ListState; t: LibraryLabels } & Ways) {
  const [open, setOpen] = useState(false);
  const rows = open ? list.rows : list.rows.slice(0, WAITING_ROWS);
  return (
    <Section title={t.toProcessHeading(totalOf(list) ?? list.rows.length)}>
      <p className="lib-note">{t.toProcessHint}</p>
      <SourceRows rows={rows} t={t} onNavigate={onNavigate} />
      {rows.length < list.rows.length ? (
        <button
          type="button"
          className="sk-btn sk-btn--quiet sk-more"
          onClick={() => setOpen(true)}
        >
          {t.showMore}
        </button>
      ) : (
        <MoreRows list={list} t={t} />
      )}
      <AskClaude
        label={t.askProcess}
        phrase={t.askProcessPhrase}
        t={t}
        sendMessage={sendMessage}
      />
    </Section>
  );
}

type Hit = { id: string } & ({ topic: TopicHit } | { source: SourceHit });

/** Search over the whole library, at the window's foot: the topics that match, then the sources. A hit opens its record. */
function LibrarySearchSheet({
  api,
  t,
  onNavigate,
  onClose,
}: {
  api: LibraryTransport;
  t: LibraryLabels;
  onNavigate: Ways["onNavigate"];
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const search = useSheetSearch<Hit>((query) =>
    api.search(query).then(({ items, pages }) => ({
      items: [
        ...(pages ?? []).map((topic) => ({ id: topic.id, topic })),
        ...items.map((source) => ({ id: source.id, source })),
      ],
      next_cursor: null,
    })),
  );
  useEffect(() => input.current?.focus(), []);
  return (
    <SearchSheet<Hit>
      title={t.search}
      words={{
        close: t.close,
        placeholder: t.searchPlaceholder,
        hint: t.searchHint,
        loading: t.searching,
        noMatches: t.noHits,
        more: t.showMore,
      }}
      locale={t.dateLocale}
      search={search}
      busy={false}
      inputRef={input}
      onClose={onClose}
      groupOf={(hit) => ("topic" in hit ? t.topics : t.sources)}
      renderHit={(hit) => {
        const [target, title, meta, snippet] =
          "topic" in hit
            ? [
                pageTarget(hit.topic),
                hit.topic.title,
                undefined,
                hit.topic.snippet,
              ]
            : [
                itemTarget(hit.source),
                titleOf(hit.source),
                rowMeta(hit.source, t),
                hit.source.snippet,
              ];
        const words = snippetText(snippet);
        return (
          <button
            type="button"
            className="sk-search-sheet__row"
            disabled={!onNavigate}
            onClick={() => onNavigate?.(target)}
          >
            <span className="sk-search-sheet__name">
              {title}
              {meta ? (
                <span className="sk-search-sheet__meta">{meta}</span>
              ) : null}
              {words ? (
                <span className="sk-search-sheet__meta lib-snippet">
                  {words}
                </span>
              ) : null}
            </span>
          </button>
        );
      }}
    />
  );
}

/** An empty library says how it is filled: from the phone, with Claude and from Obsidian. */
function EmptyLibrary({ t }: { t: LibraryLabels }) {
  const ways = [
    [t.emptyPhone, t.emptyPhoneText],
    [t.emptyClaude, t.emptyClaudeText],
    [t.emptyObsidian, t.emptyObsidianText],
  ] as const;
  return (
    <EmptyState title={t.empty} hint={t.emptyHint}>
      <dl className="lib-ways">
        {ways.map(([name, text]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </EmptyState>
  );
}
