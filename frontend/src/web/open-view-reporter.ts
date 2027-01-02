/**
 * Tells the server what the page has open, so the owner can say "this one" to Claude (ADR-019). Only a room, a kind of
 * view, the id of at most one record and those of the marked Tasks: never a title, a search or anything typed. The
 * server forgets it after five minutes, so it is said again every minute while the page is visible.
 *
 * All tabs of a browser share a session, and so the server's one row. Only the tab that last had the focus says or takes
 * back anything; which one that is stands in this browser's storage.
 */
import type { NavEntry } from "@/features/mcp-apps/nav-state";
import type {
  OpenViewPart,
  OpenViewReport,
} from "@/features/mcp-apps/open-view";
import { idInData } from "@/features/mcp-apps/room-adapter";
import { succeeded, webRequest } from "./web-request";

const PATH = "/session/open-view";

export const CHANGE_DELAY_MS = 1_000;
export const AGAIN_MS = 60_000;
/** The waits before a clearing that failed is asked again. */
export const CLEAR_RETRY_MS = [1_000, 5_000, 30_000] as const;

const HOLDER = "sidekick-web-open-view-tab";

type Kind = "task" | "project" | "process" | "contact";

export type OpenViewBody = {
  room: "review" | "work" | "contacts";
  view:
    | "review"
    | "agenda"
    | "board"
    | "hierarchy"
    | "unsorted"
    | Kind
    | "contacts"
    | "other";
  object?: { kind: Kind; id: string };
  marked_task_ids?: string[];
};

export type OpenViewParts = Partial<Record<OpenViewPart, string>>;

/** The stack entries that show one record, and the kind of it. */
const RECORDS: Readonly<Record<string, Kind>> = {
  "work:task": "task",
  "work:project": "project",
  "work:process": "process",
  "contacts:contact": "contact",
  "contacts:compact": "contact",
};

const TABS = ["agenda", "board", "hierarchy", "unsorted"] as const;

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** A record as the server takes it; nothing when there is no id it would take. */
const objectOf = (kind: Kind, id: string | undefined) =>
  id && UUID.test(id) ? { object: { kind, id } } : {};

/** What is shown, from the layer on top and what its room says of itself. */
export function openViewOf(
  entry: NavEntry,
  parts: OpenViewParts,
): OpenViewBody | undefined {
  const { room, view } = entry;
  if (room !== "start" && room !== "work" && room !== "contacts")
    return undefined;
  const shown = room === "start" ? "review" : room;
  const kind = RECORDS[`${room}:${view}`];
  if (kind)
    return {
      room: shown,
      view: kind,
      ...objectOf(kind, entry.id ?? idInData(entry)),
    };
  if (room === "contacts") return { room: shown, view: "contacts" };
  if (view === "triage")
    return {
      room: shown,
      view: "review",
      ...objectOf("task", parts.review),
    };
  const tab = TABS.find((name) => name === parts.tab) ?? "other";
  return {
    room: shown,
    view: tab,
    ...(tab === "agenda" ? objectOf("task", parts.row) : {}),
  };
}

const visible = () => document.visibilityState !== "hidden";

export class OpenViewReporter {
  private entry?: NavEntry;
  private readonly parts: OpenViewParts = {};
  private marked: readonly string[] = [];
  private running = false;
  private soon?: ReturnType<typeof setTimeout>;
  /** The body last sent, so a change of nothing is not said. */
  private said?: string;
  /** The requests go one after the other, so a clearing is not overtaken by an older report. */
  private queue: Promise<unknown> = Promise.resolve();
  /** This tab's name to the others. */
  private readonly tab = Math.random().toString(36).slice(2);
  /** False once this browser has refused to keep the name: then only the window in focus speaks. */
  private stored = true;
  /** Raised at every clearing and start, so an older clearing is not asked again. */
  private clearing = 0;
  private retry?: ReturnType<typeof setTimeout>;

