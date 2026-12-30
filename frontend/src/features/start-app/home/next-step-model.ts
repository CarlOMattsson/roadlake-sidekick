/**
 * "Nästa steg" on Start (pure): which card of get_start's `next_step` is shown now, why, and where it opens. The server
 * chooses and orders the cards; this file only walks them one at a time and puts its closed codes in words.
 *
 * A round is the cards the page had when the round began, at most three, in the server's order. It is never filled up:
 * a card that leaves (skipped here, or done somewhere else) is not replaced, and what the server recommends meanwhile
 * waits for the next round. Skipping is a note in the round and changes no record. A new pace for the day is the one
 * thing that re-orders a round: what was skipped or ticked keeps its place among the three, the rest follow the new order.
 */
import { copyTime } from "../../mcp-apps/app-timezone";
import { matterTargetOf } from "../../mcp-apps/matter-target";
import { ROOT_VIEW } from "../../mcp-apps/nav-state";
import type { RoomTarget } from "../../mcp-apps/room-types";
import { serviceNamesEn, serviceNamesSv } from "../../mcp-apps/service-names";
import {
  ownerClockTime,
  ownerDayNumber,
  parseDueDay,
  relativeDue,
  workDate,
} from "../../mcp-apps/ui/due";
import type { ToolResults } from "@/lib/mcp/tool-results.generated";
import type { HomeLabels } from "./labels";

export type NextStep = NonNullable<ToolResults["get_start"]["next_step"]>;
export type NextStepItem = NextStep["items"][number];
export type NextStepSource = NextStep["skipped_sources"][number];
/** What get_communication_item answers: the matter with its drafts, read when the owner opens a card's draft. */
export type MatterRead = ToolResults["get_communication_item"];

/** The owner's pace for today, as get_start sends it; `usual` when none was chosen. */
export type DayPace = NonNullable<ToolResults["get_start"]["pace"]>;
export const DAY_PACES: readonly DayPace[] = ["calmer", "usual", "extra"];
/** Cards in one round, whatever the server sends. */
export const ROUND_MAX = 3;

/**
 * One round: the day it belongs to, the pace its order follows, its cards by `ref` in the server's order, and those
 * skipped here.
 */
export type Round = {
  day: string;
  pace: DayPace;
  refs: readonly string[];
  skipped: readonly string[];
};

export function newRound(
  day: string,
  items: readonly NextStepItem[],
  pace: DayPace = "usual",
): Round {
  return {
    day,
    pace,
    refs: items.slice(0, ROUND_MAX).map((item) => item.ref),
    skipped: [],
  };
}

/**
 * The round the page is in: the held one while it is of this day, else a new one from the cards the server sent, or
 * none when it sent no card. A held round of the same pace is returned as it is, so its cards are not replaced by a
 * later answer. After a change of pace the cards skipped here or ticked done (`goneTasks`) stay in the round and the
 * others come from the server's new order, never more than three in all.
 */
export function roundFor(
  held: Round | undefined,
  day: string,
  items: readonly NextStepItem[],
  pace: DayPace = "usual",
  goneTasks: ReadonlySet<string> = new Set(),
): Round | undefined {
  if (!held || held.day !== day)
    return items.length > 0 ? newRound(day, items, pace) : undefined;
  if (held.pace === pace) return held;
  const passed = held.refs.filter(
    (ref) =>
      held.skipped.includes(ref) ||
      (ref.startsWith("task:") && goneTasks.has(ref.slice("task:".length))),
  );
  const rest = items
    .map((item) => item.ref)
    .filter((ref) => !passed.includes(ref));
  return { ...held, pace, refs: [...passed, ...rest].slice(0, ROUND_MAX) };
}

export function withSkipped(round: Round, ref: string): Round {
  return round.skipped.includes(ref)
    ? round
    : { ...round, skipped: [...round.skipped, ref] };
}

export function withoutSkipped(round: Round, ref: string): Round {
  return {
    ...round,
    skipped: round.skipped.filter((skipped) => skipped !== ref),
  };
}

/**
 * What stands under "Nästa steg": a card with its place in the round, or one of the states that are not the same
 * thing. `done`: the round's cards are gone through and the server has cards for a new round. `unread`: a source
 * could not be read and there is no card. `deferred`: nothing now, only later. `nothing`: all was read, nothing waits.
 */
export type NextStepView =
  | { kind: "card"; item: NextStepItem; position: number; total: number }
  | { kind: "done" }
  | { kind: "unread" }
  | { kind: "deferred" }
  | { kind: "nothing" };

/**
 * The view of the part in its round. `goneTasks` are the Tasks ticked done on this page before the server's next
 * answer: their cards leave at once, as their rows do.
 */
export function viewOf(
  part: NextStep,
  round: Round | undefined,
  goneTasks: ReadonlySet<string> = new Set(),
): NextStepView {
  const live = part.items.filter(
    (item) => !(item.kind === "task" && goneTasks.has(taskIdOf(item) ?? "")),
  );
  if (round) {
    for (const [index, ref] of round.refs.entries()) {
      if (round.skipped.includes(ref)) continue;
      const item = live.find((one) => one.ref === ref);
      if (item)
        return {
          kind: "card",
          item,
          position: index + 1,
          total: round.refs.length,
        };
    }
    if (live.length > 0) return { kind: "done" };
  }
  if (part.status === "partial") return { kind: "unread" };
  if (part.status === "all_deferred") return { kind: "deferred" };
  return { kind: "nothing" };
}

