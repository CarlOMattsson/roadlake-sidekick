import { useState, type ReactNode } from "react";

import { WebLink } from "../library-app/markdown-view";
import { ChevronDownIcon, LeaveIcon } from "../mcp-apps/ui/icons";
import type { ServerDraft } from "./draft-state";
import type { CommunicationsLabels } from "./labels";
import { sourceUrl } from "./sources";
import type { ItemDetail, ReplyTarget, SourceKind } from "./transport";

type OpenLink = (url: string) => Promise<boolean>;

const EMAIL: readonly SourceKind[] = ["gmail", "outlook"];

/** A link out of the app that says so, and says when the host would not open it. */
export function OutLink({
  url,
  labels,
  onOpenLink,
  children,
}: {
  url: string;
  labels: CommunicationsLabels;
  onOpenLink?: OpenLink;
  children: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <WebLink
        href={url}
        className="comm-out"
        onOpenLink={
          onOpenLink &&
          ((address) => {
            setFailed(false);
            void onOpenLink(address).then((opened) => setFailed(!opened));
          })
        }
      >
        <span>{children}</span>
        <LeaveIcon />
      </WebLink>
      {failed ? (
        <span className="comm-row-error" role="alert">
          {labels.approval.openFailed}
        </span>
      ) : null}
    </>
  );
}

/**
 * The message or thread the reply answers. Only the server can say that it is the matter's own: a link alone proves
 * nothing, since nobody has checked that it fits the id the reply is sent with. What else names it is always shown in
 * full, because the owner approves that too: on one muted line for the matter's own, a line each for any other.
 */
function Target({
  target,
  item,
  labels,
  onOpenLink,
}: {
  target: ReplyTarget;
  item?: ItemDetail;
  labels: CommunicationsLabels;
  onOpenLink?: OpenLink;
}) {
  const t = labels.approval;
  const url = sourceUrl(target);
  const link = (words: ReactNode) =>
    url ? (
      <OutLink url={url.href} labels={labels} onOpenLink={onOpenLink}>
        {words}
      </OutLink>
    ) : (
      <span>{words}</span>
    );
  const own = item?.source_reference;
  const named = (
    [
      [t.threadId, target.external_id],
      [t.threadAccount, target.account_ref],
      [t.threadInstance, target.instance_ref],
    ] as const
  ).flatMap(([name, value]) =>
    value
      ? [
          <span key={name}>
            {`${name}: `}
            <bdi>{value}</bdi>
          </span>,
        ]
      : [],
  );
  if (target.is_matter_thread)
    // The server has checked that it is the matter's own thread, so its name is enough to read; the ids that prove it
    // wait one tap away and the recipients and the text keep the first screen (astra 2026-12-16, 28, 29, 36).
    return (
      <>
        {link(own ? own.title : t.matterThread)}
        {named.length > 0 ? (
          <details className="comm-letter__more">
            <summary>
              {t.threadDetails}
              <ChevronDownIcon size={16} />
            </summary>
            <span className="comm-letter__id">
              {[
                ...(own ? [<span key="own">{t.matterThread}</span>] : []),
                ...named,
              ].flatMap((one, index) => (index > 0 ? [" · ", one] : [one]))}
            </span>
          </details>
        ) : null}
      </>
    );
  return (
    <>
      {link(target.url ? <bdi>{target.url}</bdi> : t.otherThread)}
      {named}
    </>
  );
}

/** One row over the text: what it is, and its value in full. */
function Fact({
  name,
  wide = false,
  children,
}: {
  name: string;
  /** The value takes the whole width under its name: addresses must not break mid-word on a narrow phone. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="comm-letter__fact" data-wide={wide || undefined}>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** "Anna Andersson <anna@example>" as the name over its address, without the brackets; anything else as it stands. */
function Recipient({ value }: { value: string }) {
  const match = /^\s*"?([^"<]*?)"?\s*<([^<>\s]+)>\s*$/.exec(value);
  if (!match?.[1]) return <bdi className="comm-letter__who">{value}</bdi>;
  return (
    <span className="comm-letter__who">
      <bdi>{match[1]}</bdi>
      <bdi className="comm-letter__address">{match[2]}</bdi>
    </span>
  );
}

/**
 * Where the reply goes: every recipient in full, the service and the account, the subject of an e-mail and the message it
 * answers. These are the fields an approval covers; the writer's own label for them is shown only while no service is
 * named, since no approval holds it.
 */
export function LetterHead({
  draft,
  item,
  labels,
  onOpenLink,
}: {
  draft: ServerDraft;
  item?: ItemDetail;
  labels: CommunicationsLabels;
  onOpenLink?: OpenLink;
}) {
  const t = labels.approval;
  const { provider, recipients, replyTarget } = draft;
  const service =
    provider && provider !== "other" ? labels.source.names[provider] : "";
  return (
    <dl className="comm-letter__head">
      <Fact
        name={recipients.length > 1 ? t.toCount(recipients.length) : t.to}
        wide={recipients.length > 0}
      >
        {recipients.length > 0
          ? recipients.map((recipient, index) => (
              <Recipient key={index} value={recipient} />
            ))
          : replyTarget
            ? t.toThread
            : provider === null && draft.label.trim()
              ? draft.label
              : labels.draftNoRecipient}
      </Fact>
      {provider ? (
        <Fact name={t.from}>
          {`${service || t.otherService} · ${draft.account ?? t.noAccount}`}
        </Fact>
      ) : null}
      {draft.subject || (provider && EMAIL.includes(provider)) ? (
        <Fact name={t.subject}>
          {draft.subject ? (
            <strong className="comm-letter__subject">{draft.subject}</strong>
          ) : (
            t.noSubject
          )}
        </Fact>
      ) : null}
      {replyTarget || provider ? (
        <Fact name={t.about}>
          {replyTarget ? (
            <Target
              target={replyTarget}
              item={item}
              labels={labels}
              onOpenLink={onOpenLink}
            />
          ) : (
            t.newMessage
          )}
        </Fact>
      ) : null}
    </dl>
  );
}

/**
 * The reply as it would be sent, on one surface: where it goes and then the whole text, never cut short, so nothing that
 * is approved stands anywhere else and what stands after it has been scrolled past. Plain text, line for line.
 */
export function DraftLetter({
  draft,
  item,
  labels,
  onOpenLink,
}: {
  draft: ServerDraft;
  item?: ItemDetail;
  labels: CommunicationsLabels;
  onOpenLink?: OpenLink;
}) {
  return (
    <div
      className="comm-paper comm-letter"
      data-form={draft.state === "approved" ? "approved" : undefined}
    >
      <LetterHead
        draft={draft}
        item={item}
        labels={labels}
        onOpenLink={onOpenLink}
      />
      {draft.erased ? (
        <p className="comm-hint">{labels.approval.textErased}</p>
      ) : (
        <div
          className="comm-letter__body"
          data-draft-body=""
          role="group"
          aria-label={labels.body}
          tabIndex={-1}
        >
          {draft.body.trim() ? draft.body : labels.draftNoText}
        </div>
      )}
    </div>
  );
}
