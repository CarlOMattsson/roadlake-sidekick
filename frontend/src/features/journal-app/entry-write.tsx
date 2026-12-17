import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type RefObject,
} from "react";
import { ownerToday } from "../mcp-apps/app-timezone";
import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { BackHeader } from "../mcp-apps/ui/back-header";
import { ErrorNotice, maybeConnection } from "../mcp-apps/ui/states";
import { useBackClaim, useUnsavedGuard } from "../mcp-apps/unsaved-guard";
import { calendarDate, formatDayHeading } from "./dates";
import {
  countWords,
  FocusBar,
  FocusForm,
  FocusMeta,
  FocusText,
  FocusTitle,
  saveKeyName,
} from "./entry-focus";
import { entryFitsBody, TEXT_MAX, TITLE_MAX } from "./entry-limits";
import type { JournalLabels } from "./labels";
import { writeFailure, type WriteFailure } from "./transport";
import "./journal.css";
import "./entry.css";

/**
 * Keeps the focused field in view when the on-screen keyboard opens (phones): the browser scrolls the field into
 * view on its own in most hosts, this covers the ones that do not. Absent in a test DOM, so optional.
 */
export function keepVisible(event: FocusEvent<HTMLElement>) {
  const target = event.target;
  target.scrollIntoView?.({ block: "nearest" });
}

/**
 * The on-screen keyboard opens after the focus event and resizes the window (Capacitor's SystemBars pads the WebView by
 * the keyboard height; hosts with `interactive-widget=resizes-content` shrink the visual viewport). Each resize while a
 * field of `form` has focus brings that field back into view, so the keyboard never covers what is being typed.
 */
export function useKeepFocusedFieldVisible(
  form: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    const viewport = window.visualViewport;
    function onResize() {
      const active = document.activeElement;
      if (active instanceof HTMLElement && form.current?.contains(active))
        active.scrollIntoView?.({ block: "nearest" });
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
}: {
  labels: JournalLabels;
  onDiscard: () => void;
  onKeep: () => void;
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
    <div className="journal-undo" role="group">
      <p role="status">{t.discardAsk}</p>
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
          {t.keepWriting}
        </button>
      </div>
    </div>
  );
}

/** The form's Cancel with a step after it: the step runs once nothing written is lost (EntryTextForm `leaveRef`). */
export type LeaveForm = (then: () => void) => void;

/**
 * The view's side of `leaveRef`: `afterForm(step)` takes the step at once while no form is open, and through the
 * open form's Cancel (which asks first when something is written) while one is.
 */
export function useLeaveForm() {
  const leaveRef = useRef<LeaveForm | null>(null);
  const afterForm = useCallback((then: () => void) => {
    const leave = leaveRef.current;
    if (leave) leave(then);
    else then();
  }, []);
  return { leaveRef, afterForm };
}

type Problem = "title" | "text" | "tooLong";
/**
 * How the last save ended when it did not: a refusal or failure Sidekick answered with its own code (`WriteFailure`),
 * or `unknown` when no such answer came after the write was sent, so the entry may or may not have been saved.
 */
type Failure = WriteFailure | "unknown";

/**
 * Whether a failed save leaves its outcome open: only an answer that carries Sidekick's closed error code says the
 * write was not made. A timeout, a lost connection or a host error does not (`maybeConnection`).
 */
export function saveOutcomeUnknown(error: unknown): boolean {
  return maybeConnection(error);
}

/**
 * Looks for a save whose answer never came: true when the entry is there (the parent then closes the form as after a
 * save), false when it is surely not, and a rejection when the check itself could not be made.
 */
export type CheckSaved = (values: {
  title: string;
  text: string;
}) => Promise<boolean>;

