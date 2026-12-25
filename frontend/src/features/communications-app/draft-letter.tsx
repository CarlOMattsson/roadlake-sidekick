import { useState, type ReactNode } from "react";

import { WebLink } from "../library-app/markdown-view";
import { buttonClass } from "../mcp-apps/ui/button";
import { ChevronDownIcon, LeaveIcon } from "../mcp-apps/ui/icons";
import { DraftFiles } from "./draft-files";
import { draftForm, type DraftPart, type ServerDraft } from "./server-draft";
import type { FileChange } from "./file-change";
import { recipientParts, type RecipientChange } from "./recipient-change";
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
  button = false,
  children,
}: {
  url: string;
  labels: CommunicationsLabels;
  onOpenLink?: OpenLink;
  /** Drawn as the view's one main action, where opening it is the next step. */
  button?: boolean;
  children: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <WebLink
        href={url}
        className={
          button
            ? buttonClass("primary", "sk-btn--compact comm-out-btn")
            : "comm-out"
        }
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
    // wait one tap away and the recipients and the text keep the first screen.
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
  changed,
  children,
}: {
  name: string;
  /** The value takes the whole width under its name: addresses must not break mid-word on a narrow phone. */
  wide?: boolean;
  /** The word that marks a value changed since the owner looked ("changed"), or nothing. */
  changed?: string;
  children: ReactNode;
}) {
  return (
    <div
      className="comm-letter__fact"
      data-wide={wide || undefined}
      data-changed={changed ? "" : undefined}
    >
      <dt>
        {name}
        {changed ? (
          <span className="comm-letter__changed">{` · ${changed}`}</span>
        ) : null}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * One recipient: the name over its address. The address is what the reply goes to, so every address has the same size
 * and contrast whether a name stands over it or not; the name is the smaller line. A recipient a change added since the
 * approval carries a mark over it; one it removed is struck through and named as removed, after the ones the reply goes
 * to, so it is never read as one of them.
 */
function Recipient({
  value,
  mark,
}: {
  value: string;
  mark?: { tone: "added" | "removed"; word: string };
}) {
  const { name, address } = recipientParts(value);
  const removed = mark?.tone === "removed";
  const shown = removed ? <del>{breakable(address)}</del> : breakable(address);
  return (
    <span className="comm-letter__who" data-mark={mark?.tone}>
      {mark ? <span className="comm-letter__mark">{mark.word}</span> : null}
      {name ? <bdi className="comm-letter__name">{name}</bdi> : null}
      <bdi>{shown}</bdi>
    </span>
  );
}

/**
 * An address that may break after its @ only, so on a narrow phone the name and the domain each stay whole; a part wider
 * than the line by itself still wraps (overflow-wrap), and nothing is cut short.
 */
function breakable(address: string): ReactNode[] {
  return address
    .split(/(?<=@)/)
    .flatMap((part, index) =>
      index > 0 ? [<wbr key={index} />, part] : [part],
    );
}

/**
 * Where the reply goes: every recipient in full, the service and the account, the subject of an e-mail and the message it
 * answers, and whether Claude sends it or saves it as a draft while that is still ahead. These are the fields an approval
 * covers; the writer's own label for them is shown only while no service is named, since no approval holds it.
 */
export function LetterHead({
  draft,
  item,
  labels,
  onOpenLink,
  changed = [],
  recipientsChanged = null,
}: {
  draft: ServerDraft;
  item?: ItemDetail;
  labels: CommunicationsLabels;
  onOpenLink?: OpenLink;
  /** The parts that changed since the owner saw the draft, each marked at its name (DraftEditor.changes). */
  changed?: readonly DraftPart[];
  /** Who was added and removed since the approval, when known (`recipientChange`). */
  recipientsChanged?: RecipientChange | null;
}) {
  const t = labels.approval;
  const added = new Set(recipientsChanged?.added ?? []);
  const removed = recipientsChanged?.removed ?? [];
  const mark = (part: DraftPart) =>
    changed.includes(part) ? t.changedMark : undefined;
  const { provider, recipients, replyTarget } = draft;
  const service =
    provider && provider !== "other" ? labels.source.names[provider] : "";
  return (
    <dl className="comm-letter__head">
      <Fact
        name={recipients.length > 1 ? t.toCount(recipients.length) : t.to}
        wide={recipients.length > 0}
        changed={mark("recipients")}
      >
        {recipients.length > 0
          ? [
              ...recipients.map((recipient, index) => (
                <Recipient
                  key={index}
                  value={recipient}
                  mark={
                    added.has(recipient)
                      ? { tone: "added", word: t.addedMark }
                      : undefined
                  }
                />
              )),
              ...removed.map((recipient, index) => (
                <Recipient
                  key={`removed-${index}`}
                  value={recipient}
                  mark={{ tone: "removed", word: t.removedMark }}
                />
              )),
            ]
          : replyTarget
            ? t.toThread
            : provider === null && draft.label.trim()
              ? draft.label
              : labels.draftNoRecipient}
      </Fact>
      {provider ? (
        <Fact name={t.from} changed={mark("from")}>
          {`${service || t.otherService} · ${draft.account ?? t.noAccount}`}
        </Fact>
      ) : null}
      {provider &&
      !draft.needsUpdate &&
      ["draft", "ready", "approved"].includes(draftForm(draft.state)) ? (
        <Fact name={t.delivery} changed={mark("delivery")}>
          {labels.mode[draft.mode].delivery(t.services[provider])}
        </Fact>
      ) : null}
      {draft.subject || (provider && EMAIL.includes(provider)) ? (
        <Fact name={t.subject} changed={mark("subject")}>
          {draft.subject ? (
            <strong className="comm-letter__subject">{draft.subject}</strong>
          ) : (
            t.noSubject
          )}
        </Fact>
      ) : null}
      {replyTarget || provider ? (
        <Fact name={t.about} changed={mark("thread")}>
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
 * The reply as it would be sent, on one surface: where it goes, the whole text, never cut short, and the files that go
 * with it, so nothing that is approved stands anywhere else and what stands after it has been scrolled past. Plain text,
 * line for line.
 */
export function DraftLetter({
  draft,
  item,
  labels,
  onOpenLink,
  changed,
  recipientsChanged,
  filesChanged,
  onSkipFiles,
}: {
  draft: ServerDraft;
  item?: ItemDetail;
  labels: CommunicationsLabels;
  onOpenLink?: OpenLink;
  changed?: readonly DraftPart[];
  recipientsChanged?: RecipientChange | null;
  /** Which files a change added, removed and replaced, when known (`fileChange`). */
  filesChanged?: FileChange | null;
  /** Past a long list of files, to the owner's buttons. */
  onSkipFiles?: () => void;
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
        changed={changed}
        recipientsChanged={recipientsChanged}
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
      <DraftFiles
        files={draft.files}
        labels={labels}
        changed={filesChanged}
        marked={changed?.includes("files")}
        onSkip={onSkipFiles}
      />
    </div>
  );
}
