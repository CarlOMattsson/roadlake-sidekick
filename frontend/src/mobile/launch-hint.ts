/**
 * The deep-link hint a launch carries (a widget tap, a notification, later a link): `?view=today`,
 * `?view=task&id=<uuid>`, `?view=settings` (the widget's license coin: the settings, where the license row is) or
 * `?view=digest` (the digest's notification: what was collected), or `?view=checkin&slot=morning&day=2026-12-30` (the
 * notification that asks how the owner is: the questions of that part of that day). It is
 * a hint, never an instruction: only these five views exist, a task needs a well-formed
 * id, a check-in a part of the day and a date, and anything else (an unknown view, a missing or malformed id, a repeated parameter) opens Today. Whether the
 * task is the owner's is decided by the server when the room reads it.
 */
import { ROOT_VIEW, type NavEntry } from "@/features/mcp-apps/nav-state";
import { momentOf, type Moment } from "@/features/start-app/health/model";

export type LaunchHint =
  | { view: "today" }
  | { view: "task"; id: string }
  | { view: "settings" }
  | { view: "digest" }
  | { view: "checkin"; moment: Moment };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TODAY: LaunchHint = { view: "today" };
const SETTINGS: LaunchHint = { view: "settings" };
const DIGEST: LaunchHint = { view: "digest" };

/** The hint of a query string ("?view=task&id=..." or without the "?"). Never throws; unknown is Today. */
export function parseLaunchHint(search: string | null | undefined): LaunchHint {
  if (typeof search !== "string" || search.length > 512) return TODAY;
  const params = new URLSearchParams(search);
  const views = params.getAll("view");
  if (views.length !== 1) return TODAY;
  if (views[0] === "today") return TODAY;
  if (views[0] === "settings") return SETTINGS;
  if (views[0] === "digest") return DIGEST;
  if (views[0] === "checkin") {
    const moment = momentOf(Object.fromEntries(params));
    return moment ? { view: "checkin", moment } : TODAY;
  }
  if (views[0] !== "task") return TODAY;
  const ids = params.getAll("id");
  const id = ids.length === 1 ? ids[0] : undefined;
  if (id === undefined || !UUID.test(id)) return TODAY;
  return { view: "task", id: id.toLowerCase() };
}

/**
 * Where the shell starts for a hint. Today is the Agenda of the Work room; a task is its detail, with the Agenda
 * under it so Back leads there; a check-in is its questions, with Start under it. The settings and the digest are not shell entries: the room under them is Today, and the
 * caller opens them on top.
 */
export function startEntryOf(hint: LaunchHint): NavEntry {
  if (hint.view === "task") return { room: "work", view: "task", id: hint.id };
  if (hint.view === "checkin")
    return { room: "start", view: "check-in", data: hint.moment };
  return { room: "work", view: ROOT_VIEW };
}
