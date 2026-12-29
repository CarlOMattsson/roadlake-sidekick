import { useId, useRef, useState, type RefObject } from "react";

import {
  beginHandover,
  copiedAt,
  endHandover,
  useEndUnlisted,
  useHandover,
} from "../../mcp-apps/handover";
import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import { buttonClass } from "../../mcp-apps/ui/button";
import { clipboardWriter } from "../../mcp-apps/ui/clipboard";
import { copyInstructionLabelsFor } from "../../mcp-apps/ui/copy-instruction";
import type { useReceipt } from "../../mcp-apps/ui/receipt";
import { ErrorNotice } from "../../mcp-apps/ui/states";
import type { HomeLabels } from "./labels";
import {
  phraseTitle,
  readyTime,
  type StartHome,
  type StartReadyRow,
} from "./model";
import { withId, withoutId } from "./sets";
import type { HomeTransport } from "./transport";

export type ReadyState = ReturnType<typeof useReady>;

/**
 * The ready conversations' answers. Skipping is the one write: it is sent once per press (a retry of the same press
 * reuses its idempotency key), the card leaves at once, and the receipt offers Ångra. Starting sends the phrase; where
 * the host could not send it the card shows the phrase as text instead, and copying puts the phrase (with the
 * conversation's id, as the sent one has) on the clipboard to paste in Claude. Copying writes nothing to the server.
 *
 * A copy is kept as a handover to Claude for the day (handover.ts), so the card says it was begun after a switch of room
 * or a closed app. It ends when the owner cancels it, or when a read of Start no longer lists the conversation: it was
 * started, or laid aside.
 */
export function useReady({
  api,
  t,
  receipt,
  reload,
  titleRef,
  start,
}: {
  api: HomeTransport;
  t: HomeLabels;
  receipt: ReturnType<typeof useReceipt>;
  reload: () => void;
  titleRef: RefObject<HTMLHeadingElement | null>;
  /** Start as last read; none while it is read or could not be. */
  start?: StartHome;
}) {
  const day = start?.day ?? "";
  useEndUnlisted(READY, start?.ready?.items);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [unsent, setUnsent] = useState<ReadonlySet<string>>(new Set());
  const keys = useRef(new Map<string, PendingKey>());
  const running = useRef(new Set<string>());

  const write = (
    row: StartReadyRow,
    undo: boolean,
    done: () => void,
    fail: () => void,
  ): Promise<void> | undefined => {
    const skip = api.skip;
    if (!skip || running.current.has(row.id)) return;
    const signature = `${row.id}:${undo ? "undo" : "skip"}:${row.version}`;
    const pending = keyFor(keys.current.get(signature), signature);
    keys.current.set(signature, pending);
    running.current.add(row.id);
    setBusy((now) => withId(now, row.id));
    return skip(row.id, undo, pending.key).then(
      () => {
        running.current.delete(row.id);
        keys.current.delete(signature);
        setBusy((now) => withoutId(now, row.id));
        done();
      },
      () => {
        running.current.delete(row.id);
        setBusy((now) => withoutId(now, row.id));
        fail();
      },
    );
  };

  const unskip = (row: StartReadyRow) =>
    write(
      row,
      true,
      () => {
        setHidden((now) => withoutId(now, row.id));
        receipt.show({ message: t.unskipped(row.title) });
        reload();
      },
      () => receipt.show({ message: t.skipFailed }),
    );

  const skip = (row: StartReadyRow) => {
    setFailed((now) => withoutId(now, row.id));
    void write(
      row,
      false,
      () => {
        setHidden((now) => withId(now, row.id));
        // The card leaves: the focus goes to the page's title rather than to nothing.
        titleRef.current?.focus();
        receipt.show({
          message: t.skipped(row.title),
          undo: {
            label: t.undo,
            onUndo: () => unskip(row),
            record: READY + row.id,
          },
        });
        reload();
      },
      () => setFailed((now) => withId(now, row.id)),
    );
  };

  const begin = (
    row: StartReadyRow,
    sendMessage: (text: string) => Promise<boolean>,
  ) => {
    sendMessage(t.startMessage(phraseTitle(row.title), row.id)).then(
      (sent) => {
        if (sent) receipt.show({ message: t.sent });
        else setUnsent((now) => withId(now, row.id));
      },
      () => setUnsent((now) => withId(now, row.id)),
    );
  };

  const writeClipboard = clipboardWriter();
  const copy = (row: StartReadyRow) => {
    writeClipboard?.(t.startMessage(phraseTitle(row.title), row.id)).then(
      () => {
        beginHandover(READY + row.id, day);
        receipt.show({ message: t.copied });
      },
      () => receipt.show({ message: t.copyFailed }),
    );
  };

  const cancel = (row: StartReadyRow) => {
    endHandover(READY + row.id);
    receipt.show({
      message: copyInstructionLabelsFor(t.dateLocale).cancelled,
    });
  };

  return {
    hidden,
    busy,
    failed,
    unsent,
    skip: api.skip ? skip : undefined,
    start: begin,
    copy: writeClipboard ? copy : undefined,
    cancel,
    day,
  };
}

