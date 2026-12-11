import { useState, type ReactNode } from "react";

import { WebLink } from "../library-app/markdown-view";
import { LeaveIcon } from "../mcp-apps/ui/icons";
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
    return (
      <>
        {link(own ? `${t.matterThread}: ${own.title}` : t.matterThread)}
        <span className="comm-letter__id">
          {named.flatMap((one, index) => (index > 0 ? [" · ", one] : [one]))}
        </span>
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
function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="comm-letter__fact">
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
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
      <Fact name={t.to}>
        {recipients.length > 0
          ? recipients.map((recipient, index) => (
              <bdi key={index}>{recipient}</bdi>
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
        <Fact name={t.subject}>{draft.subject ?? t.noSubject}</Fact>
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
