import { useEffect, useRef, useState, type ReactNode } from "react";

import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { BackMenu } from "../mcp-apps/ui/back-menu";
import {
  ReceiptBar,
  useReceipt,
  type ReceiptState,
} from "../mcp-apps/ui/receipt";
import { Row } from "../mcp-apps/ui/row";
import { Segmented } from "../mcp-apps/ui/segmented";
import { EmptyState, ErrorNotice, SkeletonRows } from "../mcp-apps/ui/states";
import { Switch } from "../mcp-apps/ui/switch";
import {
  READING_STATES,
  type LibraryItemResult,
  type LibraryRow,
  type ReadingState,
} from "./contract";
import { FactsSection } from "./facts-section";
import type { LibraryLabels } from "./labels";
import { WebLink } from "../mcp-apps/ui/web-link";
import { webAddress } from "../mcp-apps/web-address";
import { Markdown } from "./markdown-view";
import { dayText, originOf, pageTarget, titleOf } from "./model";
import { AskClaude, LibraryOff, Section, type Ways } from "./parts";
import { isLibraryOff, type LibraryTransport } from "./transport";
import { useItem, useItemChange, type ItemState } from "./use-item";

/**
 * One source to read (the room's `item` view; the detail beside the list in a wide frame): its title and where it comes
 * from, what it says in short, the reading step and "Läs härnäst" with one tap each, the text through the safe Markdown
 * renderer, then its topics and fact cards. "Memorerad" is a line that tells what the cards have led to; nothing sets
 * it. What was captured of a source Claude has not tidied is shown as its own characters, marked as such, never rendered.
 */
export function ItemView({
  api,
  t,
  id,
  initial,
  refreshKey,
  onOpenLink,
  onNavigate,
  onBack,
  sendMessage,
}: {
  api: LibraryTransport;
  t: LibraryLabels;
  id: string;
  initial?: LibraryItemResult;
  refreshKey?: number;
  onOpenLink?: (url: string) => void;
  onBack?: () => void;
} & Ways) {
  const state = useItem(api, id, refreshKey, initial);
  const { read } = state;
  const item = read.phase === "ready" ? read.value.item : undefined;
  const change = useItemChange(api, item, state.replace, state.reload);
  const receipt = useReceipt(id);
  // Ångra runs after the write has landed: it needs the source at its new version, not the one it was shown at.
  const latestChange = useRef(change);
  useEffect(() => {
    latestChange.current = change;
  });
  // Moved to the trash here: the source leaves the page while its Ångra is offered, and then the view closes.
  const [gone, setGone] = useState(false);

  if (gone && item)
    return (
      <article className="lib-item">
        <EmptyState title={titleOf(item)} hint={t.removed} />
        <ReceiptBar receipt={receipt} />
      </article>
    );
  if (read.phase === "reading")
    return (
      <div className="lib-wait" aria-busy="true">
        <SkeletonRows rows={4} heading glyph={false} />
      </div>
    );
  if (read.phase === "failed")
    return isLibraryOff(read.cause) ? (
      <LibraryOff api={api} t={t} onTurnedOn={state.retry} />
    ) : (
      <ErrorNotice
        locale={t.dateLocale}
        subject="library:item"
        cause={read.cause}
        onRetry={state.retry}
      />
    );

  const row = change.shown ?? read.value.item;
  const waits = row.processing === "unprocessed";
  // The reading status and "Läs härnäst" are two things, but Läst ends the priority: the server takes the source off
  // the list, and the receipt says so with an Ångra that gives back both.
  const setReading = (reading_state: ReadingState) => {
    const before = row;
    void change.change({ reading_state }).then((saved) => {
      if (!saved || reading_state !== "read" || !before.read_next) return;
      receipt.show({
        message: t.readUnmarked,
        undo: {
          label: t.undo,
          onUndo: () =>
            latestChange.current.change({
              reading_state: before.reading_state,
              read_next: true,
              ...(before.reading_state === "skimmed" && before.skimmed_at
                ? { restore_skimmed_at: before.skimmed_at }
                : {}),
              ...(before.read_next_at
                ? { restore_read_next_at: before.read_next_at }
                : {}),
            }),
        },
      });
    });
  };
  const meta = [
    originOf(row, t),
    row.reading_minutes ? t.minutesLong(row.reading_minutes) : undefined,
    t.savedOn(dayText(row.created_at, t)),
  ].filter(Boolean);
  const askProcess = (
    <AskClaude
      label={t.askProcess}
      phrase={t.askProcessPhrase}
      t={t}
      sendMessage={sendMessage}
    />
  );
  return (
    <article className="lib-item">
      {api.trash ? (
        <ItemMenu
          trash={api.trash}
          t={t}
          row={row}
          receipt={receipt}
          onGone={setGone}
          onBack={onBack}
          onRestored={state.reload}
        />
      ) : null}
      <header className="lib-head">
        <h2 className="lib-title">{titleOf(row)}</h2>
        <p className="lib-note">{meta.join(" · ")}</p>
      </header>
      {row.summary ? <p className="lib-summary">{row.summary}</p> : null}
      {row.url && webAddress(row.url) ? (
        <WebLink
          href={row.url}
          className="sk-btn sk-btn--secondary sk-btn--compact lib-source"
          onOpenLink={onOpenLink}
        >
          {t.openSource}
        </WebLink>
      ) : null}
      <div className="lib-step">
        <Segmented<ReadingState>
          label={t.stateLabel}
          options={READING_STATES.map((value) => ({
            value,
            label: t.state[value],
          }))}
          value={row.reading_state}
          onChange={setReading}
        />
        {row.facts > 0 ? (
          <p className="lib-note" data-memorised={row.memorised || undefined}>
            {row.memorised ? (
              <>
                <strong>{t.memorised}.</strong> {t.memorisedBy(row.facts)}
              </>
            ) : (
              t.notMemorised(row.facts)
            )}
          </p>
        ) : null}
        {/* Read, the switch gives way to a line of the same height, so the text under it stays where it was. */}
        {row.reading_state === "read" ? (
          <p className="lib-next lib-next--ended">{t.readNextEnded}</p>
        ) : (
          <div className="lib-next">
            <span aria-hidden="true">{t.readNext}</span>
            <Switch
              label={t.readNext}
              checked={row.read_next}
              onChange={(read_next) => void change.change({ read_next })}
            />
          </div>
        )}
        {change.notice ? (
          <ErrorNotice
            locale={t.dateLocale}
            placement="row"
            message={
              change.notice === "changed" ? t.changedElsewhere : t.updateFailed
            }
          />
        ) : null}
      </div>
      {waits && !state.text?.trim() ? (
        <EmptyState title={t.unprocessedTitle} hint={t.unprocessedText}>
          {askProcess}
        </EmptyState>
      ) : (
        <ItemText
          t={t}
          state={state}
          raw={waits ? askProcess : undefined}
          ownText={!row.url}
          truncated={read.value.item.body_truncated === true}
          onOpenLink={onOpenLink}
          onRead={
            row.reading_state === "read" ? undefined : () => setReading("read")
          }
        />
      )}
      {row.topics.length > 0 ? (
        <Section title={t.topics}>
          <ul className="lib-rows">
            {row.topics.map((topic) => (
              <Row
                key={topic.id}
                primary={topic.title}
                navigates={Boolean(onNavigate)}
                onOpen={onNavigate && (() => onNavigate(pageTarget(topic)))}
              />
            ))}
          </ul>
        </Section>
      ) : null}
      {api.facts && !waits ? (
        <FactsSection
          api={api}
          t={t}
          row={row}
          receipt={receipt}
          refreshKey={refreshKey}
          onChanged={state.reload}
          sendMessage={sendMessage}
        />
      ) : null}
      <ReceiptBar receipt={receipt} />
    </article>
  );
}

