import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import "./search-sheet.css";
import { CloseIcon, SearchIcon } from "./icons";
import { KeyScope } from "./key-scope";
import { ErrorNotice } from "./states";

/**
 * The shared search sheet: a panel that sticks to the foot of the visible window with a title row (title and ×), the
 * hits, and a search field at its foot. A room supplies what is searched (`useSheetSearch` over its own fetch), how a
 * hit looks and what it does (`renderHit`), and optional rows around the hits (`before`, `empty`, `footer`). Work's
 * contact sheet and the Communications room's link sheet are built on it. Styles are in search-sheet.css.
 */

/** A search query is sent from two characters on; the debounce keeps typing from firing one request per key. */
const SEARCH_MIN_LENGTH = 2;
const SEARCH_MAX_LENGTH = 200;
const SEARCH_DEBOUNCE_MS = 300;

export type SearchPage<T> = { items: T[]; next_cursor: string | null };

export type SheetSearch<T> = {
  query: string;
  phase: "idle" | "loading" | "ready" | "forbidden" | "error";
  results: T[];
  nextCursor: string | null;
  more: "idle" | "busy" | "failed";
  /** A new query: debounced 300 ms; under two characters it is idle. */
  change: (value: string) => void;
  /** The next page of the same query, one at a time. */
  loadMore: () => void;
  /** Runs the last search again after it failed. */
  retry: () => void;
  /** Runs the current query again now (the caller's fetch changed what it searches); idle under two characters. */
  rerun: () => void;
};

/**
 * Each change of the query starts a debounced search, an answer to an older query is ignored, and `loadMore` pages the
 * same query (de-duplicated on `id`). `fetch` is read when a search runs, so its identity may change every render.
 */
