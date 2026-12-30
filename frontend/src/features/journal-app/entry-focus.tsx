import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { KeyScope } from "../mcp-apps/ui/key-scope";
import { shortcutKeyParts } from "../mcp-apps/ui/shortcut-registry";
import type { JournalLabels } from "./labels";
import "./entry.css";
import "./entry-read.css";

/**
 * The writing view of an entry, in pieces (from the desktop user test of the journal): the title
 * and the text as bare fields in the reading type under their small names, a quiet line under them, and a bar of Save and Cancel that rests
 * above the window's foot. The new entry, the text to add and the edit of an entry (entry-write.tsx, entry-edit.tsx)
 * are built from them, so the three look and answer the same keys: Ctrl or Cmd with Enter saves, Escape cancels.
 */

/** Words as the quiet line counts them: runs of text between white space. */
export function countWords(text: string): number {
  const words = text.trim();
  return words === "" ? 0 : words.split(/\s+/).length;
}

/** The key that saves, as it is written on the button ("Ctrl+Enter", "⌘+Enter" on a Mac). */
export function saveKeyName(): string {
  return shortcutKeyParts("Mod+Enter").join("+");
}

/**
 * The group around the fields. The keys come up from the fields inside (a shortcut map never fires in a field, so they
 * are handled here): Enter with Ctrl or Cmd runs `onSave`, Escape runs `onCancel`, which asks first when something is
 * unsaved. The line being written stays between the bands over the page (useWritingBands), also when the on-screen
 * keyboard opens (useKeepFocusedFieldVisible).
 */
export function FocusForm({
  label,
  formRef,
  onSave,
  onCancel,
  onFocus,
  children,
}: {
  /** The group's accessible name, such as "New entry". */
  label: string;
  formRef: RefObject<HTMLDivElement | null>;
  onSave: () => void;
  onCancel: () => void;
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  useWritingBands(formRef);
  useKeepFocusedFieldVisible(formRef);
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (
      event.key !== "Enter" ||
      !(event.ctrlKey || event.metaKey) ||
      event.nativeEvent.isComposing
    )
      return;
    event.preventDefault();
    onSave();
  }
  return (
    <KeyScope
      ref={formRef}
      className="journal-focus"
      role="group"
      aria-label={label}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      onEscape={onCancel}
    >
      {children}
    </KeyScope>
  );
}

/**
 * A field's name, drawn small and quiet above it and kept while text is typed (a placeholder goes with the first
 * letter): the bare fields have no frame, so the names are what say the page is being written.
 */
export function FocusLabel({
  htmlFor,
  text,
}: {
  htmlFor: string;
  text: string;
}) {
  return (
    <label className="journal-focus-label" htmlFor={htmlFor}>
      {text}
    </label>
  );
}

/**
 * The title: a line in the display type with no frame, which wraps when the title is longer than the screen is wide (a
 * one-line field cut it at 320 px and at large text). Enter moves on to the text instead of making a new line, and a
 * pasted line break becomes a space: a title is one line of text.
 */
export function FocusTitle({
  id,
  label,
  placeholder,
  value,
  maxLength,
  disabled,
  invalid,
  describedBy,
  inputRef,
  onChange,
  onEnter,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  maxLength: number;
  disabled: boolean;
  invalid: boolean;
  describedBy?: string;
  inputRef: Ref<HTMLTextAreaElement>;
  onChange: (value: string) => void;
  onEnter: () => void;
}) {
  return (
    <>
      <FocusLabel htmlFor={id} text={label} />
      <textarea
        id={id}
        ref={inputRef}
        className="journal-focus-title"
        rows={1}
        enterKeyHint="next"
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
          onChange(event.target.value.replace(/\r?\n/g, " "))
        }
        onKeyDown={(event) => {
          if (
            event.key !== "Enter" ||
            event.ctrlKey ||
            event.metaKey ||
            event.nativeEvent.isComposing
          )
            return;
          event.preventDefault();
          onEnter();
        }}
      />
    </>
  );
}

/** The text: a page that grows with what is written, in the reading type and width, so the lines break as they do when read. */
export function FocusText({
  id,
  label,
  placeholder,
  value,
  maxLength,
  disabled,
  invalid,
  describedBy,
  inputRef,
  onChange,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  maxLength: number;
  disabled: boolean;
  invalid: boolean;
  describedBy?: string;
  inputRef: Ref<HTMLTextAreaElement>;
  onChange: (value: string) => void;
}) {
  return (
    <>
      <FocusLabel htmlFor={id} text={label} />
      <textarea
        id={id}
        ref={inputRef}
        className="journal-focus-text"
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
          onChange(event.target.value)
        }
      />
    </>
  );
}

/** The quiet line under the fields ("Friday 20 November · 214 words"). */
export function FocusMeta({ children }: { children: ReactNode }) {
  return <p className="journal-focus-meta">{children}</p>;
}

/** Save and Cancel, resting above the foot; a tone and a shadow above it when text passes under it. */
export function FocusBar({ children }: { children: ReactNode }) {
  return <div className="journal-focus-bar">{children}</div>;
}

/**
 * Keeps the focused field in view when the on-screen keyboard opens (phones): the browser scrolls the field into
 * view on its own in most hosts, this covers the ones that do not. Absent in a test DOM, so optional.
 */
export function keepVisible(event: FocusEvent<HTMLElement>) {
  const target = event.target;
  target.scrollIntoView?.({ block: "nearest" });
}

