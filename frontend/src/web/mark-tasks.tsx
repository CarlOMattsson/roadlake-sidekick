/**
 * Marking Tasks on the page (marked-tasks.ts): the box of a row, the presses and the keys, and the bar that says how many
 * are marked and what Claude can see. Nothing here changes a Task: the owner asks Claude to, in the Claude app.
 */
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { sidekickShellLabelsFor } from "@/features/mcp-apps/sidekick-shell-labels";
import type { TaskMarks } from "@/features/mcp-apps/task-marks";
import { ChoiceBox } from "@/features/mcp-apps/ui/approve-group";
import { Button } from "@/features/mcp-apps/ui/button";
import { RoomSurfaceContext } from "@/features/mcp-apps/ui/room-context";
import { useRoomShortcuts } from "@/features/mcp-apps/ui/shortcut-registry";
import type { MarkedTasks } from "./marked-tasks";
import { webLabelsFor } from "./web-labels";

const useMarked = (marks: MarkedTasks) =>
  useSyncExternalStore(marks.subscribe, marks.marked);

const BOX = "[data-web-mark]";
/** What a press with Ctrl, Cmd or Shift means itself. */
const OWN_PRESS =
  "input, select, textarea, a, [data-menu], .work-agenda-menu, .work-card-actions";

/** The row that an element is in, if its Task can be marked. */
function rowOf(element: Element | null): HTMLElement | undefined {
  let row = element?.closest("li");
  while (row && !row.querySelector(`:scope > ${BOX}`))
    row = row.parentElement?.closest("li");
  return row ?? undefined;
}
const taskOf = (row: Element): string =>
  row.querySelector<HTMLElement>(`:scope > ${BOX}`)?.dataset.webMark ?? "";

/** The Tasks of the list that the row is in, from the top as it is drawn. */
function orderOf(row: Element): string[] {
  const list = row.closest("[data-pane], .sk-rooms__layer") ?? document;
  return [...list.querySelectorAll<HTMLElement>(BOX)]
    .filter((box) => !box.closest("[hidden]"))
    .map((box) => box.dataset.webMark ?? "");
}

/** The row the keys are about: the one with the focus, or the one the list stands on. */
const currentRow = () =>
  rowOf(document.activeElement) ??
  rowOf(
    document.querySelector(
      `.sk-rooms__pane:not([hidden]) li[aria-current]:has(> ${BOX})`,
    ),
  );

/** Gives a row the focus; a list that has a selection of its own takes it along. */
function standOn(marks: MarkedTasks, row: HTMLElement) {
  if (row.dataset.agendaKey) marks.stand(taskOf(row));
  if (row.contains(document.activeElement)) return;
  const target = row.hasAttribute("tabindex")
    ? row
    : row.querySelector<HTMLElement>(
        "button:not([tabindex], .work-agenda-glyph, .work-drag-handle)",
      );
  target?.focus();
  row.scrollIntoView?.({ block: "nearest" });
}

/** One Task's box. The keyboard marks the row it is on (m), so the boxes are no stops of their own for Tab. */
function MarkBox({
  marks,
  task,
  locale,
}: {
  marks: MarkedTasks;
  task: { id: string; title: string };
  locale: AppLocale;
}) {
  const { on, ids } = useMarked(marks);
  const { id } = task;
  useEffect(() => (on ? marks.drawn(id) : undefined), [marks, on, id]);
  if (!on) return null;
  const t = webLabelsFor(locale).marks;
  const ticked = ids.includes(id);
  return (
    // In a box of its own: a button straight in the li is a row that opens (work.css).
    <span className="sk-approve web-mark" data-web-mark={id}>
      <button
        type="button"
        role="checkbox"
        aria-checked={ticked}
        tabIndex={-1}
        aria-label={t.mark(task.title)}
        title={ticked ? t.unmarkHint : t.markHint}
        onClick={() => marks.toggle(id)}
      >
        <ChoiceBox ticked={ticked} />
      </button>
    </span>
  );
}

/** What the lists of Work are given. */
export function useTaskMarks(marks: MarkedTasks, locale: AppLocale): TaskMarks {
  return useMemo(
    () => ({
      box: (task) => <MarkBox marks={marks} task={task} locale={locale} />,
      list: marks.list,
      drop: marks.drop,
      follow: marks.follow,
    }),
    [marks, locale],
  );
}

/** A page for a desk: below this it is the phone's. In px, so large text keeps the marks. */
const WIDE = "(min-width: 1024px)";

/** Lets Tasks be marked while the page is wide. */
export function useMarksOnWide(marks: MarkedTasks): void {
  useEffect(() => {
    const wide = window.matchMedia(WIDE);
    // Only a finger has no key to hold down; a page with no pointer at all has its keyboard.
    const finger = window.matchMedia("(pointer: coarse)");
    const follow = () => marks.allow(wide.matches && !finger.matches);
    follow();
    for (const query of [wide, finger])
      query.addEventListener("change", follow);
    return () => {
      for (const query of [wide, finger])
        query.removeEventListener("change", follow);
    };
  }, [marks]);
}

/**
 * The presses and the keys, drawn with each layer of Work. One layer holds them at a time: the list, also while a
 * record lies beside it, or the page that covers it where the text is too large for two.
 */