/** The source's text, part by part, and "Markera som läst" at its end: where the reader is when it has been read. */
function ItemText({
  t,
  state,
  raw,
  ownText,
  truncated,
  onOpenLink,
  onRead,
}: {
  t: LibraryLabels;
  state: ItemState;
  /** The text is as it was captured: what can be done about that, and the text then stands as its own characters. */
  raw?: ReactNode;
  /** The owner's own text, not a page's: its line breaks are the writer's. */
  ownText: boolean;
  truncated: boolean;
  onOpenLink?: (url: string) => void;
  onRead?: () => void;
}) {
  if (!state.text?.trim()) return <p className="lib-note">{t.noText}</p>;
  return (
    <section className="lib-text" aria-label={t.text}>
      {raw ? (
        <>
          <div className="lib-raw-head">
            <p className="lib-note">{t.rawText}</p>
            {raw}
          </div>
          <p className="lib-raw">{state.text}</p>
        </>
      ) : (
        <Markdown text={state.text} breaks={ownText} onOpenLink={onOpenLink} />
      )}
      {state.hasMore ? (
        state.more === "failed" ? (
          <ErrorNotice
            locale={t.dateLocale}
            placement="row"
            message={t.moreFailed}
            onRetry={state.readOn}
          />
        ) : (
          <button
            type="button"
            className="sk-btn sk-btn--secondary"
            aria-busy={state.more === "busy" || undefined}
            onClick={state.readOn}
          >
            {t.readOn}
          </button>
        )
      ) : (
        <>
          {truncated ? <p className="lib-note">{t.truncated}</p> : null}
          {onRead ? (
            <button
              type="button"
              className="sk-btn sk-btn--secondary"
              onClick={onRead}
            >
              {t.markRead}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

/** The source's ⋯, in the shell's Back row: "Ta bort ur biblioteket", to the trash with Ångra. */
function ItemMenu({
  trash,
  t,
  row,
  receipt,
  onGone,
  onBack,
  onRestored,
}: {
  trash: NonNullable<LibraryTransport["trash"]>;
  t: LibraryLabels;
  row: LibraryRow;
  receipt: ReceiptState;
  onGone: (gone: boolean) => void;
  onBack?: () => void;
  onRestored: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const key = useRef<PendingKey | undefined>(undefined);

  function remove() {
    setFailed(false);
    key.current = keyFor(key.current, `move:${row.id}:${row.version}`);
    trash.move(row.id, row.version, key.current.key).then(
      (version) => {
        const back = keyFor(undefined, `restore:${row.id}:${version}`);
        onGone(true);
        receipt.show({
          message: t.removed,
          undo: {
            label: t.undo,
            onUndo: () =>
              trash.restore(row.id, version, back.key).then(
                () => {
                  onGone(false);
                  onRestored();
                },
                () => onBack?.(),
              ),
          },
          onEnd: onBack,
        });
      },
      () => setFailed(true),
    );
  }

  return (
    <>
      <BackMenu
        label={t.itemActions}
        items={[{ label: t.remove, danger: true, onChoose: remove }]}
      />
      {failed ? (
        <ErrorNotice
          locale={t.dateLocale}
          placement="row"
          message={t.removeFailed}
        />
      ) : null}
    </>
  );
}