/**
 * The owner's own words as a focus view (entry-focus.tsx): a new entry (title and text) or text added to an entry
 * (text only). It keeps what was typed through every failure and says so calmly. `submit` writes with the idempotency
 * key of this attempt; the key is the same on a retry of the same values and a new one as soon as the values or
 * `signatureBase` (the target and version) differ. The form is closed by the parent after a successful write.
 * Ctrl or Cmd with Enter saves; Escape cancels, and asks first only when something is written. The phone's Back does what
 * Cancel does (useBackClaim), so a Back never leaves the app with the text.
 *
 * `page`: the writing view is the whole page (the phone's day). A head that stays in view takes the room head's place:
 * "‹ Journal" (Cancel, which asks first when something is written) and Save, which the keyboard never covers; what
 * went wrong and the question to discard stand under it. Without it Save and Cancel rest at the foot.
 *
 * `leaveRef`: where the form is not the whole page (the rail, an inline day) the view around it can still take it away
 * (Dag | Vecka, an entry opened). The form puts its Cancel there with a step to take after it: the step runs at once
 * when nothing is written, and after Discard when something is; Keep writing drops it.
 */
export function EntryTextForm({
  labels: t,
  kind,
  note,
  date,
  signatureBase,
  submit,
  onCancel,
  onConflict,
  page = false,
  leaveRef,
  checkSaved,
}: {
  labels: JournalLabels;
  kind: "new" | "append";
  /** What the quiet line names when the entry's day is not known: the line the form used to show under its heading. */
  note?: string;
  /** The day (YYYY-MM-DD) the text belongs to; a new entry's `signatureBase` is it too, so it is read from there. */
  date?: string;
  /** Names what the write targets (day, or entry and version), so a changed target gets a new key. */
  signatureBase: string;
  submit: (
    values: { title: string; text: string },
    idempotencyKey: string,
  ) => Promise<void>;
  onCancel: () => void;
  /** A stale version: the parent reads the entry again, and the text stays in the form. */
  onConflict?: () => void;
  /** The form is the whole page, under its own head (see above). */
  page?: boolean;
  /** Filled with the form's Cancel and a step to take after it (see above). */
  leaveRef?: RefObject<LeaveForm | null>;
  /**
   * Checks whether a save without an answer went through (see `CheckSaved`). Without it every failure reads as not
   * saved, and Try again saves with the same key.
   */
  checkSaved?: CheckSaved;
}) {
  const isNew = kind === "new";
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<Problem>();
  const [failure, setFailure] = useState<Failure>();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  // The values of the save whose outcome is open, and whether a check of it is running or could not be made.
  const unsettled = useRef<{ title: string; text: string } | undefined>(
    undefined,
  );
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  useUnsavedGuard(title.trim() !== "" || text.trim() !== "");
  const pendingKey = useRef<PendingKey | undefined>(undefined);
  const titleInput = useRef<HTMLTextAreaElement>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const textId = useId();
  const errorId = useId();
  const heading = isNew ? t.newEntryHeading : t.appendText;
  useKeepFocusedFieldVisible(formRef);

  // Focus moves into the form the user just opened, without the browser's own scroll: a new entry opens with the day
  // heading and the form in view (scrolled to the top, no jump to a half-open keyboard); an appended text is
  // brought into view where it is.
  useEffect(() => {
    (isNew ? titleInput : textInput).current?.focus({ preventScroll: true });
    if (isNew) {
      const root = document.scrollingElement;
      if (root) root.scrollTop = 0;
    } else formRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [isNew]);

  // Runs from the button's click or the key: the App iframe is sandboxed without allow-forms, so no submit event is
  // dispatched.
  function save() {
    if (busy) return;
    if (isNew && title.trim() === "") {
      setProblem("title");
      titleInput.current?.focus();
      return;
    }
    if (text.trim() === "") {
      setProblem("text");
      textInput.current?.focus();
      return;
    }
    const values = { title: title.trim(), text };
    if (!entryFitsBody(values.title, values.text)) {
      setProblem("tooLong");
      textInput.current?.focus();
      return;
    }
    const pending = keyFor(
      pendingKey.current,
      JSON.stringify([kind, signatureBase, values.title, values.text]),
    );
    pendingKey.current = pending;
    setBusy(true);
    setFailure(undefined);
    setCheckFailed(false);
    submit(values, pending.key)
      .then(() => {
        pendingKey.current = undefined;
      })
      .catch((error: unknown) => {
        if (checkSaved && saveOutcomeUnknown(error)) {
          unsettled.current = values;
          setFailure("unknown");
          return;
        }
        const how = writeFailure(error);
        setFailure(how);
        if (how === "conflict") onConflict?.();
      })
      .finally(() => setBusy(false));
  }

  /**
   * Check status: reads what the server holds. Found, the parent closes the form as after a save; surely not there,
   * the failure is a plain one and Try again saves with the same key; a check that fails keeps the question open.
   */
  function checkStatus() {
    const values = unsettled.current;
    if (!checkSaved || !values || checking) return;
    setChecking(true);
    checkSaved(values)
      .then((found) => {
        if (found) {
          pendingKey.current = undefined;
          return;
        }
        setCheckFailed(false);
        setFailure("failed");
      })
      .catch(() => setCheckFailed(true))
      .finally(() => setChecking(false));
  }

  // The step a `leaveRef` asked for, taken after Discard; Keep writing drops it.
  const afterDiscard = useRef<(() => void) | undefined>(undefined);
  const written = title.trim() !== "" || text.trim() !== "";

  /** Closes the question and gives the focus back to the text, where the writing goes on. */
  function keepWriting() {
    afterDiscard.current = undefined;
    setAsking(false);
    textInput.current?.focus({ preventScroll: true });
  }

  function discard() {
    const then = afterDiscard.current;
    afterDiscard.current = undefined;
    onCancel();
    then?.();
  }

  /** Escape asks only when something is written; a second Escape while it asks keeps writing. */
  function cancel() {
    if (busy) return;
    if (asking) keepWriting();
    else if (written) setAsking(true);
    else onCancel();
  }

  /** Cancel with a step after it, for the view around the form (`leaveRef`). */
  function leaveThen(then: () => void) {
    if (busy) return;
    if (!written) {
      onCancel();
      then();
      return;
    }
    afterDiscard.current = then;
    setAsking(true);
  }

  useBackClaim(cancel);
  useEffect(() => {
    if (!leaveRef) return undefined;
    leaveRef.current = leaveThen;
    return () => {
      leaveRef.current = null;
    };
  });

  const failureText =
    failure === "unknown"
      ? checkFailed
        ? t.entryCheckFailed
        : t.entrySaveUnknown
      : failure === "conflict"
        ? t.entryEditConflict
        : failure === "invalid"
          ? t.entryInvalid
          : failure === "forbidden"
            ? t.forbiddenWrite
            : failure
              ? isNew
                ? t.entryCreateFailed
                : t.appendTextFailed
              : undefined;

  const day = date ?? (calendarDate.test(signatureBase) ? signatureBase : "");
  const dayText = day
    ? formatDayHeading(day, t.dateLocale, ownerToday())
    : note;
  const saveName = isNew ? t.save : t.appendTextSave;
  const saveButton = (
    <button
      type="button"
      className={`sk-btn--primary${page ? " sk-btn--compact" : ""}`}
      disabled={busy}
      aria-busy={busy || undefined}
      aria-keyshortcuts="Control+Enter Meta+Enter"
      title={`${saveName} (${saveKeyName()})`}
      onClick={save}
    >
      {saveName}
    </button>
  );
  // A failure Save can repeat offers Try again beside its line. An open outcome offers Check status instead: saving
  // again before knowing reads to the owner as a second entry, even though the same key keeps it to one.
  const failureNotice = failureText ? (
    <ErrorNotice
      placement="row"
      locale={t.dateLocale}
      message={failureText}
      onRetry={failure === "failed" ? save : undefined}
      retrying={busy}
    >
      {failure === "unknown" && (
        <button
          type="button"
          className="sk-error-retry sk-error-retry--text"
          aria-busy={checking || undefined}
          aria-disabled={checking || undefined}
          onClick={checkStatus}
        >
          {checking ? t.checkingStatus : t.checkStatus}
        </button>
      )}
    </ErrorNotice>
  ) : null;
  const discardAsk = (
    <DiscardAsk labels={t} onDiscard={discard} onKeep={keepWriting} />
  );
  // A new entry names what it is and the day it is saved on before anything is typed; added text keeps its heading for
  // the reader only, as the entry it is added to stands above it.
  // Mid-line a Swedish day keeps its own small letter ("Ny anteckning · tisdag 3 november"); English names stay capital.
  const contextDay =
    dayText && t.dateLocale.startsWith("sv")
      ? dayText.charAt(0).toLocaleLowerCase(t.dateLocale) + dayText.slice(1)
      : dayText;
  const context = isNew && day ? `${heading} · ${contextDay}` : undefined;

  return (
    <FocusForm
      formRef={formRef}
      label={heading}
      onSave={save}
      onCancel={cancel}
      onFocus={keepVisible}
    >
      {page && (
        <div className="journal-write-head">
          <div className="journal-write-bar">
            <BackHeader label={t.title} onBack={cancel} />
            {saveButton}
          </div>
          {asking ? discardAsk : failureNotice}
        </div>
      )}
      <h3
        className={
          context ? "journal-focus-context" : "journal-visually-hidden"
        }
      >
        {context ?? heading}
      </h3>
      {isNew && (
        <>
          <FocusTitle
            id={titleId}
            label={t.titleLabel}
            placeholder={t.titlePlaceholder}
            value={title}
            maxLength={TITLE_MAX}
            disabled={busy}
            invalid={problem === "title"}
            describedBy={problem === "title" ? errorId : undefined}
            inputRef={titleInput}
            onChange={(value) => {
              setProblem(undefined);
              setTitle(value);
            }}
            onEnter={() => textInput.current?.focus()}
          />
          {problem === "title" && (
            <p id={errorId} role="alert">
              {t.titleRequired}
            </p>
          )}
        </>
      )}
      <FocusText
        id={textId}
        label={isNew ? t.entryTextLabel : t.appendTextLabel}
        placeholder={isNew ? t.textPlaceholder : t.appendPlaceholder}
        value={text}
        maxLength={TEXT_MAX}
        disabled={busy}
        invalid={problem === "text" || problem === "tooLong"}
        describedBy={
          problem === "text" || problem === "tooLong" ? errorId : undefined
        }
        inputRef={textInput}
        onChange={(value) => {
          setProblem(undefined);
          setText(value);
        }}
      />
      {problem === "text" && (
        <p id={errorId} role="alert">
          {isNew ? t.entryTextRequired : t.appendTextRequired}
        </p>
      )}
      {problem === "tooLong" && (
        <p id={errorId} role="alert">
          {t.entryTooLong}
        </p>
      )}
      {/* The day stands in the context line of a new entry, so the quiet line under the text counts the words only. */}
      <FocusMeta>
        {t.writeMeta(context ? undefined : dayText, countWords(text))}
      </FocusMeta>
      {!isNew && <p className="journal-muted">{t.appendTextNote}</p>}
      {!page && failureNotice}
      {!page && (
        <FocusBar>
          {asking ? (
            discardAsk
          ) : (
            <div className="journal-actions sk-form-actions">
              {saveButton}
              {/* Avbryt is the quiet text button beside Save, as in every form of the family. */}
              <button
                type="button"
                className="sk-btn--quiet"
                disabled={busy}
                aria-keyshortcuts="Escape"
                onClick={cancel}
              >
                {t.cancel}
              </button>
            </div>
          )}
        </FocusBar>
      )}
    </FocusForm>
  );
}