export function MarkKeys({
  marks,
  layer,
  locale,
}: {
  marks: MarkedTasks;
  /** What tells the layers of Work apart. */
  layer: string;
  locale: AppLocale;
}) {
  const { active, pane } = useContext(RoomSurfaceContext);
  const marked = useMarked(marks);
  const on = marked.on && active && pane !== "detail" && pane !== "drawer";
  useEffect(() => (active ? marks.shown() : undefined), [marks, active]);

  // Before the rows' own handlers: a press with a key held down marks, and neither opens, ticks nor drags.
  useEffect(() => {
    if (!on) return undefined;
    const pressed = (event: MouseEvent) => {
      const { target } = event;
      if (!(event.ctrlKey || event.metaKey || event.shiftKey)) return undefined;
      // A key that presses a button, and the press that opens the row's menu.
      if (event.button !== 0 || (event.type === "click" && !event.detail))
        return undefined;
      if (!(target instanceof Element) || target.closest(OWN_PRESS))
        return undefined;
      return rowOf(target);
    };
    const hold = (event: MouseEvent) => {
      if (!pressed(event)) return;
      event.stopPropagation();
      // No text is selected from the last press to this one.
      event.preventDefault();
    };
    const onClick = (event: MouseEvent) => {
      const row = pressed(event);
      if (!row) return;
      event.stopPropagation();
      event.preventDefault();
      if (event.shiftKey) marks.extend(orderOf(row), taskOf(row));
      else marks.toggle(taskOf(row));
      standOn(marks, row);
    };
    document.addEventListener("pointerdown", hold, true);
    document.addEventListener("mousedown", hold, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", hold, true);
      document.removeEventListener("mousedown", hold, true);
      document.removeEventListener("click", onClick, true);
    };
  }, [marks, on]);

  const step = (by: 1 | -1) => () => {
    const row = currentRow();
    if (!row) return;
    const to = marks.step(orderOf(row), taskOf(row), by);
    const pane = row.closest("[data-pane], .sk-rooms__layer") ?? document;
    const next = rowOf(
      pane.querySelector(`[data-web-mark="${CSS.escape(to)}"]`),
    );
    if (next) standOn(marks, next);
  };
  const { keys } = webLabelsFor(locale).marks;
  useRoomShortcuts(
    {
      m: () => {
        const row = currentRow();
        if (row) marks.toggle(taskOf(row));
      },
      "Shift+ArrowDown": step(1),
      "Shift+ArrowUp": step(-1),
      // The first Esc takes the marks away, and the next one is the rooms' again.
      ...(marked.ids.length > 0 ? { Escape: marks.clear } : {}),
    },
    {
      id: `web-marks-${layer}`,
      title: sidekickShellLabelsFor(locale).rooms.work,
      labels: {
        m: keys.mark,
        "Shift+ArrowDown": keys.run,
        "Shift+ArrowUp": keys.run,
        Escape: keys.clear,
      },
    },
    { enabled: on },
  );
  return null;
}

/** At the foot of the page while something is marked. */
export function MarkBar({
  marks,
  locale,
  shared,
  onShare,
  onAsk,
}: {
  marks: MarkedTasks;
  locale: AppLocale;
  /** Whether Claude may see what the page has open. */
  shared: boolean;
  onShare: (shared: boolean) => void;
  /** Opens the texts for Claude. */
  onAsk: () => void;
}) {
  const { ids, unseen, refused } = useMarked(marks);
  const t = webLabelsFor(locale).marks;
  const count = ids.length;
  const any = count > 0;
  const bar = useRef<HTMLDivElement>(null);
  // What the rooms rest at the foot of the page (a receipt, a form's buttons) rests over the bar.
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return undefined;
    const root = document.documentElement;
    const measure = () =>
      root.style.setProperty("--web-marks-h", `${element.offsetHeight}px`);
    measure();
    const sizes =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    sizes?.observe(element);
    return () => {
      sizes?.disconnect();
      root.style.removeProperty("--web-marks-h");
    };
  }, [any]);
  const clear = () => {
    const last = marks.last;
    marks.clear();
    const row = rowOf(
      document.querySelector(
        `.sk-rooms__pane:not([hidden]) [data-web-mark="${CSS.escape(last ?? "")}"]`,
      ),
    );
    if (row) standOn(marks, row);
  };
  const says = [
    shared ? t.seen : t.unseen,
    ...(unseen > 0 ? [t.hidden(unseen)] : []),
  ].join(" ");
  return (
    <>
      {/* Always there, so a screen reader hears each change of it. */}
      <p role="status" className="web-hidden">
        {count > 0 ? `${t.count(count)}. ${refused > 0 ? t.full : says}` : ""}
      </p>
      {count > 0 ? (
        <section ref={bar} className="web-marks" aria-label={t.label}>
          <p className="web-marks__count">{t.count(count)}</p>
          <p className="web-marks__says">
            {refused > 0 ? <strong>{t.full}</strong> : says}
          </p>
          <div className="web-marks__acts">
            {shared ? (
              <Button className="sk-btn--compact" onClick={onAsk}>
                {t.ask}
              </Button>
            ) : (
              <Button className="sk-btn--compact" onClick={() => onShare(true)}>
                {t.share}
              </Button>
            )}
            <Button
              variant="quiet"
              className="sk-btn--compact"
              aria-keyshortcuts="Escape"
              onClick={clear}
            >
              {t.clear}
            </Button>
          </div>
        </section>
      ) : null}
    </>
  );
}
