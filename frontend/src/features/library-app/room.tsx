/**
 * The Library room (room contract: mcp-apps/room-types.ts): what the owner saves to read, the wiki pages Claude writes
 * from it, and how far the reading has come. The room is opt-in. Its views:
 *
 * - root and `list`, full: the lists (LibraryHome). Inline, `list` is the answer of a list or a search as a card.
 * - `item`: one source to read (ItemView), the detail beside the lists in a wide frame; inline, its card.
 * - `saved`: the receipt card of a save; in the full view, the source.
 * - `page`: one wiki page (PageView), a detail too; inline, its card.
 * - `settings`: the library was switched on or off, as a card; in the full view, the lists.
 *
 * Every read and write goes through `props.transport` (the host's tools/call): no credential and no request of its
 * own. What a source says is third-party text: plain text, or the safe Markdown renderer (markdown-view.tsx).
 */
import { useCallback, useMemo, useState } from "react";

import { appLocale } from "../mcp-apps/app-locale";
import { roomEnabled } from "../mcp-apps/enabled-rooms";
import type {
  HostSettingsEntry,
  RoomProps,
  RoomTarget,
} from "../mcp-apps/room-types";
import { controlEntry } from "../mcp-apps/ui/control-entry";
import { AppFrame } from "../mcp-apps/ui/layout";
import { ErrorNotice } from "../mcp-apps/ui/states";
import {
  isLibraryItem,
  isLibraryList,
  isLibraryPage,
  isLibrarySearch,
  isLibrarySettings,
  recordId,
} from "./contract";
import type { LibraryTab } from "./home-head";
import { ItemCard, ListCard, PageCard, SettingsCard } from "./inline-cards";
import { ItemView } from "./item-view";
import { libraryLabelsFor } from "./labels";
import { LibraryHome } from "./library-home";
import { PageView } from "./page-view";
import { createLibraryTransport } from "./transport";
import "../mcp-apps/ui/tokens.css";
import "../mcp-apps/ui/family.css";
import "./library.css";

/** The tab that shows what a list's card showed. */
function tabOf(initial: unknown): LibraryTab {
  if (!isLibraryList(initial)) return "reading";
  if (initial.view === "topics") return "topics";
  return initial.view === "all" ? "all" : "reading";
}

export function LibraryRoom(props: RoomProps) {
  const { transport, onNavigate, view, mode } = props;
  const locale = appLocale();
  const t = libraryLabelsFor(locale);
  const api = useMemo(() => createLibraryTransport(transport), [transport]);
  const initial = props.initialError ? undefined : props.initial;
  const full = mode === "full";
  // An inline card whose result was an error reads its record again by the id the call named.
  const [again, setAgain] = useState(false);

  const control: HostSettingsEntry | undefined = useMemo(() => {
    if (props.hostSettings) return props.hostSettings;
    if (!onNavigate || !roomEnabled("control")) return undefined;
    const entry = controlEntry(locale);
    return { label: entry.label, onOpen: () => onNavigate(entry.target) };
  }, [props.hostSettings, onNavigate, locale]);

  const openLink = transport.openLink;
  const onOpenLink = useCallback(
    (url: string) => void openLink?.(url),
    [openLink],
  );
  const links = openLink ? { onOpenLink } : {};

  const key = view === "page" ? "page" : "item";
  const id =
    view === "item" || view === "saved" || view === "page"
      ? (recordId(initial, key) ?? props.toolArgs?.id)
      : undefined;
  const detail =
    id === undefined ? null : view === "page" ? (
      <PageView
        key={id}
        api={api}
        t={t}
        id={id}
        initial={isLibraryPage(initial) ? initial : undefined}
        refreshKey={props.refreshKey}
        onNavigate={onNavigate}
        sendMessage={props.sendMessage}
        {...links}
      />
    ) : (
      <ItemView
        key={id}
        api={api}
        t={t}
        id={id}
        initial={isLibraryItem(initial) ? initial : undefined}
        refreshKey={props.refreshKey}
        onNavigate={onNavigate}
        onBack={props.onBack}
        sendMessage={props.sendMessage}
        {...links}
      />
    );

  if (full)
    return (
      <AppFrame mode="full">
        {detail ? (
          <section className="sidekick-library" aria-label={t.title}>
            {detail}
          </section>
        ) : (
          <LibraryHome
            api={api}
            t={t}
            initialTab={tabOf(initial)}
            refreshKey={props.refreshKey}
            control={control}
            onNavigate={onNavigate}
            sendMessage={props.sendMessage}
          />
        )}
      </AppFrame>
    );

  /** The full view, from a card: fullscreen where the host offers it, else the shell expands in place. */
  const onOpen =
    props.fullscreenAvailable === true
      ? (target?: RoomTarget) =>
          void transport.requestDisplayMode("fullscreen").then(
            (granted) => {
              if (granted === "fullscreen")
                props.onModeGranted?.("full", target);
            },
            () => undefined,
          )
      : props.onModeGranted &&
        ((target?: RoomTarget) => props.onModeGranted?.("full", target));

  return (
    <section className="sidekick-library" aria-label={t.title}>
      <AppFrame mode="inline">
        {isLibraryList(initial) || isLibrarySearch(initial) ? (
          <ListCard result={initial} t={t} onOpen={onOpen} />
        ) : isLibraryItem(initial) ? (
          <ItemCard
            api={api}
            t={t}
            result={initial}
            saved={view === "saved"}
            onOpen={onOpen}
          />
        ) : isLibraryPage(initial) ? (
          <PageCard result={initial} t={t} onOpen={onOpen} />
        ) : isLibrarySettings(initial) ? (
          <SettingsCard
            enabled={initial.settings.enabled}
            t={t}
            onOpen={onOpen}
          />
        ) : detail && again ? (
          detail
        ) : (
          <ErrorNotice
            locale={locale}
            placement="card"
            subject={view ? `library:${view}` : "library"}
            onRetry={detail ? () => setAgain(true) : undefined}
          />
        )}
      </AppFrame>
    </section>
  );
}