export const taskIdOf = (item: NextStepItem) => item.open_in.work?.task_id;

/** The Task of today the card shown now stands for (its id), so its row is not listed twice; none for another card. */
export function cardTaskId(view: NextStepView | undefined): string | undefined {
  if (view?.kind !== "card" || view.item.kind !== "task") return undefined;
  return taskIdOf(view.item) ?? undefined;
}

/** True while the card offers a draft to read: one the server calls current and names for Communications. */
export function hasCurrentDraft(item: NextStepItem): boolean {
  return (
    item.draft?.status === "current" &&
    Boolean(item.open_in.communications?.draft_id)
  );
}

/** True when the matter has a draft written before its source was last read: shown as a warning, never as a reply. */
export function hasStaleDraft(item: NextStepItem): boolean {
  return item.draft?.status === "stale";
}

/** Whether two answers name the same draft at the same revision (or both none): an open draft is still the one read. */
export function sameDraft(
  now: NextStepItem | undefined,
  then: NextStepItem,
): boolean {
  return (
    now !== undefined &&
    now.draft?.id === then.draft?.id &&
    now.draft?.revision === then.draft?.revision &&
    now.draft?.status === then.draft?.status
  );
}

/** The text of a card's draft as it is read: where it goes, its subject and its body, and what goes with it. */
export type DraftText = {
  to: string | null;
  subject: string | null;
  body: string;
  /** What approving it would allow; null for a way this version has no words for, which is then not described. */
  mode: "send" | "provider_draft" | null;
  /** How many files go along. They are listed in Communications, where the reply is approved. */
  files: number;
};

/**
 * The card's draft out of a read of its matter, or undefined when the matter no longer holds that draft at the card's
 * revision, still waiting for review with its text: then it has changed since the page was read and is not shown.
 */
export function draftText(
  read: MatterRead,
  item: NextStepItem,
): DraftText | undefined {
  const wanted = item.draft;
  if (!wanted || wanted.status !== "current") return undefined;
  const draft = read.drafts.find((one) => one.id === wanted.id);
  if (
    !draft ||
    draft.version !== wanted.revision ||
    draft.state !== "ready_for_review" ||
    draft.closed_at !== null ||
    draft.body_erased_at !== null ||
    draft.body.trim() === ""
  )
    return undefined;
  const mode: string = draft.destination.delivery_mode ?? "send";
  return {
    to: draft.destination.label?.trim() || null,
    subject: draft.subject?.trim() || null,
    body: draft.body,
    mode: mode === "send" || mode === "provider_draft" ? mode : null,
    files: draft.attachments?.length ?? 0,
  };
}

/** The card's Task in Work. The headline names the Task only when it is the Task's own title (not a step's). */
export function taskTarget(item: NextStepItem): RoomTarget | undefined {
  const work = item.open_in.work;
  if (!work) return undefined;
  const named = item.kind === "task" && work.step_id === null;
  return {
    room: "work",
    view: "task",
    id: work.task_id,
    ...(named ? { label: item.headline } : {}),
  };
}

/** The card's matter in Communications. The headline names it only when the card is the matter itself. */
export function matterTarget(item: NextStepItem): RoomTarget | undefined {
  const matter = item.open_in.communications;
  if (!matter) return undefined;
  return matterTargetOf(
    matter.matter_id,
    item.kind === "matter" ? { label: item.headline } : {},
  );
}

/** The reasons a Task's own date line says already ("48 dagar försenad"): the line over the Task does not repeat them. */
const SAID_BY_TASK: readonly NextStepItem["reason"][] = [
  "overdue",
  "due_today",
  "due_soon",
];

/**
 * The card's Task or matter as a target that keeps why it was opened: "Från Start: ett utkast väntar på dig" stands
 * over the record. A Task whose card also has a matter (and a host that opens Communications, `matter`) carries the
 * open link to that matter, so the reply is one tap from the Task and Back leads through both to the card. A matter
 * carries no link: its own links section already names the Task. A why the record says itself (a Task's deadline) is
 * left out, and a line that would say only "Från Start", as the Back row does, is not drawn at all. `awaiting`: the
 * card's why is the open decision, which no record says.
 */
export function fromCard(
  item: NextStepItem,
  kind: "task" | "matter",
  why: string,
  t: HomeLabels,
  matter: boolean,
  awaiting = false,
): RoomTarget | undefined {
  const target = kind === "task" ? taskTarget(item) : matterTarget(item);
  if (!target) return undefined;
  const also = kind === "task" && matter ? matterTarget(item) : undefined;
  const said =
    kind === "task" && !awaiting && SAID_BY_TASK.includes(item.reason)
      ? undefined
      : why;
  if (!said && !also) return target;
  return {
    ...target,
    origin: {
      text: said ? t.nextStep.fromStart(said) : t.nextStep.fromStartOnly,
      also: also && {
        label: t.nextStep.openMatter,
        target: { ...also, view: ROOT_VIEW },
      },
    },
  };
}

