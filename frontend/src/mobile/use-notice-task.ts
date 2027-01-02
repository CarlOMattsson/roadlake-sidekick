/**
 * The task form over a collected notification, as the mobile shell holds it: which one is open, what system Back does
 * to it (nothing while it saves) and the focus going back to what opened it. Nothing is stored; the form's text lives
 * here and in the form until it closes.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { NoticeTask } from "./notice-task";

/** `onMade`: a task was made from a notification, so what shows records reads again. */
export function useNoticeTask(onMade: () => void) {
  // `n` opens a fresh form each time.
  const [task, setTask] = useState<NoticeTask & { n: number }>();
  const count = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  const saving = useRef(false);
  const open = useCallback((next: NoticeTask) => {
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setTask({ ...next, n: (count.current += 1) });
  }, []);
  const close = useCallback(() => {
    saving.current = false;
    setTask(undefined);
  }, []);
  const onSaving = useCallback((now: boolean) => {
    saving.current = now;
  }, []);
  const dirty = useRef(false);
  const onDirty = useCallback((now: boolean) => {
    dirty.current = now;
  }, []);
  /** A link leads elsewhere: a form with nothing to lose closes, and one with edits stays on top. */
  const hinted = useCallback(() => {
    if (!dirty.current) close();
  }, [close]);
  // A layout effect, so that a Back pressed the moment the form is on screen already finds it.
  const shown = useRef(false);
  useLayoutEffect(() => {
    shown.current = task !== undefined;
  }, [task]);
  /** True when Back was the form's to take. */
  const back = useCallback(() => {
    if (!shown.current) return false;
    if (!saving.current) close();
    return true;
  }, [close]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !task) opener.current?.focus();
    wasOpen.current = task !== undefined;
  }, [task]);
  // How many tasks were made, for the review to read its marks again.
  const [made, setMade] = useState(0);
  const noteMade = useCallback(() => {
    setMade((n) => n + 1);
    onMade();
  }, [onMade]);
  return { task, open, close, onSaving, onDirty, hinted, back, made, noteMade };
}
