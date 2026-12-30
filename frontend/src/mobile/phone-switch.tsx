/**
 * Switching phones, on the phone the owner leaves: one screen over the settings, opened from their "Byta telefon" row and
 * from this phone's own row in Anslutningar. It says what the phone still holds, by kind and count and never its words
 * (phone-left.ts), sends what waits, and gives a receipt.
 *
 * The receipt needs both: the phone holds nothing (a write leaves its queue only when the server has taken it), and the
 * server answered the run that was made here. Otherwise the screen says what is missing, or that it cannot be confirmed;
 * an empty queue alone is never called "arrived". Opening the screen, and coming back to it, asks the server at once.
 *
 * A connection revoked from the server ends the pairing on the run's first answer, which erases what waits and replaces
 * this screen with the pairing form. So what is unsent is counted before the run and handed to the form (`onAtStake`),
 * which then says how much did not arrive.
 *
 * Disconnecting is offered in every state: a check of the phone never holds back the owner who wants it off.
 */
import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { ownerDateFormat } from "@/features/mcp-apps/app-timezone";
import { BackHeader } from "@/features/mcp-apps/ui/back-header";
import { Button } from "@/features/mcp-apps/ui/button";
import { AppFrame } from "@/features/mcp-apps/ui/layout";
import { Notice } from "@/features/mcp-apps/ui/notice";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import {
  hasOpen,
  healthLeft,
  LeftHealthContext,
  readLeft,
  unsentCount,
  useLeft,
  type LeftHere,
} from "./phone-left";
import { switchLabelsFor, type SwitchLabels } from "./phone-switch-labels";
import { QueueNotice, type QueueNoticeProps } from "./queue-notice";
import type { SidekickNativePlugin } from "./sidekick-native";
import { Unpair, type UnpairNative } from "./unpair";
import "./settings-panel.css";
import "./phone-switch.css";

export type SwitchNative = UnpairNative &
  QueueNoticeProps["native"] &
  Pick<SidekickNativePlugin, "sendWaiting" | "forgetLostTaps">;

/**
 * How the run made here ended: under way, answered by the server (and when), not answered, or followed by a count that
 * could not be taken, which leaves nothing to rest a receipt on.
 */
type Run =
  | { phase: "running" }
  | { phase: "answered"; at: Date }
  | { phase: "silent" }
  | { phase: "uncounted" };

type Row = [name: string, count: number];

function kindRows(
  counts: LeftHere["waiting"],
  labels: SwitchLabels["kinds"],
): Row[] {
  const known = Object.keys(labels).filter((kind) => kind !== "other");
  const count = (kind: string) => counts[kind as keyof typeof counts] ?? 0;
  const rows = known.map((kind): Row => [
    labels[kind as keyof typeof labels],
    count(kind),
  ]);
  const other = Object.keys(counts)
    .filter((kind) => !known.includes(kind))
    .reduce((all, kind) => all + count(kind), 0);
  return [...rows, [labels.other, other] satisfies Row].filter(
    ([, n]) => n > 0,
  );
}

/** One group of what is left: its heading, a row per kind with its count, what it means and its way on. Nothing when empty. */
function Group({
  heading,
  rows,
  text,
  children,
}: {
  heading: string;
  rows: Row[];
  text: string;
  children?: ReactNode;
}) {
  const shown = rows.filter(([, count]) => count > 0);
  if (shown.length === 0) return null;
  return (
    <section className="mobile-switch__group">
      <h3 className="mobile-settings__section">{heading}</h3>
      <ul className="mobile-switch__rows" aria-label={heading}>
        {shown.map(([name, count]) => (
          <li key={name} className="mobile-switch__row">
            <span>{name}</span>
            <span className="mobile-switch__count">{count}</span>
          </li>
        ))}
      </ul>
      <p className="mobile-settings__meta">{text}</p>
      {children}
    </section>
  );
}