/** What the host can do for a card from here: open Work, open Communications, and read a draft in place. */
export type CardWays = {
  work: boolean;
  communications: boolean;
  read: boolean;
};

/**
 * The card's one main action and, for a card that is both a Task and a matter, the way to the other one. A current
 * draft is read first (`read`); else the card opens what carries it. An action the host cannot do is left out.
 * `awaiting`: a decision about the matter's draft has an open outcome, so the matter is opened, where its status is
 * checked, and the draft is not offered as one to read.
 */
export function cardPlan(
  item: NextStepItem,
  ways: CardWays,
  awaiting = false,
): {
  primary: "read" | "task" | "matter" | undefined;
  other: "task" | "matter" | undefined;
} {
  const task = ways.work && item.open_in.work !== null;
  const matter = ways.communications && item.open_in.communications !== null;
  if (awaiting && matter)
    return { primary: "matter", other: task ? "task" : undefined };
  if (hasCurrentDraft(item) && (ways.read || matter))
    return { primary: "read", other: task ? "task" : undefined };
  if (item.kind === "task" && task)
    return { primary: "task", other: matter ? "matter" : undefined };
  if (matter) return { primary: "matter", other: task ? "task" : undefined };
  return { primary: task ? "task" : undefined, other: undefined };
}

/**
 * Why the card is there now, from its closed code and its date, as the words that follow "Varför nu:". `late` is true
 * for a deadline that has passed (the overdue tone). `awaiting`: a decision about the matter's draft has an open
 * outcome, which is said instead of a reason that may be past.
 */
export function reasonText(
  item: NextStepItem,
  now: Date,
  t: HomeLabels,
  awaiting = false,
): { text: string; late: boolean } {
  const words = t.nextStep;
  if (awaiting) return { text: words.draftAwaiting, late: false };
  const time = ownerClockTime(item.due_at);
  switch (item.reason) {
    case "overdue": {
      const late = relativeDue(
        item.due_at ?? item.due_on,
        now,
        t.dateLocale.startsWith("sv") ? "sv" : "en",
      );
      // A deadline earlier today is late by no whole day: it says when it was due.
      if (late.tone === "overdue") return { text: late.text, late: true };
      return {
        text: late.tone === "today" ? words.overdueToday(time) : words.overdue,
        late: true,
      };
    }
    case "due_today":
      return { text: words.dueToday(time), late: false };
    case "due_soon":
      return { text: words.dueSoon(time), late: false };
    case "follow_up_due": {
      const day = item.due_on ?? item.due_at;
      const due = parseDueDay(day);
      if (due === null) return { text: words.followUp, late: false };
      if (due >= ownerDayNumber(now))
        return { text: words.followUpToday, late: false };
      return {
        text: words.followUpPast(
          workDate(day, now, t.dateLocale, { inline: true, weekday: false }),
        ),
        late: false,
      };
    }
    case "draft_ready": {
      const service = unsentService(item, t);
      return {
        text: service ? words.unsentWhy(service) : words.draftReady,
        late: false,
      };
    }
    case "priority":
      return { text: words.priority, late: false };
  }
}

/** The service where the card's reply waits unsent, as a sentence names it; undefined without such a reply. */
function unsentService(item: NextStepItem, t: HomeLabels): string | undefined {
  const unsent = item.unsent_at_service;
  if (!unsent) return undefined;
  const names = t.dateLocale.startsWith("en") ? serviceNamesEn : serviceNamesSv;
  return names[unsent.service];
}

/**
 * The line under "Varför nu" for a reply left as a draft at its service: when it was saved, and first that it is not
 * sent where the card's why says something else. Undefined without such a reply, or with nothing left to add.
 */
export function unsentLine(
  item: NextStepItem,
  t: HomeLabels,
  awaiting = false,
): string | undefined {
  const service = unsentService(item, t);
  if (!service) return undefined;
  const at = Date.parse(item.unsent_at_service?.saved_at ?? "");
  const saved = Number.isNaN(at)
    ? undefined
    : t.nextStep.unsentSaved(copyTime(at, t.dateLocale));
  if (!awaiting && item.reason === "draft_ready") return saved;
  const line = t.nextStep.unsentElsewhere(service);
  return saved ? `${line} ${saved}` : line;
}

/** The kicker over the headline: where the thing lives, a Task in Work or a matter in Communications. */
export function kickerText(item: NextStepItem, t: HomeLabels): string {
  return item.kind === "task" ? t.nextStep.kindTask : t.nextStep.kindMatter;
}

/** The line of a source that could not be read, with what it means for what is shown. */
export function unreadText(
  part: NextStep,
  withCards: boolean,
  t: HomeLabels,
): string | undefined {
  if (part.status !== "partial") return undefined;
  const tail = withCards
    ? t.nextStep.unreadWithCards
    : t.nextStep.unreadWithout;
  return `${t.nextStep.unread(part.skipped_sources)} ${tail}`;
}
