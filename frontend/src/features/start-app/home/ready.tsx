import { useId, useRef, useState, type RefObject } from "react";

import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import { buttonClass } from "../../mcp-apps/ui/button";
import type { useReceipt } from "../../mcp-apps/ui/receipt";
import { ErrorNotice } from "../../mcp-apps/ui/states";
import type { HomeLabels } from "./labels";
import { phraseTitle, readyTime, type StartReadyRow } from "./model";
import { withId, withoutId } from "./sets";
import type { HomeTransport } from "./transport";

export type ReadyState = ReturnType<typeof useReady>;

/** Puts text on the clipboard where the frame may; undefined where it has no clipboard to write to. */
function clipboardWriter(): ((text: string) => Promise<void>) | undefined {
  const clipboard =
    typeof navigator === "undefined" ? undefined : navigator.clipboard;
  return clipboard?.writeText ? (text) => clipboard.writeText(text) : undefined;
}

/**
 * The ready conversations' answers. Skipping is the one write: it is sent once per press (a retry of the same press
 * reuses its idempotency key), the card leaves at once, and the receipt offers Ångra. Starting sends the phrase; where
 * the host could not send it the card shows the phrase as text instead, and copying puts the phrase (with the
 * conversation's id, as the sent one has) on the clipboard to paste in Claude. Copying writes nothing to the server.
 */
export function useReady({
  api,
  t,
  receipt,
  reload,
  titleRef,
}: {
  api: HomeTransport;
  t: HomeLabels;
  receipt: ReturnType<typeof useReceipt>;
  reload: () => void;
  titleRef: RefObject<HTMLHeadingElement | null>;
}) {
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
  ) => {
    const skip = api.skip;
    if (!skip || running.current.has(row.id)) return;
    const signature = `${row.id}:${undo ? "undo" : "skip"}:${row.version}`;
    const pending = keyFor(keys.current.get(signature), signature);
    keys.current.set(signature, pending);
    running.current.add(row.id);
    setBusy((now) => withId(now, row.id));
    skip(row.id, undo, pending.key).then(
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
    write(
      row,
      false,
      () => {
        setHidden((now) => withId(now, row.id));
        // The card leaves: the focus goes to the page's title rather than to nothing.
        titleRef.current?.focus();
        receipt.show({
          message: t.skipped(row.title),
          undo: { label: t.undo, onUndo: () => unskip(row) },
        });
        reload();
      },
      () => setFailed((now) => withId(now, row.id)),
    );
  };

  const start = (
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
      () => receipt.show({ message: t.copied }),
      () => receipt.show({ message: t.copyFailed }),
    );
  };

  return {
    hidden,
    busy,
    failed,
    unsent,
    skip: api.skip ? skip : undefined,
    start,
    copy: writeClipboard ? copy : undefined,
  };
}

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
 * page, so it draws no surface of its own, its copy button is secondary, and the phrase is left to the receipt
 * ("Kopierad. Klistra in i Claude."). The buttons keep their 48 targets.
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
  const primary = send
    ? { label: t.start, onPress: () => ready.start(row, send) }
    : ready.copy
      ? { label: t.copyPhrase, onPress: () => ready.copy?.(row) }
      : undefined;
  return (
    <div aria-busy={busy || undefined}>
      <article
        className={compact ? "start-ready" : "sk-card start-ready"}
        data-compact={compact || undefined}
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
            {t.copyHint}
            {compact ? null : (
              <span className="start-home-say-copied">
                {`${t.phraseLead}: `}
                <span className="start-home-say-phrase">{phrase}</span>
              </span>
            )}
          </p>
        ) : (
          <p className="start-home-say">
            <span className="start-home-say-lead">{t.sayInClaude}</span>{" "}
            <span className="start-home-say-phrase">{phrase}</span>
          </p>
        )}
        {primary || ready.skip ? (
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
            {ready.skip ? (
              <button
                type="button"
                className={buttonClass("quiet", "sk-btn--compact")}
                aria-label={t.skip}
                {...held}
                onClick={busy ? undefined : () => ready.skip?.(row)}
              >
                {t.skipShort}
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