  readonly setEntry = (entry: NavEntry): void => {
    this.entry = entry;
    this.changed();
  };

  readonly setPart: OpenViewReport = (part, value) => {
    this.parts[part] = value;
    this.changed();
  };

  /** The Tasks marked in a list (marked-tasks.ts). */
  setMarked(ids: readonly string[]): void {
    if (ids === this.marked) return;
    this.marked = ids;
    this.changed();
  }

  /** Reports from now on; returns what stops it. */
  run(): () => void {
    this.running = true;
    this.cancelClearing();
    const onVisibility = () => {
      if (visible()) return this.send();
      // The owner may have turned to Claude within the second a change waits.
      if (this.soon !== undefined) this.send();
    };
    const onFocus = () => {
      this.claim();
      this.send();
    };
    // A window that had the focus when it was loaded gets no focus event until it has lost it.
    const onPress = () => {
      if (!this.holds()) onFocus();
    };
    const onLeave = () => {
      if (this.holds()) this.clear({ leaving: true });
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("keydown", onPress, true);
    window.addEventListener("pagehide", onLeave);
    const again = setInterval(() => {
      if (visible()) this.send();
    }, AGAIN_MS);
    if (document.hasFocus()) this.claim();
    this.changed();
    return () => {
      this.running = false;
      this.said = undefined;
      this.drop();
      clearInterval(again);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onPress, true);
      window.removeEventListener("pagehide", onLeave);
    };
  }

  /** Takes back what was said. `leaving`: the page goes away, so the request must outlive it and cannot wait. */
  clear({ leaving = false } = {}): void {
    this.drop();
    this.said = undefined;
    this.cancelClearing();
    if (!leaving) return this.remove(this.clearing);
    void webRequest("DELETE", PATH, { keepalive: true }).catch(() => undefined);
  }

  /** A clearing that fails leaves the row readable, so it is asked again a few times. */
  private remove(clearing: number, tries = 0): void {
    this.queue = this.queue.then(async () => {
      if (clearing !== this.clearing) return;
      const answer = await webRequest("DELETE", PATH).catch(() => undefined);
      // 401: the session has ended, and what it said is not read any more.
      if (answer && (succeeded(answer) || answer.status === 401)) return;
      if (clearing !== this.clearing || tries >= CLEAR_RETRY_MS.length) return;
      this.retry = setTimeout(
        () => this.remove(clearing, tries + 1),
        CLEAR_RETRY_MS[tries],
      );
    });
  }

  private cancelClearing(): void {
    this.clearing += 1;
    clearTimeout(this.retry);
  }

  private claim(): void {
    try {
      localStorage.setItem(HOLDER, this.tab);
      this.stored = true;
    } catch {
      this.stored = false;
    }
  }

  /** Whether it is this tab that speaks for the browser. */
  private holds(): boolean {
    if (this.stored)
      try {
        return localStorage.getItem(HOLDER) === this.tab;
      } catch {
        // No storage: as below.
      }
    return document.hasFocus();
  }

  private drop(): void {
    clearTimeout(this.soon);
    this.soon = undefined;
  }

  private changed(): void {
    if (!this.running || !visible()) return;
    this.drop();
    this.soon = setTimeout(() => this.send({ news: true }), CHANGE_DELAY_MS);
  }

  /** `news`: only when it differs from what was last said. A report that fails is said again within a minute. */
  private send({ news = false } = {}): void {
    this.drop();
    if (!this.holds()) return;
    const open = this.entry && openViewOf(this.entry, this.parts);
    if (!open) return;
    const marked = this.marked.filter((id) => UUID.test(id));
    const body: OpenViewBody = marked.length
      ? { ...open, marked_task_ids: marked }
      : open;
    const said = JSON.stringify(body);
    if (news && said === this.said) return;
    this.said = said;
    this.queue = this.queue
      .then(() => webRequest("PUT", PATH, { body }))
      .catch(() => undefined);
  }
}