export type PhoneSwitchProps = {
  native: SwitchNative;
  locale: AppLocale;
  /** Where Back leads: the settings, or the room whose row opened the screen. */
  backLabel: string;
  onBack: () => void;
  /** Changes when the app comes back to the foreground: the server is asked again. */
  refreshKey: number;
  onUnpaired: (serverRevoked: boolean, healthLeft?: boolean) => void;
  /**
   * How many changes are unsent, for the pairing form to tell of should the pairing end under this screen. Zero takes it
   * back. Must be stable across renders. Absent outside a pairing gate.
   */
  onAtStake?: (unsent: number) => void;
  /** A write was put back or removed on this screen: the rooms, which show what waits and was refused, read again. */
  onQueueChanged?: () => void;
};

export function PhoneSwitch({
  native,
  locale,
  backLabel,
  onBack,
  refreshKey,
  onUnpaired,
  onAtStake,
  onQueueChanged,
}: PhoneSwitchProps) {
  const labels = switchLabelsFor(locale);
  const health = useContext(LeftHealthContext);
  const root = useRef<HTMLElement>(null);
  const [left, readAgain, replaceLeft] = useLeft(native, refreshKey);
  const [attempt, setAttempt] = useState(0);
  // An outcome belongs to the question it answers: from a return to the app or a press, the run is under way again.
  const question = `${refreshKey}:${attempt}`;
  const [outcome, setOutcome] = useState<{ question: string; run: Run }>();
  const run: Run =
    outcome?.question === question ? outcome.run : { phase: "running" };
  const [showFailed, setShowFailed] = useState(false);
  const askAgain = useCallback(() => setAttempt((n) => n + 1), []);
  const atStake = useCallback(
    (now: LeftHere) => onAtStake?.(unsentCount(now)),
    [onAtStake],
  );
  // Runs under way. They go on when the screen is left, and until they have ended the count still stands.
  const sending = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (sending.current === 0) onAtStake?.(0);
    };
  }, [onAtStake]);

  useEffect(() => {
    root.current?.focus();
  }, []);

  // One run per opening, return to the app and press. What is left is read once the run has ended and shown together with
  // its outcome, so the receipt never rests on a count from before it.
  useEffect(() => {
    let live = true;
    const ask = async () => {
      let next: Run = { phase: "silent" };
      sending.current += 1;
      // Counted before the run: a refused credential leaves nothing to count afterwards.
      const before = await readLeft(native, health).catch(() => undefined);
      if (before) atStake(before);
      try {
        if ((await native.sendWaiting?.())?.answered)
          next = { phase: "answered", at: new Date() };
      } catch {
        // No answer, or a phone that cannot make the run: not confirmed.
      }
      // Health has a run of its own, made only when something of it is left: it also reads Health Connect.
      if (before && healthLeft(before))
        await health?.refresh().catch(() => undefined);
      const fresh = await readLeft(native, health).catch(() => undefined);
      sending.current -= 1;
      // Still paired, so nothing was erased. On a screen that is left, the count is taken back.
      if (fresh && !mounted.current && sending.current === 0) onAtStake?.(0);
      if (!live) return;
      if (fresh) replaceLeft(fresh);
      else next = { phase: "uncounted" };
      setOutcome({ question, run: next });
    };
    void ask();
    return () => {
      live = false;
    };
  }, [native, health, question, replaceLeft, atStake, onAtStake]);

  const unreadable = left.phase === "failed" || run.phase === "uncounted";
  const value = !unreadable && left.phase === "ready" ? left.value : undefined;
  // And as the screen reads it: what was added while it is open counts too.
  useEffect(() => {
    if (value) atStake(value);
  }, [value, atStake]);
  const open = value !== undefined && hasOpen(value);
  const arrived =
    value !== undefined && !open && !value.damaged && run.phase === "answered";
  const running = run.phase === "running";

  // The button that asked may go with what it asked for: the focus then stays on the screen.
  useEffect(() => {
    if (!running && document.activeElement === document.body)
      root.current?.focus();
  }, [running, value]);

  const headline = open
    ? labels.notYet
    : running && !value?.damaged
      ? labels.checkingTitle
      : labels.unconfirmed;

  const waits = value !== undefined && Object.keys(value.waiting).length > 0;
  const askButton = (
    <div className="mobile-settings__actions">
      <Button
        variant="primary"
        aria-disabled={running || undefined}
        aria-busy={running || undefined}
        onClick={() => {
          if (!running) askAgain();
        }}
      >
        {waits ? labels.send : labels.checkAgain}
      </Button>
    </div>
  );

  return (
    <AppFrame mode="full">
      <section
        ref={root}
        className="mobile-settings"
        aria-label={labels.title}
        tabIndex={-1}
        lang={locale}
      >
        <BackHeader label={backLabel} onBack={onBack} title={labels.title} />
        <p className="mobile-settings__text mobile-switch__intro">
          {labels.intro}
        </p>
        {unreadable ? (
          <ErrorNotice
            locale={locale}
            message={labels.unreadable}
            placement="row"
            onRetry={() => {
              readAgain();
              askAgain();
            }}
          />
        ) : arrived && run.phase === "answered" ? (
          <Notice tone="success" className="mobile-switch__status">
            <strong className="mobile-switch__headline">
              {labels.receipt}
            </strong>
            {labels.receiptText(
              ownerDateFormat(locale === "en" ? "en-GB" : "sv-SE", {
                hour: "2-digit",
                minute: "2-digit",
              }).format(run.at),
            )}
          </Notice>
        ) : (
          <Notice className="mobile-switch__status">
            <strong className="mobile-switch__headline">{headline}</strong>
            {running
              ? labels.checking
              : [
                  run.phase === "silent" && labels.noAnswer,
                  value?.damaged && labels.damaged,
                ]
                  .filter(Boolean)
                  .join(" ")}
          </Notice>
        )}
        {arrived ? (
          <p className="mobile-settings__meta mobile-switch__after">
            {labels.openForm}
          </p>
        ) : null}
        {left.phase === "ready" &&
        !waits &&
        (run.phase === "silent" || (running && attempt > 0))
          ? askButton
          : null}
        {value ? (
          <>
            <Group
              heading={labels.waiting.heading}
              rows={kindRows(value.waiting, labels.kinds)}
              text={labels.waiting.text}
            >
              {askButton}
            </Group>
            <Group
              heading={labels.failed.heading}
              rows={kindRows(value.failed, labels.kinds)}
              text={labels.failed.text}
            >
              <div className="mobile-settings__actions">
                <Button
                  aria-expanded={showFailed}
                  onClick={() => setShowFailed((shown) => !shown)}
                >
                  {labels.failed.show}
                </Button>
              </div>
              {showFailed ? (
                <QueueNotice
                  native={native}
                  locale={locale}
                  refreshKey={refreshKey}
                  onChanged={() => {
                    readAgain();
                    onQueueChanged?.();
                  }}
                />
              ) : null}
            </Group>
            <Group
              heading={labels.drafts.heading}
              rows={[
                [labels.drafts.journal, value.journalDrafts],
                [labels.drafts.plan, value.planDrafts],
                [labels.drafts.photos, value.journalPhotos],
              ]}
              text={labels.drafts.text}
            />
            <Group
              heading={labels.unanswered.heading}
              rows={[
                [labels.unanswered.entry, value.openEntries],
                [labels.unanswered.decision, value.openDecisions],
              ]}
              text={labels.unanswered.text}
            />
            <Group
              heading={labels.health.heading}
              rows={[
                [labels.health.waiting, value.healthWaiting],
                [labels.health.deleting, value.healthDeleting],
              ]}
              text={labels.health.text}
            >
              {waits ? null : askButton}
            </Group>
            <Group
              heading={labels.lost.heading}
              rows={[[labels.lost.row, value.lostTaps]]}
              text={labels.lost.text}
            >
              <div className="mobile-settings__actions">
                <Button
                  onClick={() => {
                    native
                      .forgetLostTaps?.({ seen: value.lostTaps })
                      .then(readAgain, readAgain);
                  }}
                >
                  {labels.lost.seen}
                </Button>
              </div>
            </Group>
          </>
        ) : null}
        <div className="mobile-switch__unpair">
          <Unpair native={native} locale={locale} onUnpaired={onUnpaired} />
        </div>
      </section>
    </AppFrame>
  );
}
