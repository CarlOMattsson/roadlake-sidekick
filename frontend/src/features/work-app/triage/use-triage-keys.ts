import type { RefObject } from "react";

import { useRoomShortcuts } from "../../mcp-apps/ui/shortcut-registry";
import type { ShortcutMap } from "../../mcp-apps/ui/shortcuts";
import type { TriageLabels } from "./triage-labels";
import { FINAL_VERDICTS } from "./triage-model";
import type { TriageActions } from "./triage-actions";

/** The keys that carry a decision: a held key sends none, so one press is one decision. */
const once =
  (action: () => void) =>
  (event: KeyboardEvent): void => {
    if (!event.repeat) action();
  };

/**
 * The keyboard of the review. j, k, the arrows, Space, e and ? are what they are in the other rooms; [ and ] go to the
 * chapter before and after as they go to the day before and after in the Journal, and ← and → do the same there and
 * here, for a keyboard where a bracket takes AltGr. The Agenda marks a Task done with x and sets its status with a digit, so
 * x is not bound here, and a digit only while the choices it names are in view: a habit from there decides nothing. Tab is left alone: it goes through the page as everywhere.
 */
export function useTriageKeys({
  actions,
  list,
  labels: t,
  enabled,
  decides,
  choosing,
  opened,
}: {
  actions: TriageActions;
  /** The list of rows: the first j or k goes to the row the review stands on when the focus is elsewhere. */
  list: RefObject<HTMLElement | null>;
  labels: TriageLabels;
  enabled: boolean;
  /** Decisions can be made: their keys are then bound, and listed in the help. */
  decides: boolean;
  /** The seven choices are in view: their digits are bound. */
  choosing: boolean;
  /** A row or its choices are open: Esc closes them. */
  opened: boolean;
}) {
  const step = (by: 1 | -1) => () =>
    actions.step(list.current?.contains(document.activeElement) ? by : 0);
  const { keys } = t;
  const map: ShortcutMap = {
    j: step(1),
    ArrowDown: step(1),
    k: step(-1),
    ArrowUp: step(-1),
    Space: once(actions.toggle),
    o: once(actions.source),
    ...(decides
      ? {
          a: once(actions.approve),
          r: once(actions.reject),
          e: once(actions.change),
          u: once(actions.undo),
        }
      : {}),
    ...(decides && choosing
      ? Object.fromEntries(
          FINAL_VERDICTS.map((verdict, at) => [
            String(at + 1),
            once(() => actions.choose(verdict)),
          ]),
        )
      : {}),
    "[": () => actions.chapter(-1),
    ArrowLeft: () => actions.chapter(-1),
    "]": () => actions.chapter(1),
    ArrowRight: () => actions.chapter(1),
    ...(opened ? { Escape: actions.close } : {}),
  };
  const labels: Record<string, string> = {
    j: keys.next,
    ArrowDown: keys.next,
    k: keys.previous,
    ArrowUp: keys.previous,
    Space: keys.open,
    o: keys.source,
    a: keys.approve,
    r: keys.reject,
    e: keys.change,
    ...Object.fromEntries(
      FINAL_VERDICTS.map((verdict, at) => [String(at + 1), keys[verdict]]),
    ),
    u: keys.undo,
    "[": keys.previousChapter,
    ArrowLeft: keys.previousChapter,
    "]": keys.nextChapter,
    ArrowRight: keys.nextChapter,
    Escape: keys.close,
  };
  useRoomShortcuts(map, { id: "triage", title: t.title, labels }, { enabled });
}
