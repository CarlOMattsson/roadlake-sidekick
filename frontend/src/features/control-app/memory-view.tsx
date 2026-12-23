import { useId, useState } from "react";
import { ConfirmErase } from "./confirm-erase";
import type { ControlLabels } from "./labels";
import {
  ChangedNotice,
  ControlRow,
  NoticeLine,
  ViewOpenLink,
  confirmationNotice,
  type Notice,
} from "./control-parts";
import { Fold } from "../mcp-apps/ui/fold";
import { PauseIcon, PlayIcon } from "../mcp-apps/ui/icons";
import { MessageBox } from "../mcp-apps/ui/message-box";
import { ReceiptBar, useReceipt } from "../mcp-apps/ui/receipt";
import { Switch } from "../mcp-apps/ui/switch";
import { useArrival } from "../mcp-apps/ui/use-arrival";
import { MemorySearch, SourceRecall, recallTools } from "./memory-recall";
import { MemoryWaiting } from "./memory-waiting";
import type { RoomTarget } from "../mcp-apps/room-types";
import {
  DOMAIN_KIND,
  MEMORY_DOMAINS,
  writeFailure,
  type ControlTransport,
  type MemoryChange,
  type MemoryDomain,
  type MemorySettings,
  type MemoryStatus,
} from "./transport";
import { useReportedData } from "./use-reported-data";

/** A domain the owner asked to turn off, waiting for the explicit confirmation. */
type PendingOff = {
  domain: MemoryDomain;
  /** Records that leave memory; null when the server does not show the count. */
  documents: number | null;
  /** Records of the domain on their way (sent, waiting or retried), which will not be kept either. */
  waiting: number;
  /** The settings version the host answered for; the confirmed call repeats it. */
  version: number;
};

/**
 * Memory as an inline card. A message box leads the view when the provider does not answer (warning, with "Try again",
 * which reads the status once more) or is a test one (info, no button); nothing in the card can turn the service on. Then
 * the first line says on, paused or off, and "on, but the service is not answering" while the warning stands, so the two
 * never disagree. Under it, one row per
 * domain with its stored count and a visible On/Off switch. A saved change says so in the receipt bar. Turning a domain on or pausing is sent at
 * once. Turning a domain off first asks the host (set_memory_settings without confirm), which changes
 * nothing and answers needs_confirmation with what would be deleted. Only the owner's explicit
 * "Delete the memory of ..." sends confirm: true; Cancel sends nothing.
 *
 * A paused inline card leads with what waits, so its sources are a compact grid of name, On/Off and switch; the counts
 * per source are in the full view.
 *
 * Where the host offers recall_memory and exclude_from_memory, every source that is on also has "Show what Claude
 * remembers" (a read only sample with "Forget the <record>" per fact), and a search field asks the whole memory.
 */
