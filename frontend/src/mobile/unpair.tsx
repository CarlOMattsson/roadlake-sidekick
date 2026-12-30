import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import {
  countsByKind,
  hasOpen,
  LeftHealthContext,
  readLeft,
  unansweredCount,
  unsentCount,
  useLeft,
  type LeftHere,
  type LeftNative,
} from "./phone-left";
import { switchLabelsFor, type SwitchLabels } from "./phone-switch-labels";
import { settingsLabelsFor } from "./settings-labels";
import type { SidekickNativePlugin } from "./sidekick-native";
import "./settings-panel.css";

export type UnpairNative = LeftNative & Pick<SidekickNativePlugin, "unpair">;

/** What disconnecting now loses, in a sentence or two. Nothing is said to be sent that could not be read. */
function lossText(left: LeftHere | undefined, labels: SwitchLabels): string {
  if (!left) return labels.lostWhenUnknown;
  const unsent = unsentCount(left);
  const unanswered = unansweredCount(left);
  const counted = [
    ...(unsent > 0 ? [labels.willBeLost(unsent)] : []),
    ...(unanswered > 0 ? [labels.mayBeLost(unanswered)] : []),
    ...(left.healthWaiting > 0 ? [labels.health.lost] : []),
    ...(left.healthDeleting > 0 ? [labels.health.undeleted] : []),
  ];
  if (counted.length > 0) return counted.join(" ");
  return hasOpen(left) || left.damaged ? labels.notSure : labels.nothingWaits;
}

/** Whether `now` holds more of some kind than the owner was told of in `seen`, even if the total is the same. */
function more(now: LeftHere, seen: LeftHere | undefined): boolean {
  if (!seen) return true;
  const told = countsByKind(seen);
  return Object.entries(countsByKind(now)).some(
    ([kind, count]) => count > (told[kind] ?? 0),
  );
}

/**
 * Disconnects this phone, from the settings and from the screen about switching phones. The first press asks; the confirm
 * button takes the focus, and Avbryt gives it back to the first button (as ContactArchiveToggle does). `advice` is the
 * settings' line on how a switch to a new phone loses nothing; the screen that is about the switch leaves it out.
 */
export function Unpair({
  native,
  locale,
  advice = false,
  onUnpaired,
}: {
  native: UnpairNative;
  locale: AppLocale;
  advice?: boolean;
  onUnpaired: (serverRevoked: boolean, healthLeft?: boolean) => void;
}) {
  const labels = settingsLabelsFor(locale);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const actionButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (confirming) confirmButton.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      actionButton.current?.focus();
    }
  }, [confirming]);

  function confirm() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    native.unpair().then(
      (result) => onUnpaired(result.serverRevoked, result.healthLeft === true),
      () => {
        setBusy(false);
        setFailed(true);
        restoreFocus.current = true;
        setConfirming(false);
      },
    );
  }

  if (!confirming)
    return (
      <>
        <div className="mobile-settings__actions">
          <button
            ref={actionButton}
            type="button"
            className="sk-btn sk-btn--secondary mobile-settings__unpair-open"
            onClick={() => setConfirming(true)}
          >
            {labels.unpair}
          </button>
        </div>
        {failed ? (
          <ErrorNotice
            locale={locale}
            message={labels.unpairFailed}
            placement="row"
          />
        ) : null}
      </>
    );
  return (
    <Question
      native={native}
      locale={locale}
      advice={advice}
      busy={busy}
      confirmRef={confirmButton}
      onConfirm={confirm}
      onCancel={() => {
        restoreFocus.current = true;
        setConfirming(false);
      }}
    />
  );
}

/**
 * The question itself. It counts what has not been sent and would be lost, and its confirm button does nothing until that
 * count is on screen, or is known not to be had. The press counts once more: when there is then more to lose than the
 * owner was told, or it can no longer be counted, the question says so and waits for another press. It never stands in the
 * way beyond that: a phone can always be disconnected. The confirm button is described by the question, so a screen reader
 * reads it with the focus.
 */
function Question({
  native,
  locale,
  advice,
  busy,
  confirmRef,
  onConfirm,
  onCancel,
}: {
  native: LeftNative;
  locale: AppLocale;
  advice: boolean;
  busy: boolean;
  confirmRef: RefObject<HTMLButtonElement | null>;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const labels = settingsLabelsFor(locale);
  const switchLabels = switchLabelsFor(locale);
  const health = useContext(LeftHealthContext);
  const [read, , replace] = useLeft(native);
  const [lostSight, setLostSight] = useState(false);
  const questionId = useId();
  const counting = read.phase === "reading";
  const shown = !lostSight && read.phase === "ready" ? read.value : undefined;
  const pressed = useRef(false);
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  async function press() {
    if (busy || counting || pressed.current) return;
    pressed.current = true;
    const now = await readLeft(native, health).catch(() => undefined);
    pressed.current = false;
    // Cancelled, or the screen left, while it counted: that press no longer stands.
    if (!open.current) return;
    if (now && more(now, shown)) {
      setLostSight(false);
      replace(now);
    } else if (!now && shown) setLostSight(true);
    else onConfirm();
  }

  return (
    <div className="mobile-settings__confirm">
      <div id={questionId} className="mobile-settings__question">
        <p className="mobile-settings__text">{labels.unpairQuestion}</p>
        <p className="mobile-settings__text" role="status">
          {counting ? switchLabels.counting : lossText(shown, switchLabels)}
        </p>
        {advice ? (
          <p className="mobile-settings__text">
            <strong>{labels.unpairSwitchLead}</strong> {labels.unpairSwitch}
          </p>
        ) : null}
      </div>
      <div className="mobile-settings__actions">
        <button
          ref={confirmRef}
          type="button"
          className="sk-btn sk-btn--danger mobile-settings__unpair"
          aria-describedby={questionId}
          aria-disabled={busy || counting || undefined}
          aria-busy={busy || undefined}
          onClick={() => void press()}
        >
          {busy ? labels.unpairing : labels.unpairConfirm}
        </button>
        <button
          type="button"
          className="sk-btn sk-btn--quiet"
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) onCancel();
          }}
        >
          {labels.cancel}
        </button>
      </div>
    </div>
  );
}
