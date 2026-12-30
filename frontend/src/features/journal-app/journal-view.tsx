import { useContext, useState } from "react";
import { DraftFrame } from "./draft-review";
import type { JournalLabels } from "./labels";
import type { JournalFrame, JournalTransport } from "./transport";
import type { HostSettingsEntry, RoomTarget } from "../mcp-apps/room-types";
import { roomEnabled } from "../mcp-apps/enabled-rooms";
import { controlEntry } from "../mcp-apps/ui/control-entry";
import { appLocale } from "../mcp-apps/app-locale";
import { RoomSurfaceContext } from "../mcp-apps/ui/room-context";
import { ownerToday } from "../mcp-apps/app-timezone";
import { weekStart } from "./dates";
import { DayFrame } from "./day-frame";
import { EntryFrame } from "./entry-frame";
import type { ControlView } from "./entry-info";
import { SourceFrame } from "./source-frame";
import { PendingFrame } from "./pending-frame";
import { WeekFrame } from "./week-frame";
import "./journal.css";

/**
 * The room link of a frame that the view would open on its own stack. Day and pending frames have no
 * link: they stay inside the room.
 */
function routeOf(frame: JournalFrame): RoomTarget | undefined {
  switch (frame.kind) {
    case "entry":
      return { room: "journal", view: "entry", id: frame.id };
    case "draft":
      return { room: "journal", view: "draft", id: frame.id };
    case "source":
      return { room: "journal", view: "source", id: frame.id };
    default:
      return undefined;
  }
}