/** The height of a band that is held over the page; 0 while it is absent or lies in the page (a short window). */
function heldHeight(band: HTMLElement | null): number {
  return band && getComputedStyle(band).position === "sticky"
    ? band.offsetHeight
    : 0;
}

/**
 * Publishes what the page may not scroll the line being written behind, for entry-read.css: `--journal-write-head-h` on
 * the form, and on the root `--journal-band-top` (the strip and the writing head) and `--journal-focus-bar-h` (Save and
 * Cancel). The browser brings a caret into view inside the page's scroll padding only, and just the root has one here.
 * Measured again when a band or the window changes size, and when the form takes the focus: with two forms open the
 * one being written in counts.
 */
function useWritingBands(form: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const host = form.current;
    if (!host) return undefined;
    const root = document.documentElement;
    const head = host.querySelector<HTMLElement>(".journal-write-head");
    const bar = host.querySelector<HTMLElement>(".journal-focus-bar");
    const measure = () => {
      host.style.setProperty("--journal-write-head-h", `${heldHeight(head)}px`);
      // The form's own scroll margin is the sum of the bands above it, resolved to pixels.
      root.style.setProperty(
        "--journal-band-top",
        getComputedStyle(host).scrollMarginTop || "0px",
      );
      root.style.setProperty("--journal-focus-bar-h", `${heldHeight(bar)}px`);
    };
    measure();
    host.addEventListener("focusin", measure);
    window.addEventListener("resize", measure);
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    if (head) observer?.observe(head);
    if (bar) observer?.observe(bar);
    return () => {
      host.removeEventListener("focusin", measure);
      window.removeEventListener("resize", measure);
      observer?.disconnect();
      root.style.removeProperty("--journal-band-top");
      root.style.removeProperty("--journal-focus-bar-h");
    };
  }, [form]);
}

/** Where the line with the caret ends in `field`, in pixels from the start of its text: the text up to it, laid out again. */
function caretEnd(field: HTMLTextAreaElement): number {
  const copy = document.createElement("div");
  copy.className = field.className;
  copy.textContent = `${field.value.slice(0, field.selectionEnd)}\u200b`;
  copy.style.cssText = `position:absolute;visibility:hidden;white-space:pre-wrap;min-height:0;max-height:none;width:${field.clientWidth}px`;
  copy.style.font = getComputedStyle(field).font;
  field.after(copy);
  const end = copy.offsetHeight;
  copy.remove();
  return end;
}

/**
 * Brings the line with the caret into view: in the text, where that scrolls inside itself, and then between the bands
 * over the page (the root's scroll padding).
 */
function revealCaret(field: HTMLTextAreaElement): void {
  const line = parseFloat(getComputedStyle(field).lineHeight) || 0;
  const inText = caretEnd(field);
  field.scrollTop = Math.min(
    Math.max(field.scrollTop, inText - field.clientHeight),
    inText - line,
  );
  const end = field.getBoundingClientRect().top + inText - field.scrollTop;
  const page = getComputedStyle(document.documentElement);
  const top = parseFloat(page.scrollPaddingTop) || 0;
  const foot = window.innerHeight - (parseFloat(page.scrollPaddingBottom) || 0);
  const move = end > foot ? end - foot : Math.min(0, end - line - top);
  if (move !== 0) window.scrollBy({ top: move, behavior: "instant" });
}

/**
 * The on-screen keyboard opens after the focus event and resizes the window (Capacitor's SystemBars pads the WebView by
 * the keyboard height; hosts with `interactive-widget=resizes-content` shrink the visual viewport). Each resize while a
 * field of `form` has focus brings that field back into view, and in a text the line with the caret, so the keyboard
 * never covers what is being typed.
 */
function useKeepFocusedFieldVisible(form: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport;
    function onResize() {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || !form.current?.contains(active))
        return;
      active.scrollIntoView?.({ block: "nearest" });
      // A text has a laid out height; a test DOM lays nothing out.
      if (active instanceof HTMLTextAreaElement && active.clientHeight > 0)
        revealCaret(active);
    }
    window.addEventListener("resize", onResize);
    viewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      viewport?.removeEventListener("resize", onResize);
    };
  }, [form]);
}

/** "Discard what you wrote? [Discard] [Keep writing]": asked only when there is something unsaved to lose. */
export function DiscardAsk({
  labels: t,
  onDiscard,
  onKeep,
  ask = t.discardAsk,
  keepLabel = t.keepWriting,
}: {
  labels: JournalLabels;
  onDiscard: () => void;
  onKeep: () => void;
  /** The question; a form whose text is kept as a draft asks whether to keep it (`draftKeepAsk`). */
  ask?: string;
  /** The safe choice's name. */
  keepLabel?: string;
}) {
  // The safe choice takes the focus, as in the shell's own question (unsaved-guard.tsx): Enter keeps the text.
  const keep = useRef<HTMLButtonElement>(null);
  // Asked from outside the form (Vecka, an entry opened beside it), the question may stand below the view: it comes
  // into view, no further than it must.
  useEffect(() => {
    keep.current?.focus({ preventScroll: true });
    keep.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div className="journal-undo" role="group" data-key-layer="">
      <p role="status">{ask}</p>
      <div className="journal-actions">
        <button type="button" className="sk-btn--danger" onClick={onDiscard}>
          {t.discardYes}
        </button>
        <button
          ref={keep}
          type="button"
          className="sk-btn--secondary"
          onClick={onKeep}
        >
          {keepLabel}
        </button>
      </div>
    </div>
  );
}
