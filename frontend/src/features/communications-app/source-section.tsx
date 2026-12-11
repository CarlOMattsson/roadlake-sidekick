import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { WebLink } from "../library-app/markdown-view";
import { Fold } from "../mcp-apps/ui/fold";
import {
  BubblesIcon,
  ChainIcon,
  LeaveIcon,
  MailIcon,
} from "../mcp-apps/ui/icons";
import { QuoteBlock } from "../mcp-apps/ui/quote-block";
import type { CommunicationsLabels } from "./labels";
import { sourceName } from "./source-labels";
import { momentText, sourceUrl } from "./sources";
import type { ContextRow, ItemDetail, SourceKind } from "./transport";
import { useClipped } from "./use-clipped";
import type { SourceText } from "./use-source-text";

function SourceGlyph({ kind }: { kind: SourceKind }): ReactNode {
  switch (kind) {
    case "gmail":
    case "outlook":
      return <MailIcon />;
    case "slack":
    case "teams":
      return <BubblesIcon />;
    default:
      return <ChainIcon />;
  }
}

/**
 * Where the matter lives: the service and account, whether only the link is kept, when Claude last checked it, and
 * Claude's own short name for the thread. With a link the row opens it through the host; its arrow leaves the box,
 * since › is kept for what opens inside Sidekick. For a source with no name of its own the address' host is said, so
 * the owner knows where the link leads before the tap.
 */
function SourceRow({
  item,
  labels,
  onOpenLink,
}: {
  item: ItemDetail;
  labels: CommunicationsLabels;
  onOpenLink?: (url: string) => Promise<boolean>;
}) {
  const t = labels.source;
  const [failed, setFailed] = useState(false);
  const kind = item.source_kind;
  const url = sourceUrl(item.source_reference);
  // The host stands on the name's line: the meta line is cut short on a phone, and this must not be.
  const name = [
    t.names[kind],
    kind === "other" ? url?.hostname : undefined,
    item.account_label,
  ]
    .filter(Boolean)
    .join(" · ");
  const meta = [
    !url
      ? t.noLink
      : item.context_policy === "reference_only"
        ? t.linkOnly
        : "",
    item.last_checked_at
      ? t.checked(momentText(item.last_checked_at, labels.dateLocale))
      : t.notChecked,
    item.source_reference?.title,
  ]
    .filter(Boolean)
    .join(" · ");
  const body = (
    <>
      <span className="sk-row-text">
        <span className="sk-row-primary">{name}</span>
        <span className="sk-row-secondary comm-source__meta">{meta}</span>
      </span>
      {url ? (
        <span className="comm-source__leave">
          <LeaveIcon />
          <span className="comm-hidden">{t.openIn(sourceName(kind, t))}</span>
        </span>
      ) : null}
    </>
  );
  return (
    <>
      <div className="sk-row" data-sk-row={url ? "" : undefined}>
        <span className="sk-row-lead">
          <span className="comm-link-glyph" aria-hidden="true">
            <SourceGlyph kind={kind} />
          </span>
        </span>
        {url ? (
          <WebLink
            href={url.href}
            className="sk-row-open"
            onOpenLink={
              onOpenLink &&
              ((address) => {
                setFailed(false);
                void onOpenLink(address).then((opened) => setFailed(!opened));
              })
            }
          >
            {body}
          </WebLink>
        ) : (
          <div className="sk-row-open">{body}</div>
        )}
      </div>
      {failed ? (
        <p className="comm-row-error" role="alert">
          {t.openFailed(sourceName(kind, t))}
        </p>
      ) : null}
    </>
  );
}

/**
 * One excerpt or summary: whose words it is, the text as plain text, and when it was read. Its own end is said only when
 * the texts end at different times; otherwise the block's head says it for all.
 */
function SourceQuote({
  row,
  ownEnd,
  labels,
}: {
  row: ContextRow;
  ownEnd: boolean;
  labels: CommunicationsLabels;
}) {
  const t = labels.source;
  const [whole, setWhole] = useState(false);
  const { ref, clipped } = useClipped<HTMLQuoteElement>(row.text, whole);
  const name = sourceName(row.source_kind, t);
  return (
    <li className="comm-quote">
      <QuoteBlock
        className={whole ? undefined : "comm-quote--clamp"}
        label={row.kind === "excerpt" ? t.excerpt(name) : t.summary(name)}
        text={row.text}
        textRef={ref}
      />
      {clipped || whole ? (
        <button
          type="button"
          className="sk-btn sk-btn--quiet sk-btn--compact comm-note__more"
          aria-expanded={whole}
          onClick={() => setWhole(!whole)}
        >
          {whole ? labels.matterView.showLess : labels.matterView.showMore}
        </button>
      ) : null}
      <p className="comm-hint">
        {t.read(momentText(row.observed_at, labels.dateLocale))}
        {ownEnd
          ? ` · ${t
              .erased(momentText(row.expires_at, labels.dateLocale))
              .toLocaleLowerCase(labels.dateLocale)}`
          : null}
      </p>
    </li>
  );
}

