import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { ErrorNotice, Skeleton } from "../mcp-apps/ui/states";
import { Tabs } from "../mcp-apps/ui/tabs";
import { ViewTabs } from "../mcp-apps/ui/view-tabs";
import { RoomHead } from "../mcp-apps/ui/room-head";
import { BackHeader } from "../mcp-apps/ui/back-header";
import { useBackClaim } from "../mcp-apps/unsaved-guard";
import { ChevronRightIcon } from "../mcp-apps/ui/icons";
import { LicenseRow } from "../mcp-apps/license-mark";
import { UpdateReminderRow } from "../mcp-apps/update-reminder";
import type { RoomTarget } from "../mcp-apps/room-types";
import { AiUsageRow } from "./ai-usage-row";
import { ConnectionsView } from "./connections-view";
import type { ControlLabels } from "./labels";
import { HistoryView } from "./history-view";
import { MemoryView } from "./memory-view";
import { TrashView } from "./trash-view";
import { useTabBand } from "./use-tab-band";
import type {
  ActivityList,
  ChangesList,
  ConnectionList,
  ConnectionsRead,
  ControlTransport,
  MemoryStatus,
  TrashList,
} from "./transport";
import "../mcp-apps/ui/tokens.css";
import "./control.css";

export type ControlViewName = "trash" | "history" | "memory" | "connections";
/** The History tab holds two parts, changes and activity; each is read through its own tool. */
export type ControlData = {
  trash?: TrashList;
  changes?: ChangesList;
  memory?: MemoryStatus;
  activity?: ActivityList;
  connections?: ConnectionsRead;
};

/** The card's three tabs. Connections is a view of its own, reached from the card's head line, not a tab. */
type ControlTab = Exclude<ControlViewName, "connections">;
const TAB_ORDER: readonly ControlTab[] = ["trash", "history", "memory"];
const VIEW_ORDER: readonly ControlViewName[] = [...TAB_ORDER, "connections"];

/** The letter of each tab after `g` (desktop spec 2.6): Borttaget, Historik, Minne. */
const VIEW_KEYS: Record<ControlTab, string> = {
  trash: "b",
  history: "h",
  memory: "m",
};

function isTab(view: ControlViewName): view is ControlTab {
  return view !== "connections";
}

/**
 * The view a room target names: the tab names ("memory", "history", "trash", "connections") and the tools' own, where
 * list_recent_changes ("changes") and list_assistant_activity ("activity") both open History. An unknown or missing
 * name gives undefined.
 */
export function controlViewNamed(name: string | undefined) {
  const tab = name === "changes" || name === "activity" ? "history" : name;
  return VIEW_ORDER.find((view) => view === tab);
}

/**
 * Which view a tool result belongs to, from its shape: list_trash has items and has_more,
 * list_recent_changes has changes, get_memory_status has settings and provider, and
 * list_assistant_activity has items and next_cursor whose entries carry source, state and operation, and
 * list_connections has items and truncated whose entries carry kind, status and capabilities.
 * Changes and activity are both the History view; the data says which part arrived.
 * Anything else (an error answer, another tool) is not for this app and gives undefined.
 */
export function viewOf(
  structured: unknown,
):
  | { view: "trash"; data: TrashList }
  | { view: "memory"; data: MemoryStatus }
  | { view: "history"; data: ControlData }
  | { view: "connections"; data: ConnectionList }
  | undefined {
  if (typeof structured !== "object" || structured === null) return undefined;
  const value = structured as Record<string, unknown>;
  if (
    Array.isArray(value.items) &&
    typeof value.truncated === "boolean" &&
    value.items.every(isConnection)
  )
    return { view: "connections", data: structured as ConnectionList };
  if (
    typeof value.settings === "object" &&
    value.settings !== null &&
    typeof value.provider === "string" &&
    Array.isArray(value.sources)
  )
    return { view: "memory", data: structured as MemoryStatus };
  if (Array.isArray(value.changes))
    return { view: "history", data: { changes: structured as ChangesList } };
  if (Array.isArray(value.items) && typeof value.has_more === "boolean")
    return { view: "trash", data: structured as TrashList };
  if (
    Array.isArray(value.items) &&
    "next_cursor" in value &&
    value.items.every(isActivityEntry)
  )
    return { view: "history", data: { activity: structured as ActivityList } };
  return undefined;
}