export function useSheetSearch<T extends { id: string }>(
  fetch: (query: string, cursor?: string) => Promise<SearchPage<T>>,
  options?: { isForbidden?: (error: unknown) => boolean },
): SheetSearch<T> {
  const [query, setQuery] = useState("");
  const [phase, setPhase] = useState<SheetSearch<T>["phase"]>("idle");
  const [results, setResults] = useState<T[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [more, setMore] = useState<SheetSearch<T>["more"]>("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Bumped by every query change and every search request; only the newest answer is applied.
  const ticket = useRef(0);
  // The ticket of the "Show more" page in flight, claimed before React re-renders the button.
  const flight = useRef<number | undefined>(undefined);
  // The trimmed query the shown results belong to, so a page or a retry repeats the same search.
  const searched = useRef("");
  // The caller's latest fetch and forbidden test, kept out of the callbacks' closures.
  const latest = useRef({ fetch, isForbidden: options?.isForbidden });
  useLayoutEffect(() => {
    latest.current = { fetch, isForbidden: options?.isForbidden };
  });
  useEffect(() => {
    const marker = ticket;
    const pendingSearch = timer;
    return () => {
      clearTimeout(pendingSearch.current);
      marker.current++;
    };
  }, []);

  function runSearch(q: string) {
    const current = ++ticket.current;
    searched.current = q;
    latest.current
      .fetch(q)
      .then((page) => {
        if (current !== ticket.current) return;
        setResults(page.items);
        setNextCursor(page.next_cursor);
        setPhase("ready");
      })
      .catch((error: unknown) => {
        if (current !== ticket.current) return;
        setPhase(latest.current.isForbidden?.(error) ? "forbidden" : "error");
      });
  }

  function start(value: string, immediately: boolean) {
    setMore("idle");
    setResults([]);
    setNextCursor(null);
    // An answer to the previous query, or a "Show more" of it, is now old.
    ticket.current++;
    clearTimeout(timer.current);
    const q = value.trim();
    if (Array.from(q).length < SEARCH_MIN_LENGTH) {
      setPhase("idle");
      return;
    }
    setPhase("loading");
    if (immediately) runSearch(q);
    else timer.current = setTimeout(() => runSearch(q), SEARCH_DEBOUNCE_MS);
  }

  function change(value: string) {
    setQuery(value);
    start(value, false);
  }

  function loadMore() {
    const current = ticket.current;
    if (!nextCursor || flight.current === current) return;
    flight.current = current;
    setMore("busy");
    latest.current
      .fetch(searched.current, nextCursor)
      .then((page) => {
        if (current !== ticket.current) return;
        setResults((known) => {
          const seen = new Set(known.map((hit) => hit.id));
          return [...known, ...page.items.filter((hit) => !seen.has(hit.id))];
        });
        setNextCursor(page.next_cursor);
        setMore("idle");
      })
      .catch(() => {
        if (current === ticket.current) setMore("failed");
      })
      .finally(() => {
        if (flight.current === current) flight.current = undefined;
      });
  }

  return {
    query,
    phase,
    results,
    nextCursor,
    more,
    change,
    loadMore,
    retry: () => {
      setPhase("loading");
      runSearch(searched.current);
    },
    rerun: () => start(query, true),
  };
}

export function SearchSheet<T extends { id: string }>({
  title,
  words,
  locale,
  search,
  busy,
  maxLength = SEARCH_MAX_LENGTH,
  inputRef,
  onClose,
  renderHit,
  groupOf,
  before,
  empty,
  footer,
}: {
  /** The sheet's title, and the search field's visible label. */
  title: string;
  words: {
    /** The × button's accessible name. */
    close: string;
    placeholder?: string;
    /** Shown while the search is idle. */
    hint: string;
    loading: string;
    forbidden?: string;
    noMatches: (query: string) => string;
    /** The "Show more" button. */
    more: string;
  };
  /** For the retry notice. */
  locale: string;
  search: SheetSearch<T>;
  /** The caller's write is running: the close button is off. */
  busy: boolean;
  maxLength?: number;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** Escape and ×. */
  onClose: () => void;
  /** The content of one hit's list item (the sheet draws the item). */
  renderHit: (hit: T) => ReactNode;
  /** The heading a hit stands under, when the hits are of several kinds; hits of one kind must follow each other. */
  groupOf?: (hit: T) => string;
  /** Under the title row, before the hits: a segment, a create row. */
  before?: ReactNode;
  /** What follows "no matches", for example a create row. */
  empty?: (query: string) => ReactNode;
  /** The caller's own failure line, last among the hits. */
  footer?: ReactNode;
}) {
  const inputId = useId();
  const hintId = useId();
  const { query, phase, results, nextCursor, more } = search;
  const q = query.trim();
  return (
    <KeyScope
      className="sk-search-sheet"
      aria-busy={busy || undefined}
      onEscape={onClose}
    >
      <div className="sk-search-sheet__head">
        <label htmlFor={inputId} className="sk-search-sheet__title">
          {title}
        </label>
        <button
          type="button"
          className="sk-iconbtn sk-search-sheet__close"
          aria-label={words.close}
          disabled={busy}
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </div>
      {before && <div className="sk-search-sheet__before">{before}</div>}
      {/* The field comes before the hits for the keyboard and screen readers; the sheet draws it at its foot. */}
      <div className="sk-search-sheet__field">
        <span className="sk-search-sheet__glyph" aria-hidden="true">
          <SearchIcon />
        </span>
        <input
          id={inputId}
          ref={inputRef}
          className="sk-createfield__input"
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder={words.placeholder}
          value={query}
          maxLength={maxLength}
          aria-describedby={phase === "idle" ? hintId : undefined}
          onChange={(event) => search.change(event.target.value)}
          // The search runs as it is typed; Enter must not submit a form the sheet stands in.
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
      </div>
      <div className="sk-search-sheet__results">
        {phase === "idle" && (
          <p id={hintId} className="sk-search-sheet__note">
            {words.hint}
          </p>
        )}
        {phase === "loading" && (
          <p role="status" className="sk-search-sheet__note">
            {words.loading}
          </p>
        )}
        {phase === "forbidden" && words.forbidden && (
          <p className="sk-search-sheet__note">{words.forbidden}</p>
        )}
        {phase === "error" && (
          <ErrorNotice placement="row" locale={locale} onRetry={search.retry} />
        )}
        {phase === "ready" && results.length > 0 && (
          <Hits
            results={results}
            renderHit={renderHit}
            groupOf={groupOf}
            id={inputId}
          />
        )}
        {phase === "ready" && results.length === 0 && (
          <>
            <p className="sk-search-sheet__note">{words.noMatches(q)}</p>
            {empty?.(q)}
          </>
        )}
        {phase === "ready" && more === "busy" && (
          <p role="status" className="sk-search-sheet__note">
            {words.loading}
          </p>
        )}
        {phase === "ready" && more === "failed" && (
          <ErrorNotice
            placement="row"
            locale={locale}
            onRetry={search.loadMore}
          />
        )}
        {phase === "ready" && nextCursor && more !== "failed" && (
          <button
            type="button"
            className="sk-btn sk-btn--quiet"
            disabled={more === "busy"}
            onClick={search.loadMore}
          >
            {words.more}
          </button>
        )}
        {footer}
      </div>
    </KeyScope>
  );
}

/** The hits as one list, or as one list under each heading. */
function Hits<T extends { id: string }>({
  results,
  renderHit,
  groupOf,
  id,
}: {
  results: readonly T[];
  renderHit: (hit: T) => ReactNode;
  groupOf?: (hit: T) => string;
  id: string;
}) {
  const list = (hits: readonly T[]) => (
    <ul className="sk-search-sheet__list">
      {hits.map((hit) => (
        <li key={hit.id}>{renderHit(hit)}</li>
      ))}
    </ul>
  );
  if (!groupOf) return list(results);
  const names = [...new Set(results.map(groupOf))];
  return names.map((name, at) => (
    <div key={name} role="group" aria-labelledby={`${id}-${at}`}>
      <p id={`${id}-${at}`} className="sk-search-sheet__group">
        {name}
      </p>
      {list(results.filter((hit) => groupOf(hit) === name))}
    </div>
  ));
}