/** Why there is no source text, and the way to get it: a message to Claude that names no title and no text. */
function NoSourceText({
  ended,
  resolved,
  labels,
  sendMessage,
}: {
  ended: boolean;
  resolved: boolean;
  labels: CommunicationsLabels;
  sendMessage?: (text: string) => Promise<boolean>;
}) {
  const t = labels.source;
  const [sent, setSent] = useState<"asking" | "asked" | "failed">();
  if (resolved) return <p className="comm-hint">{t.resolved}</p>;
  return (
    <>
      <p className="comm-hint">{ended ? t.ended : t.none}</p>
      {sent === "asked" ? (
        <p className="comm-hint">{t.asked}</p>
      ) : sendMessage ? (
        <button
          type="button"
          className="sk-btn sk-btn--quiet sk-btn--compact comm-temporary__ask"
          disabled={sent === "asking"}
          onClick={() => {
            setSent("asking");
            void sendMessage(t.askText).then((ok) =>
              setSent(ok ? "asked" : "failed"),
            );
          }}
        >
          {t.ask}
        </button>
      ) : null}
      {sent === "failed" ? (
        <p className="comm-row-error">{t.askFailed}</p>
      ) : null}
    </>
  );
}

/**
 * The temporary source text (plan §2.5), drawn so it is never taken for something that stays: a dashed edge and no
 * surface (the draft keeps the matter's one surface), "Tillfällig källtext" and, folded or not, when it is erased. The
 * text is from another service, so it is a QuoteBlock: plain text, no markup and no link. When its time comes while the
 * view is open the text goes, the block says so (read out), and the focus that stood in it moves to the block.
 */
function TemporaryText({
  text,
  resolved,
  labels,
  narrow,
  sendMessage,
}: {
  text: SourceText;
  resolved: boolean;
  labels: CommunicationsLabels;
  narrow: boolean;
  sendMessage?: (text: string) => Promise<boolean>;
}) {
  const t = labels.source;
  const id = useId();
  const [open, setOpen] = useState(!narrow);
  const box = useRef<HTMLDivElement>(null);
  const inside = useRef(false);
  const { rows } = text;
  const empty = rows.length === 0;
  useEffect(() => {
    if (!empty || !inside.current) return;
    inside.current = false;
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
  }, [empty]);
  const ends = rows.map((row) => row.expires_at).sort();
  const last = ends.at(-1);
  const when = last ? momentText(last, labels.dateLocale) : "";
  const together =
    ends[0] !== undefined && momentText(ends[0], labels.dateLocale) === when;
  return (
    <div
      className="comm-temporary"
      ref={box}
      tabIndex={-1}
      data-empty={empty || undefined}
      onFocus={() => {
        inside.current = true;
      }}
      onBlur={(event) => {
        // A removed element gives no relatedTarget and no blur the view can act on; a real move out does.
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          inside.current = false;
      }}
    >
      {empty ? null : (
        <Fold
          text={t.temporary(rows.length)}
          meta={together ? t.erased(when) : t.erasedLatest(when)}
          open={open}
          onToggle={() => setOpen(!open)}
          controls={open ? id : undefined}
        />
      )}
      {!empty && open ? (
        <ul className="comm-list comm-temporary__rows" id={id}>
          {rows.map((row) => (
            <SourceQuote
              key={row.id}
              row={row}
              ownEnd={!together}
              labels={labels}
            />
          ))}
        </ul>
      ) : null}
      <div className="comm-temporary__none" role="status">
        {empty ? (
          <NoSourceText
            ended={text.ended}
            resolved={resolved}
            labels={labels}
            sendMessage={sendMessage}
          />
        ) : null}
      </div>
    </div>
  );
}

/** The matter's source, and its temporary text where the source may keep any. Nothing for a matter with no source. */
export function SourceSection({
  item,
  text,
  labels,
  narrow,
  onOpenLink,
  sendMessage,
}: {
  item: ItemDetail;
  text: SourceText;
  labels: CommunicationsLabels;
  narrow: boolean;
  onOpenLink?: (url: string) => Promise<boolean>;
  sendMessage?: (text: string) => Promise<boolean>;
}) {
  if (item.source_kind === "manual") return null;
  return (
    <section className="comm-source" aria-label={labels.source.section}>
      <SourceRow item={item} labels={labels} onOpenLink={onOpenLink} />
      {item.context_policy === "temporary" ? (
        <TemporaryText
          text={text}
          resolved={item.state === "resolved"}
          labels={labels}
          narrow={narrow}
          sendMessage={sendMessage}
        />
      ) : null}
    </section>
  );
}