/** The data keys a view is made of: History is the changes and the activity. */
export function partsOf(name: ControlViewName): (keyof ControlData)[] {
  return name === "history" ? ["changes", "activity"] : [name];
}

function isConnection(item: unknown): boolean {
  if (typeof item !== "object" || item === null) return false;
  const entry = item as Record<string, unknown>;
  return (
    typeof entry.kind === "string" &&
    typeof entry.status === "string" &&
    Array.isArray(entry.capabilities)
  );
}

function isActivityEntry(item: unknown): boolean {
  if (typeof item !== "object" || item === null) return false;
  const entry = item as Record<string, unknown>;
  return (
    typeof entry.source === "string" &&
    typeof entry.state === "string" &&
    typeof entry.operation === "string" &&
    typeof entry.summary === "string"
  );
}

/**
 * The Control card: tabs between Trash, History, Memory and Connections, and the chosen view below.
 * The tool that opened the app decides the first view; the others are read through their own
 * existing tools the first time they are chosen, and kept for the life of the card (each view reads
 * again after its own actions). Reading a view never blocks the others.
 */
export function ControlApp({
  transport,
  labels,
  initialView,
  initialData,
  refreshKey,
  now,
  sendMessage,
  onModelContext,
  onOpen,
  onOpenFull,
  onSwitchPhone,
  titled = true,
  heading = false,
  shellBack = true,
}: {
  transport: ControlTransport;
  labels: ControlLabels;
  initialView: ControlViewName;
  initialData: ControlData;
  /**
   * Draws the app's name above the switch. The full view turns it off: the shell names the room there
   * (its BackHeader title, or the active segment of the strip), so the name is not drawn twice.
   */
  titled?: boolean;
  /**
   * Draws the name as the view's title (`control`, --sk-type-title) under the shell's Back row, as a detail view's
   * title, instead of the card's kicker. The full view sets it (designsystem §3).
   */
  heading?: boolean;
  /**
   * The shell draws a Back row above the full view (the room has `onBack`). False where Control is the root of the
   * stack (the phone): then Connections draws its own Back row to the tabs, and the system Back goes there too, not
   * out of the app.
   */
  shellBack?: boolean;
  /**
   * Changes when the data should be read again (room-types). The value at mount is not a request.
   * A change reads the view on screen again, in place: the tab and the views' own state stay.
   */
  refreshKey?: number;
  now?: () => Date;
  /** The host's chat function (room-types); absent when the host has none, so an empty state's example is plain text. */
  sendMessage?: (text: string) => Promise<boolean>;
  /**
   * Tells the host model, in one generic sentence, that the owner changed something in the card.
   * Never a title or content (see docs/decisions/log.md D-058: logs and telemetry never carry user content). Without a host that supports it, this does nothing.
   */
  onModelContext?: (summary: string) => void;
  /** A link to a record in another room (room-types `onNavigate`); absent: the card offers no links. */
  onOpen?: (target: RoomTarget) => void;
  /**
   * Opens the fullscreen view on a tab: the inline card's one main link ("Öppna Borttaget ›"). Absent: the card has no
   * link, and lists all the rows of a tab.
   */
  onOpenFull?: (view: ControlViewName) => void;
  /** Opens the phone's screen about switching to a new one (connections-view.tsx). */
  onSwitchPhone?: () => void;
}) {
  // Connections only where the host has list_connections (the phone does not).
  const [view, setView] = useState<ControlViewName>(
    isTab(initialView) || transport.connections ? initialView : "trash",
  );
  // The tab Back leads to from Connections: the one the owner came from, Borttaget when Claude opened Connections.
  const [lastTab, setLastTab] = useState<ControlTab>(
    isTab(initialView) ? initialView : "trash",
  );
  const connectionsEntry = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useTabBand(card, `${view}:${heading}`);
  // Set by the owner's own step into or out of Connections: the focus follows it (the button pressed is gone).
  const moveFocus = useRef(false);
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(false);
  // False, or what the failed read threw: the notice names the connection only when it may be that.
  const [failed, setFailed] = useState<false | { cause: unknown }>(false);
  // The inline card's main link opens the fullscreen view on the tab on screen; the full view has no such link.
  const openFull = !heading && onOpenFull ? () => onOpenFull(view) : undefined;
  // The newest read wins: choosing another view while one loads drops the older answer.
  const newest = useRef(0);
  const remember = useCallback(
    <K extends keyof ControlData>(name: K, value: ControlData[K]) =>
      setData((current) =>
        current[name] === value ? current : { ...current, [name]: value },
      ),
    [],
  );
  const onTrash = useCallback(
    (v: TrashList) => remember("trash", v),
    [remember],
  );
  const onChanges = useCallback(
    (v: ChangesList) => remember("changes", v),
    [remember],
  );
  const onMemory = useCallback(
    (v: MemoryStatus) => remember("memory", v),
    [remember],
  );
  const onConnections = useCallback(
    (v: ConnectionsRead) => remember("connections", v),
    [remember],
  );

  /** Reads a view; History is two reads in parallel, all of them or only the parts still missing. */
  async function read(name: ControlViewName, all = true) {
    const mine = ++newest.current;
    setLoading(true);
    setFailed(false);
    const readers: Record<keyof ControlData, () => Promise<unknown>> = {
      trash: transport.trash,
      changes: transport.changes,
      memory: transport.memoryStatus,
      activity: transport.activity,
      connections: () =>
        transport.connections
          ? transport.connections()
          : Promise.reject(new Error("The host has no list_connections.")),
    };
    const parts = partsOf(name).filter((p) => all || data[p] === undefined);
    const results = await Promise.allSettled(
      parts.map(async (p) => [p, await readers[p]()] as const),
    );
    if (mine !== newest.current) return;
    const fresh: Record<string, unknown> = {};
    for (const r of results)
      if (r.status === "fulfilled") fresh[r.value[0]] = r.value[1];
    // One part failing is not an error while the other reads, or is already there: the view shows what it has.
    const held = !all && partsOf(name).some((p) => data[p] !== undefined);
    if (!held && Object.keys(fresh).length === 0)
      setFailed({
        cause: (results[0] as PromiseRejectedResult | undefined)?.reason,
      });
    else setData((current) => ({ ...current, ...fresh }));
    setLoading(false);
  }

  // A card mounted without data (a hidden room) reads its first view for itself.
  const readInitial = useEffectEvent(() => {
    if (partsOf(view).some((p) => initialData[p] === undefined))
      void read(view, false);
  });
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first read of a card mounted without data sets its loading state by design.
    readInitial();
  }, []);

  // A changed refreshKey after mount reads the view on screen again. The answer only replaces the data.
  const refreshed = useRef(refreshKey);
  const readCurrent = useEffectEvent(() => void read(view));
  useEffect(() => {
    if (refreshKey === refreshed.current) return;
    refreshed.current = refreshKey;
    readCurrent();
  }, [refreshKey]);

  function choose(next: ControlViewName) {
    if (next === view) return;
    if (isTab(next)) setLastTab(next);
    setView(next);
    if (partsOf(next).some((p) => data[p] === undefined))
      void read(next, false);
    else {
      newest.current++;
      setLoading(false);
      setFailed(false);
    }
  }

  /** Into Connections with the focus on its Back; out of it to the tab, with the focus on the entry that opened it. */
  function openConnections() {
    moveFocus.current = true;
    choose("connections");
  }
  function leaveConnections() {
    moveFocus.current = true;
    choose(lastTab);
  }
  // Connections drawn with its own Back row (the card, or a full view with no shell Back above) takes the system Back
  // too, so the phone's Back leads to the tabs as the row does, instead of leaving the app.
  const ownBack = view === "connections" && (!heading || !shellBack);
  useBackClaim(ownBack ? leaveConnections : undefined);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    if (view === "connections")
      card.current
        ?.querySelector<HTMLButtonElement>(".sk-back-header__back")
        ?.focus();
    else connectionsEntry.current?.focus();
  }, [view]);

  const options = TAB_ORDER.map((value) => ({
    value,
    label: labels.views[value],
  }));
  // The full view's tabs give way to the view picker ("Borttaget ⌄") when the three do not fit on one line (320 px at
  // large text), as Work's do; the card keeps its tabs, which wrap.
  const tabs = heading ? (
    <ViewTabs
      label={labels.title}
      options={options}
      value={isTab(view) ? view : lastTab}
      onChange={choose}
    />
  ) : (
    <Tabs
      label={labels.title}
      options={options}
      value={isTab(view) ? view : null}
      onChange={choose}
      fit="equal"
    />
  );
  // "Anslutningar ›" on the card's head line, beside its name, so it costs the tabs no height. Only where the host has
  // the tool.
  const entry = transport.connections ? (
    <button
      ref={connectionsEntry}
      type="button"
      className="control-connections-entry"
      onClick={openConnections}
    >
      {labels.connectionsTitle}
      <ChevronRightIcon />
    </button>
  ) : null;
  const named = heading ? (
    <h2 className="control-title">{labels.title}</h2>
  ) : titled ? (
    <p className="sk-eyebrow">{labels.title}</p>
  ) : null;
  return (
    <section className="sidekick-control" aria-label={labels.title}>
      <div className="control-card sk-card" ref={card}>
        {/* Fullscreen: the shell's Back row names the room where it leads, and the view's title `control` stands under
            it as a detail view's, then the tabs; "Anslutningar ›" sits at the end of that name's line. Connections is
            one step below the tabs: in the card a Back row to them, named by the card, and its title; fullscreen only
            its title when the shell's Back row is already there (two Back rows stacked read as one too many), else its
            own Back row as in the card (the phone, where Control is the root and has no Back above). */}
        {ownBack ? (
          <BackHeader
            label={labels.title}
            onBack={leaveConnections}
            title={labels.connectionsTitle}
          />
        ) : view === "connections" ? (
          // Fullscreen under the shell's Back row: that row is the one way back, so the view only adds its title.
          <h2 className="control-title">{labels.connectionsTitle}</h2>
        ) : entry ? (
          <div className="control-headline">
            {named}
            {entry}
          </div>
        ) : (
          named
        )}
        {/* Fullscreen: the tabs are the room head (ui/room-head.tsx), in the shell's row in a wide frame; in place they
            stand as they are, with no tools of their own. */}
        {view === "connections" ? null : heading ? (
          <RoomHead
            scope="sidekick-control"
            tools={false}
            keysTitle={labels.title}
            views={TAB_ORDER.map((value) => ({
              key: VIEW_KEYS[value],
              label: labels.views[value],
              onChoose: () => choose(value),
            }))}
            tabs={tabs}
          />
        ) : (
          tabs
        )}
        <div className="control-body" aria-busy={loading}>
          {failed ? (
            <ErrorNotice
              locale={labels.locale}
              subject={`control:${view}`}
              cause={failed.cause}
              onRetry={() => void read(view)}
            />
          ) : !partsOf(view).some((p) => data[p] !== undefined) ? (
            <Skeleton loading={loading} />
          ) : view === "trash" && data.trash ? (
            <TrashView
              initial={data.trash}
              transport={transport}
              labels={labels}
              now={now}
              onData={onTrash}
              onModelContext={onModelContext}
              onOpen={onOpen}
              onOpenFull={openFull}
              full={heading}
            />
          ) : view === "history" ? (
            <HistoryView
              changes={data.changes}
              activity={data.activity}
              transport={transport}
              labels={labels}
              now={now}
              onData={onChanges}
              sendMessage={sendMessage}
              onModelContext={onModelContext}
              onOpen={onOpen}
              onOpenFull={openFull}
              full={heading}
            />
          ) : view === "memory" && data.memory ? (
            <MemoryView
              initial={data.memory}
              transport={transport}
              labels={labels}
              onData={onMemory}
              onModelContext={onModelContext}
              onOpenFull={openFull}
              onOpen={onOpen}
              recall={heading}
            />
          ) : view === "connections" && data.connections ? (
            <ConnectionsView
              initial={data.connections}
              transport={transport}
              labels={labels}
              now={now}
              onData={onConnections}
              onModelContext={onModelContext}
              onOpenFull={openFull}
              onSwitchPhone={onSwitchPhone}
              full={heading}
            />
          ) : null}
        </div>
        {/* The instance's settings live here: the AI cost (only where it is switched on) and the update reminder are
            rows of the full view. */}
        {heading && (
          <AiUsageRow
            transport={transport}
            locale={labels.locale}
            refreshKey={refreshKey}
          />
        )}
        {heading && <UpdateReminderRow locale={labels.locale} now={now} />}
        {/* The license row comes last, after the update row (see docs/decisions/log.md D-083: license terms): the coin of every room leads here. */}
        {heading && <LicenseRow locale={labels.locale} />}
      </div>
    </section>
  );
}