/** Both hosts use the same UI. The transport alone decides how data is read. */
export function JournalView({
  transport,
  initial,
  labels: t,
  fullscreen = false,
  allEntries = false,
  onOpenContact,
  onOpenProject,
  onOpenTask,
  onOpenMatter,
  onRoute,
  refreshKey,
  onTellClaude,
  hostSettings,
}: {
  transport: JournalTransport;
  initial?: JournalFrame;
  labels: JournalLabels;
  /** Day shortcuts `[`, `]` and `t` work only in fullscreen. Inline views have none. */
  fullscreen?: boolean;
  /** A day opened inline from its glance shows every entry at once, not the first three. */
  allEntries?: boolean;
  /** Absent: contact chips are plain names. Present: a contact chip is a button that opens the contact. */
  onOpenContact?: (link: { id: string; label: string | null }) => void;
  /** Absent: project chips are plain names. Present: a project chip is a button that opens the project. */
  onOpenProject?: (link: { id: string; label: string | null }) => void;
  /** Absent: the saved entry shows no task buttons. Present: each created task gets an "Open the task" button. */
  onOpenTask?: (id: string) => void;
  /** Present where the shell can open the Communications room: a matter in «Kommunikation» opens it. Absent: plain text. */
  onOpenMatter?: (id: string) => void;
  /**
   * Present (the shell's navigation): entries, drafts and originals open through it, not on the view's own
   * stack, so the shell's Back goes back. Absent: the view keeps its own stack and its own Back.
   */
  onRoute?: (target: RoomTarget) => void;
  /** Changes when the room should read again in place (a write elsewhere). The value at mount is not a request. */
  refreshKey?: number;
  /**
   * Present when the host can put a message in the conversation: an empty day then offers "Tell Claude about the
   * day", and a day with entries "+ Tell Claude more". Called with the message to send, or nothing for the default.
   */
  onTellClaude?: (text?: string) => void;
  /** The host's own settings (the phone): the day view's ⋯ ends with them instead of Control. */
  hostSettings?: HostSettingsEntry;
}) {
  // Drawn inside the Sidekick shell, the shell names the room: the app name stays for assistive technology only.
  const { framed } = useContext(RoomSurfaceContext);
  const [seen, setSeen] = useState(initial);
  const [stack, setStack] = useState<JournalFrame[]>(() =>
    initial ? [initial] : [],
  );
  // Bumped on every reset so a re-opened root always starts from fresh frames.
  const [session, setSession] = useState(0);
  // Bumped on every push or pop; a new frame moves focus to its heading only after a move.
  const [moves, setMoves] = useState(0);
  // Drafts the owner rejected or saved in this session; the pending list stops offering them.
  const [handled, setHandled] = useState<string[]>([]);
  // The Monday of the calendar week the owner switched to; absent: the day view. Kept here, not in a frame, so an
  // entry opened from the week and Back return to the same week.
  const [weekFrom, setWeekFrom] = useState<string>();
  // The week's + opens today's day with its form for a new entry open; the day takes that once, when it is drawn.
  const [compose, setCompose] = useState(false);
  // A new initial (a new tool result) replaces the whole navigation stack.
  if (initial !== seen) {
    setSeen(initial);
    setStack(initial ? [initial] : []);
    setSession((n) => n + 1);
    setMoves(0);
    setHandled([]);
    setWeekFrom(undefined);
    setCompose(false);
  }
  const top = stack.at(-1);
  function open(frame: JournalFrame) {
    const target = routeOf(frame);
    if (onRoute && target) {
      onRoute(target);
      return;
    }
    setStack((current) => [...current, frame]);
    setMoves((n) => n + 1);
  }
  /** A day that moved to a neighbouring date replaces itself, wherever it sits in the stack. */
  function replaceFrame(before: JournalFrame, after: JournalFrame) {
    setStack((current) =>
      current.includes(before)
        ? current.map((frame) => (frame === before ? after : frame))
        : current,
    );
  }
  function draftHandled(draftId: string) {
    setHandled((current) =>
      current.includes(draftId) ? current : [...current, draftId],
    );
  }
  function back() {
    setStack((current) =>
      current.length > 1 ? current.slice(0, -1) : current,
    );
    setMoves((n) => n + 1);
  }
  const control =
    hostSettings ??
    (fullscreen && onRoute && roomEnabled("control")
      ? {
          label: controlEntry(appLocale()).label,
          onOpen: () => onRoute(controlEntry(appLocale()).target),
        }
      : undefined);
  // The entry's information leads on to the Control room's memory view or Connections, where the room is on.
  const openControl =
    onRoute && roomEnabled("control")
      ? (view: ControlView) => onRoute({ room: "control", view })
      : undefined;
  /** The calendar week of the day shown; a day after today opens this week, as no later day is offered. */
  function showWeek(day: Extract<JournalFrame, { kind: "day" }>) {
    const today = ownerToday(day.page.owner_timezone);
    const date = day.page.journal_date;
    setWeekFrom(weekStart(date > today ? today : date));
    setMoves((n) => n + 1);
  }
  /**
   * Leaves the week view for the day view: on the day it showed, or, with `date`, on that day (read first, and the
   * week stays where it was if the read fails). `write` opens the day's form for a new entry.
   */
  function showDay(date?: string, write = false) {
    if (!top || top.kind !== "day") return;
    const before = top;
    const open = () => {
      setCompose(write);
      setWeekFrom(undefined);
      setMoves((n) => n + 1);
    };
    if (!date || date === before.page.journal_date) {
      open();
      return;
    }
    transport.getDay(date).then(
      (page) => {
        replaceFrame(before, { kind: "day", page });
        open();
      },
      () => undefined,
    );
  }
  /** A photo removed or taken back from the week: the day view's copy of that day is read again. */
  function rereadPhotosOf(date: string) {
    if (top?.kind !== "day" || top.page.journal_date !== date) return;
    const before = top;
    transport.getDay(date).then(
      (page) => replaceFrame(before, { ...before, page }),
      () => undefined,
    );
  }
  /** A tag chosen under the week's calendar opens the tagged list, which the day view holds. */
  function filterTags(tags: string[]) {
    if (!top || top.kind !== "day") return;
    replaceFrame(top, { ...top, tags });
    showDay();
  }
  /** Opens the neighbouring entry in the place of the one shown, so stepping builds no stack. */
  function stepEntry(id: string) {
    if (onRoute) {
      onRoute({ room: "journal", view: "entry", id, replace: true });
      return;
    }
    if (top) replaceFrame(top, { kind: "entry", id });
    setMoves((n) => n + 1);
  }
  return (
    <section
      className={
        fullscreen
          ? "sidekick-journal journal-fullscreen"
          : "sidekick-journal sk-card sk-card--root"
      }
      aria-label={t.title}
    >
      <header>
        <h1
          className={
            framed ? "sk-eyebrow journal-visually-hidden" : "sk-eyebrow"
          }
        >
          {t.title}
        </h1>
      </header>
      {stack.length > 1 && (
        <button
          type="button"
          className="journal-back sk-btn--quiet"
          onClick={back}
        >
          {t.back}
        </button>
      )}
      {!top && <p>{t.empty}</p>}
      {top?.kind === "day" && weekFrom && fullscreen && (
        <WeekFrame
          key={`${session}:${stack.length}:week`}
          frame={top}
          start={weekFrom}
          onStart={setWeekFrom}
          onShowDay={showDay}
          onAdd={
            transport.writeEntry
              ? () => showDay(ownerToday(top.page.owner_timezone), true)
              : undefined
          }
          onFilterTags={transport.listTaggedEntries ? filterTags : undefined}
          onOpenMatter={onOpenMatter}
          onPhotosChanged={rereadPhotosOf}
          transport={transport}
          labels={t}
          moves={moves}
          onOpen={open}
          refreshKey={refreshKey}
          control={control}
        />
      )}
      {top?.kind === "day" && !(weekFrom && fullscreen) && (
        <DayFrame
          key={`${session}:${stack.length}:day`}
          frame={top}
          onChange={(next) => replaceFrame(top, next)}
          transport={transport}
          labels={t}
          moves={moves}
          onOpen={open}
          fullscreen={fullscreen}
          allEntries={allEntries}
          refreshKey={refreshKey}
          onTellClaude={onTellClaude}
          control={control}
          onShowWeek={fullscreen ? () => showWeek(top) : undefined}
          onOpenMatter={onOpenMatter}
          startComposing={compose}
          onComposeStarted={() => setCompose(false)}
        />
      )}
      {top?.kind === "entry" && (
        <EntryFrame
          key={`${session}:${stack.length}:entry:${top.id}`}
          id={top.id}
          notice={top.notice}
          transport={transport}
          labels={t}
          moves={moves}
          onOpen={open}
          onOpenContact={onOpenContact}
          onOpenProject={onOpenProject}
          onOpenTask={onOpenTask}
          refreshKey={refreshKey}
          onStep={stepEntry}
          onOpenControl={openControl}
          fullscreen={fullscreen}
        />
      )}
      {top?.kind === "draft" && (
        <DraftFrame
          key={`${session}:${stack.length}:draft:${top.id}`}
          id={top.id}
          transport={transport}
          labels={t}
          moves={moves}
          fullscreen={fullscreen}
          onRejected={draftHandled}
          onFinalized={(draftId, result) => {
            draftHandled(draftId);
            const notice = {
              created: result.created_task_ids.length,
              updated: result.updated_task_ids.length,
              createdTaskIds: result.created_task_ids,
            };
            // The shell replaces the draft's layer with the saved entry; Back never returns to a handled draft.
            if (onRoute) {
              onRoute({
                room: "journal",
                view: "entry",
                id: result.entry.id,
                replace: true,
                data: { entry: { id: result.entry.id }, notice },
              });
              return;
            }
            // The saved entry takes the place of the draft, so Back never returns to a handled draft.
            replaceFrame(top, {
              kind: "entry",
              id: result.entry.id,
              notice,
            });
            setMoves((n) => n + 1);
          }}
        />
      )}
      {top?.kind === "source" && (
        <SourceFrame
          key={`${session}:${stack.length}:source:${top.id}`}
          id={top.id}
          transport={transport}
          labels={t}
          moves={moves}
          onBack={onRoute ? undefined : back}
        />
      )}
      {top?.kind === "pending" && (
        <PendingFrame
          key={`${session}:${stack.length}:pending`}
          items={top.page.items.filter(
            (item) => !item.draft_id || !handled.includes(item.draft_id),
          )}
          labels={t}
          moves={moves}
          onOpen={open}
          fullscreen={fullscreen}
        />
      )}
    </section>
  );
}