/** The handover of a ready conversation is kept under its id. */
const READY = "ready:";

/**
 * One conversation that is ready now, as a compact card: its title with "sedan 07:00" on the same
 * line, then the one thing to do and the way out. Where the host can send a message, "Starta" sends the phrase. Where
 * it cannot (the phone has no chat) and the frame has a clipboard, one line says where it starts and the primary answer
 * "Kopiera startfras" copies the exact phrase; the phrase itself stands under the line, so the owner sees what is
 * copied. With neither, "Säg till Claude" stands on a line of its own over the exact phrase, to say or type. "Inte idag"
 * is a tertiary text button beside it with its full 48 target: it lays the conversation aside for today on the server,
 * it is the way out, never the main act, and the receipt offers Ångra.
 *
 * `compact` is the card while "Nästa steg" shows a card above it: the conversation is then the second thing on the
 * page, or beside today's work: it draws no surface of its own, its copy button is secondary, and the phrase it copies
 * stays on the card as one muted line, so the owner sees what is copied before the press. The buttons keep their 48
 * targets.
 * The answers share one row down to a 320 px phone; where the card is too narrow for both (large text) they stand
 * stacked on purpose, each the card's full width (home.css).
 */
export function ReadyCard({
  row,
  t,
  ready,
  sendMessage,
  compact = false,
}: {
  row: StartReadyRow;
  t: HomeLabels;
  ready: ReadyState;
  sendMessage?: (text: string) => Promise<boolean>;
  /** The second thing on the page, under a "Nästa steg" card: no surface and a secondary act. */
  compact?: boolean;
}) {
  const titleId = useId();
  const send =
    sendMessage && !ready.unsent.has(row.id) ? sendMessage : undefined;
  const phrase = t.startPhrase(phraseTitle(row.title));
  const busy = ready.busy.has(row.id);
  const held = busy ? { "aria-disabled": true as const } : {};
  // A start phrase copied today with no result yet: the card says so, and continues or cancels instead.
  const open = useHandover(
    !send && ready.copy ? `ready:${row.id}` : undefined,
    ready.day,
  );
  const c = copyInstructionLabelsFor(t.dateLocale);
  const primary = send
    ? { label: t.start, onPress: () => ready.start(row, send) }
    : ready.copy
      ? {
          label: open ? c.resume : t.copyPhrase,
          onPress: () => ready.copy?.(row),
        }
      : undefined;
  const second = open
    ? { label: c.cancel, name: undefined, onPress: () => ready.cancel(row) }
    : ready.skip
      ? { label: t.skipShort, name: t.skip, onPress: () => ready.skip?.(row) }
      : undefined;
  return (
    <div aria-busy={busy || undefined}>
      <article
        className={compact ? "start-ready" : "sk-card start-ready"}
        data-compact={compact || undefined}
        data-sk-record={READY + row.id}
        aria-labelledby={titleId}
      >
        <div className="start-ready__head">
          <h4 className="sk-card__title start-ready__title" id={titleId}>
            {row.title}
          </h4>
          <span className="start-ready__since">
            {t.readySince(readyTime(row.local_time))}
          </span>
        </div>
        {send ? null : ready.copy ? (
          <p className="start-home-say">
            {open ? (
              <span className="start-home-say-open">
                <strong>{c.open}</strong>{" "}
                {c.since(copiedAt(open.at, t.dateLocale))}
              </span>
            ) : (
              t.copyHint
            )}
            <span className="start-home-say-copied">
              {`${t.phraseLead}: `}
              <span className="start-home-say-phrase">{phrase}</span>
            </span>
          </p>
        ) : (
          <p className="start-home-say">
            <span className="start-home-say-lead">{t.sayInClaude}</span>{" "}
            <span className="start-home-say-phrase">{phrase}</span>
          </p>
        )}
        {primary || second ? (
          <div className="start-ready__answers">
            {primary ? (
              <button
                type="button"
                className={buttonClass(
                  compact ? "secondary" : "primary",
                  "sk-btn--compact",
                )}
                {...held}
                onClick={busy ? undefined : primary.onPress}
              >
                {primary.label}
              </button>
            ) : null}
            {second ? (
              <button
                type="button"
                className={buttonClass("quiet", "sk-btn--compact")}
                aria-label={second.name}
                {...held}
                onClick={busy ? undefined : second.onPress}
              >
                {second.label}
              </button>
            ) : null}
          </div>
        ) : null}
      </article>
      {ready.failed.has(row.id) ? (
        <ErrorNotice
          locale={t.dateLocale}
          placement="row"
          message={t.skipFailed}
          onRetry={() => ready.skip?.(row)}
        />
      ) : null}
    </div>
  );
}
