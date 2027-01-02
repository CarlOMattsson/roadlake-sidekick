/**
 * The rooms in the browser: the Sidekick shell and the rooms of the MCP app as they are, over WebRoomTransport. No view
 * is made here. The page opens on the review of a triage run, which has the strip's first cell, and Work and Contacts
 * are a step away: the rooms whose tools the server answers (web-tools.ts), and no other.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import { appLocale, type AppLocale } from "@/features/mcp-apps/app-locale";
import type { NavEntry } from "@/features/mcp-apps/nav-state";
import {
  OpenViewContext,
  type OpenViewReport,
} from "@/features/mcp-apps/open-view";
import {
  adapt,
  RoomHostContext,
  type RoomHost,
} from "@/features/mcp-apps/room-adapter";
import type { RoomProps } from "@/features/mcp-apps/room-types";
import type { RoomId } from "@/features/mcp-apps/router";
import {
  SidekickShell,
  type RoomRegistry,
} from "@/features/mcp-apps/sidekick-shell";
import { TaskMarksContext } from "@/features/mcp-apps/task-marks";
import { ShortcutHelpOpenerContext } from "@/features/mcp-apps/ui/shortcut-registry";
import { ContactsRoom } from "@/features/work-app/contacts/contacts-room";
import { WorkRoom } from "@/features/work-app/room";
import { AskClaude } from "./ask-claude";
import { MarkBar, MarkKeys, useMarksOnWide, useTaskMarks } from "./mark-tasks";
import { MarkedTasks } from "./marked-tasks";
import { PageBar } from "./page-bar";
import { useBrowserBack } from "./use-browser-back";
import { useOpenView } from "./use-open-view";
import { useWebLive } from "./use-web-live";
import { webLabelsFor } from "./web-labels";
import type { WebRoomTransport } from "./web-transport";

/** The rooms of the page, in the strip's order. `start` is the review. */
export const WEB_ROOMS = ["start", "work", "contacts"] as const;
const NO_MORE_ROOMS = [] as const;

/** Work's views but the review, which has a cell of its own. */
const VIEWS: NonNullable<RoomHost["availableViews"]> = {
  work: ["agenda", "board", "hierarchy"],
};

/** What the server's tools give: local navigation, and no model to message. */
const FEATURES = { serverTools: true, message: false, openLinks: false };

/** A view of its own, and not the room's root: a review stands alone, with no list beside it. */
const REVIEW: NavEntry = { room: "start", view: "triage" };

/** Where the review leaves its way to the shell's keyboard help, for the page's row. */
const helpOpener: { open?: () => void } = {};

/** The review as the page's first room: Work's own view of it. */
function ReviewRoom(props: RoomProps) {
  const help = useContext(ShortcutHelpOpenerContext);
  useEffect(() => {
    helpOpener.open = help?.open;
  }, [help]);
  return <WorkRoom {...props} view="triage" />;
}

const MarksContext = createContext<MarkedTasks | undefined>(undefined);

/** Work, with Tasks that can be marked in its lists and on the pages opened beside them. */
function MarkingWorkRoom(props: RoomProps) {
  const marks = useContext(MarksContext)!;
  const locale = appLocale();
  return (
    <TaskMarksContext.Provider value={useTaskMarks(marks, locale)}>
      <WorkRoom {...props} />
      <MarkKeys marks={marks} layer={props.view ?? "list"} locale={locale} />
    </TaskMarksContext.Provider>
  );
}

/** A room the server has no tools for: it has no cell, and no link leads to it. */
const Closed = () => null;

const ROOMS: RoomRegistry = {
  start: adapt(ReviewRoom),
  work: adapt(MarkingWorkRoom),
  contacts: adapt(ContactsRoom),
  journal: Closed,
  shopping: Closed,
  communications: Closed,
  library: Closed,
  control: Closed,
};

export function SignedInRooms({
  transport,
  locale,
  onLocale,
  live,
  lost,
  refreshed,
  signOutFailed,
  onSignOut,
  onUnsaved,
}: {
  transport: WebRoomTransport;
  locale: AppLocale;
  onLocale: (locale: AppLocale) => void;
  /** False while the owner has to sign in again: nothing is asked of the server. */
  live: boolean;
  /** The server does not answer now. */
  lost: boolean;
  /** Raised when all the rooms should read again (a new sign-in). */
  refreshed: number;
  signOutFailed: boolean;
  onSignOut: () => void;
  /** Told whether something typed in the rooms is not saved. */
  onUnsaved: (holds: boolean) => void;
}) {
  const [room, setRoom] = useState<RoomId>("start");
  const [news, setNews] = useState(0);
  const onNews = useCallback(() => setNews((n) => n + 1), []);
  const reviewing = room === "start";
  useWebLive(transport, live && !reviewing, onNews);
  const registerBack = useBrowserBack();
  const openView = useOpenView(live);
  const { reporter } = openView;
  const [marks] = useState(() => new MarkedTasks());
  useMarksOnWide(marks);
  const [asking, setAsking] = useState(false);
  const ask = useCallback(() => setAsking(true), []);
  useEffect(
    () => marks.subscribe(() => reporter.setMarked(marks.marked().ids)),
    [marks, reporter],
  );
  const report = useCallback<OpenViewReport>(
    (part, value) => {
      if (part === "tab") marks.show(value);
      reporter.setPart(part, value);
    },
    [marks, reporter],
  );

  const { app, titles } = webLabelsFor(locale);
  const title = titles[room as (typeof WEB_ROOMS)[number]];
  useEffect(() => {
    document.title = `${title} · ${app}`;
  }, [title, app]);

  const host = useMemo<RoomHost>(
    () => ({
      transport,
      fullscreenAvailable: () => false,
      onExpand: () => undefined,
      availableViews: VIEWS,
    }),
    [transport],
  );
  return (
    <RoomHostContext.Provider value={host}>
      <PageBar
        locale={locale}
        onLocale={onLocale}
        // The review says so itself, beside what it stops.
        lost={lost && !reviewing}
        signOutFailed={signOutFailed}
        shared={openView.shared}
        onShare={openView.share}
        onAsk={ask}
        onKeys={() => helpOpener.open?.()}
        onSignOut={onSignOut}
      />
      <main>
        <OpenViewContext.Provider value={report}>
          <MarksContext.Provider value={marks}>
            <SidekickShell
              locale={locale}
              rooms={ROOMS}
              start={REVIEW}
              full
              features={FEATURES}
              primaryRooms={WEB_ROOMS}
              moreRooms={NO_MORE_ROOMS}
              registerBack={registerBack}
              onRoom={setRoom}
              onEntry={reporter.setEntry}
              onUnsaved={onUnsaved}
              staleTick={news + refreshed}
            />
          </MarksContext.Provider>
        </OpenViewContext.Provider>
      </main>
      <MarkBar
        marks={marks}
        locale={locale}
        shared={openView.shared}
        onShare={openView.share}
        onAsk={ask}
      />
      {asking ? (
        <AskClaude
          locale={locale}
          marked={openView.shared ? marks.marked().ids.length : 0}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </RoomHostContext.Provider>
  );
}