export function MemoryView({
  initial,
  transport,
  labels,
  onData,
  onModelContext,
  onOpenFull,
  onOpen,
  recall = true,
}: {
  initial: MemoryStatus;
  transport: ControlTransport;
  labels: ControlLabels;
  /** Tells the card what this view holds now, so a switch away and back shows it, not the first read. */
  onData?: (data: MemoryStatus) => void;
  /** Called once a memory change is saved, with a generic sentence for the host model. */
  onModelContext?: (summary: string) => void;
  /** Opens this view in fullscreen (the inline card's main link); absent: the card has no link. */
  onOpenFull?: () => void;
  /** A link to another room (room-types `onNavigate`); absent: the view offers no way to the journal. */
  onOpen?: (target: RoomTarget) => void;
  /**
   * The full view's parts: the sentence on what the memory is, `recallShow` and the search. The full view only: the inline card stays one phone screen of
   * status and switches, and Öppna leads to the rest.
   */
  recall?: boolean;
}) {
  const [status, change] = useReportedData(initial, onData);
  const [busy, setBusy] = useState(false);
  // The status is being read again after "Try again" in the warning about the service.
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState<PendingOff | undefined>();
  // "Så fungerar minnet", folded until the owner opens it.
  const [howOpen, setHowOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | undefined>();
  // A change the server refused because the settings had moved on: whether the owner had confirmed it, and what moved.
  const [changed, setChanged] = useState<
    { asked: boolean; read: boolean; lines: string[] } | undefined
  >();
  const changedRef = useArrival<HTMLDivElement>(changed);
  const pauseNoteId = useId();
  const receipt = useReceipt();
  /** Domains switched off with confirm; their count reads "deleting" until a later status read. */
  const [deleting, setDeleting] = useState<MemoryDomain[]>([]);
  const settings = status.settings;
  const anyOn = MEMORY_DOMAINS.some((domain) => settings[domain]);
  // Nothing can be looked up while the service is off, and a search has nothing to ask when every source is off.
  const tools =
    recall && status.provider !== "off" ? recallTools(transport) : undefined;
  // New text is not added while memory is paused or the service is off, so what is queued is waiting, not on its way.
  const held = settings.paused || status.provider === "off";
  // The paused inline card also says what resuming processes, so its sources take less room to stay one phone screen.
  const brief = !recall && settings.paused;

  /**
   * Reads the status again. The read right after a confirmed switch-off may still show the old count,
   * so it keeps the "deleting" marker; any later read replaces it.
   */
  async function readAgain(
    fallback?: MemorySettings,
    keepDeleting = false,
  ): Promise<MemorySettings | undefined> {
    try {
      const fresh = await transport.memoryStatus();
      change(() => fresh);
      if (!keepDeleting) setDeleting([]);
      return fresh.settings;
    } catch {
      if (fallback) change((current) => ({ ...current, settings: fallback }));
      return undefined;
    }
  }

  /** "Try again" in the warning about the service: reads the status once more; the warning stays while it does not answer. */
  async function recheck() {
    if (checking) return;
    setChecking(true);
    await readAgain();
    setChecking(false);
  }

  /** A fact was forgotten: the receipt says so (the sentence comes from the list) and the counts are read again. */
  function forgotten(message: string) {
    receipt.show({ message });
    void readAgain();
  }

  async function send(
    change: Omit<MemoryChange, "expectedVersion">,
    version?: number,
  ) {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    setChanged(undefined);
    try {
      const result = await transport.setMemory({
        ...change,
        expectedVersion: version ?? settings.version,
      });
      if (result.status === "needs_confirmation") {
        const domain = change.domain;
        if (domain) {
          const source = status.sources.find(
            (row) => row.kind === DOMAIN_KIND[domain],
          );
          setConfirming({
            domain,
            documents:
              result.turning_off.find((row) => row.domain === domain)
                ?.documents ?? null,
            waiting: source ? source.pending + source.failed : 0,
            version: result.settings.version,
          });
        }
        return;
      }
      setConfirming(undefined);
      if (result.status === "updated")
        onModelContext?.(memoryNote(change, labels));
      const removed =
        change.confirm && change.value === false ? change.domain : undefined;
      if (removed) {
        setDeleting((current) => [
          ...current.filter((domain) => domain !== removed),
          removed,
        ]);
        receipt.show({ message: labels.deletionStarted(removed) });
      } else {
        receipt.show({ message: labels.memorySaved });
      }
      await readAgain(result.settings, removed !== undefined);
    } catch (error) {
      setConfirming(undefined);
      const failure = writeFailure(error);
      const refused = confirmationNotice(failure, labels.locale);
      if (refused) {
        setNotice(refused);
      } else if (failure === "conflict") {
        // Nothing was changed: the settings are read again and what moved since the owner looked is named.
        const seen = settings;
        const fresh = await readAgain();
        setChanged({
          asked: change.confirm === true,
          read: fresh !== undefined,
          lines: fresh ? settingsChange(seen, fresh, labels) : [],
        });
      } else {
        setNotice({
          text:
            failure === "forbidden"
              ? labels.memoryForbidden
              : labels.memoryFailed,
          retry:
            failure === "forbidden"
              ? undefined
              : () => void send(change, version),
        });
      }
    } finally {
      setBusy(false);
    }
  }

  // "On" while the service does not answer would contradict the warning box above it, so the headline says both at once.
  const headline = !anyOn
    ? labels.memoryOff
    : settings.paused
      ? labels.memoryPaused
      : status.provider === "off"
        ? labels.memoryOnDown
        : labels.memoryOn;

  return (
    <>
      <div
        className={brief ? "control-view control-view--brief" : "control-view"}
      >
        {/* The view's one message about the service, at its top: a service that does not answer is a warning with one
          action, to read the status again; a test service is for information and has none. The card cannot turn the
          service on. */}
        {status.provider === "off" ? (
          <MessageBox
            severity="warning"
            title={labels.providerOffTitle}
            action={{
              label: labels.retry,
              busyLabel: labels.loading,
              busy: checking,
              onClick: () => void recheck(),
            }}
          >
            {labels.providerOff}
          </MessageBox>
        ) : status.provider === "fake" ? (
          <MessageBox severity="info" title={labels.providerFakeTitle}>
            {labels.providerFake}
          </MessageBox>
        ) : null}
        {/* The memory's own row : `memoryOn` with its meta, how many sources are on, alone on
          its line. Under it `pause` is the list's action row (row.css .sk-action-row, as `moveAllOverdue`
          and `addStep`): a pause glyph in the leading column and the text at 500, a global action and no source;
          the screen has no ink. */}
        <div className="control-headrow">
          <div className="control-headrow-text">
            <h2 className="control-heading sk-card__title">{headline}</h2>
            {/* The full view only: in the inline card the four switches stand right under it and say the same. */}
            {recall ? (
              <p className="control-headrow-meta">
                {labels.sourcesOn(
                  MEMORY_DOMAINS.filter((domain) => settings[domain]).length,
                  MEMORY_DOMAINS.length,
                )}
              </p>
            ) : null}
          </div>
        </div>
        {/* While paused: what resuming will process, read before the button that does it. */}
        {anyOn && settings.paused ? (
          <MemoryWaiting
            status={status}
            labels={labels}
            outbox={transport.outbox === true}
            brief={brief}
            onOpenJournal={
              onOpen
                ? () => onOpen({ room: "journal", view: "day" })
                : undefined
            }
          />
        ) : null}
        {/* What a pause does stands under the button before it is pressed, and what it means while it stands; the button
          names it as its description. Both forms of the card, since a pause is sent at once, with no question first (a
          source off asks first, and the question says what it forgets): the inline card says it in two short lines, so
          it stays one phone screen. */}
        {anyOn ? (
          <>
            <button
              type="button"
              className="sk-action-row control-pause"
              aria-describedby={pauseNoteId}
              disabled={busy || confirming !== undefined}
              onClick={() => void send({ paused: !settings.paused })}
            >
              {settings.paused ? <PlayIcon /> : <PauseIcon />}
              {busy
                ? labels.memoryBusy
                : settings.paused
                  ? labels.resume
                  : labels.pause}
            </button>
            <p id={pauseNoteId} className="control-explain control-pause-note">
              {recall
                ? settings.paused
                  ? labels.pausedNote
                  : labels.pauseNote
                : settings.paused
                  ? labels.pausedNoteShort
                  : labels.pauseNoteShort}
            </p>
          </>
        ) : null}
        <NoticeLine notice={notice} locale={labels.locale} />
        {changed ? (
          <div ref={changedRef} tabIndex={-1}>
            <ChangedNotice
              labels={labels}
              title={labels.memoryChangedTitle}
              body={labels.memoryChangedBody(changed.asked, changed.read)}
              lines={changed.lines}
            />
          </div>
        ) : null}
        {/* The search asks the whole memory: under the pause, before the sources and the help, so asking does not
          wait behind the settings. */}
        {tools && anyOn ? (
          <MemorySearch
            tools={tools}
            labels={labels}
            onForgotten={forgotten}
            onModelContext={onModelContext}
          />
        ) : null}
        <h3 className="control-section">{labels.sourcesTitle}</h3>
        {/* What a source that is on sends where, in the text colour (the owner must know it), then what Off does, before
          a switch is touched. The full view only: the inline card stays one phone screen, and Öppna leads here. */}
        {recall ? (
          <>
            <p className="control-explain control-explain--lead">
              {labels.memoryExplain}
            </p>
            <p className="control-explain control-sources-note">
              {labels.sourcesNote}
            </p>
          </>
        ) : null}
        <ul
          className={
            settings.paused
              ? "control-list control-list-wrap control-list-paused"
              : "control-list control-list-wrap"
          }
          aria-label={labels.views.memory}
        >
          {MEMORY_DOMAINS.map((domain) => {
            const on = settings[domain];
            const name = labels.domains[domain];
            const state = on ? labels.domainOn : labels.domainOff;
            return (
              <ControlRow
                key={domain}
                primary={name}
                secondary={
                  // The state leads the meta line: the switch carries no word of its own.
                  brief
                    ? deleting.includes(domain)
                      ? `${state} · ${labels.countDeleting}`
                      : state
                    : `${on && settings.paused ? labels.domainOnPaused : state} · ${countText(
                        status,
                        domain,
                        labels,
                        deleting.includes(domain),
                        held,
                      )}`
                }
                below={
                  confirming?.domain === domain ? (
                    // The question stands under the source it is about; its switch keeps showing On until the yes.
                    <ConfirmErase
                      question={labels.confirmTitle(domain)}
                      detail={labels.confirmDetail(
                        domain,
                        confirming.documents,
                        confirming.waiting,
                      )}
                      yes={labels.confirmYes(domain)}
                      no={labels.confirmNo}
                      busy={busy}
                      onYes={() =>
                        void send(
                          { domain, value: false, confirm: true },
                          confirming.version,
                        )
                      }
                      onNo={() => setConfirming(undefined)}
                    />
                  ) : tools && on ? (
                    <SourceRecall
                      kind={DOMAIN_KIND[domain]}
                      name={name}
                      tools={tools}
                      labels={labels}
                      onForgotten={forgotten}
                      onModelContext={onModelContext}
                    />
                  ) : undefined
                }
                action={
                  <Switch
                    checked={on}
                    label={labels.domainLabel(name, on)}
                    disabled={busy || confirming !== undefined}
                    onChange={(next) => void send({ domain, value: next })}
                  />
                }
              />
            );
          })}
        </ul>
        {/* "Så fungerar minnet": a pause, a source off, the owner's own records, Borttaget, and sync and access (which
          the memory does not govern), apart. Last, after the
          controls: the short lines at the pause and under Källor say what each does, and a returning owner does not
          read this again. */}
        {recall ? (
          <div className="control-how">
            <Fold
              text={labels.howTitle}
              open={howOpen}
              onToggle={() => setHowOpen((open) => !open)}
            />
            {howOpen ? (
              <dl className="control-how-list">
                {labels.how.map((entry) => (
                  <div key={entry.term}>
                    <dt>{entry.term}</dt>
                    <dd>{entry.text}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </div>
        ) : null}
        <ViewOpenLink
          labels={labels}
          view="memory"
          full={recall}
          onOpenFull={onOpenFull}
        />
      </div>
      <ReceiptBar receipt={receipt} />
    </>
  );
}

/** What differs between the settings the owner looked at and the ones read again: the pause, then each source. */
export function settingsChange(
  before: MemorySettings,
  after: MemorySettings,
  labels: ControlLabels,
): string[] {
  const lines =
    before.paused === after.paused
      ? []
      : [after.paused ? labels.memoryChangePaused : labels.memoryChangeResumed];
  for (const domain of MEMORY_DOMAINS)
    if (before[domain] !== after[domain])
      lines.push(
        labels.memoryChangeDomain(labels.domains[domain], after[domain]),
      );
  return lines;
}

/** The generic sentence for a saved memory change: pause, resume, or a domain switched on or off. */
function memoryNote(
  change: Omit<MemoryChange, "expectedVersion">,
  labels: ControlLabels,
): string {
  if (change.paused === true) return labels.modelNote.paused;
  if (change.paused === false) return labels.modelNote.resumed;
  return labels.modelNote.memoryChanged;
}

/**
 * the count line with those on the way (the source's own noun). A domain being deleted reads "deleting…"; a domain
 * that is off reads `countOff` after `domainOff`; an on domain without a count reads "count unknown".
 */
function countText(
  status: MemoryStatus,
  domain: MemoryDomain,
  labels: ControlLabels,
  removing: boolean,
  held: boolean,
): string {
  if (removing) return labels.countDeleting;
  if (!status.settings[domain]) return labels.countOff;
  const source = status.sources.find((row) => row.kind === DOMAIN_KIND[domain]);
  if (!source) return labels.countUnknown;
  const parts = [labels.countStored(source.retained, domain)];
  if (source.pending > 0) parts.push(labels.countWaiting(source.pending, held));
  const stuck = source.failed + source.parked;
  if (stuck > 0) parts.push(labels.countStuck(stuck));
  return parts.join(" · ");
}
