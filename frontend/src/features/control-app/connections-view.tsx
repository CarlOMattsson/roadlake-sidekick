import { useEffect, useId, useRef, useState } from "react";
import { Fold } from "../mcp-apps/ui/fold";
import { ChevronDownIcon } from "../mcp-apps/ui/icons";
import { ReceiptBar, useReceipt } from "../mcp-apps/ui/receipt";
import { EmptyState } from "../mcp-apps/ui/states";
import { capabilityLines, isWatch } from "./connections-labels";
import { ConfirmErase, type ConfirmLine } from "./confirm-erase";
import {
  ControlRow,
  NoticeLine,
  RowList,
  ViewOpenLink,
  confirmationNotice,
  type Notice,
} from "./control-parts";
import { focusRowNear } from "./focus-row";
import type { ControlLabels } from "./labels";
import {
  CONNECTIONS_REFUSED,
  errorReason,
  writeFailure,
  type ConnectionRecord,
  type ConnectionsRead,
  type ControlTransport,
} from "./transport";
import { useReportedData } from "./use-reported-data";
import { dateText, whenText } from "./when";

/**
 * Rows the inline card lists before the rest is behind its open link. A connection's row is taller than another
 * Control row (its permissions and Återkalla stand under the text), so two keep the card within one phone screen.
 */
const INLINE_CONNECTIONS = 2;

type ConnectionsTransport = Pick<
  ControlTransport,
  "connections" | "revokeConnection" | "confirmsOnPhone"
>;

/**
 * What reaches Sidekick besides the Claude connector: paired phones, personal tokens and webhook tokens, the active
 * ones first, each with its kind, when it was last used and when it ends, and its permissions behind a toggle. The
 * revoked and expired ones are folded away under "Avslutade (n)", quiet and without actions.
 *
 * One action per active row, Återkalla. It asks first, in the row and in its place (the row's own button gives way to the
 * question while it is open), naming the connection, what revoking costs and that it cannot be undone; for a phone it
 * tells switching phones from a lost phone (`deviceCases`); on the phone it also says that the phone asks for its own
 * confirmation next. Only the owner's yes calls revoke_connection (the app's
 * call, proved by a decision ticket). A revoked row stays where it was, quiet and marked revoked, while the view is open;
 * the receipt bar says "Åtkomsten för Pixel 8 är återkallad".
 *
 * The connection this very app is using (`current`, set by the server for the credential of the call) stands first and
 * says so in place of its kind: "Den här telefonen · använd för 2 min sedan". This phone has no Återkalla (the server
 * refuses a device's revoke of itself, `own_device`); its row leads to the phone's screen about switching phones instead,
 * which shows what has not arrived yet and disconnects it (`onSwitchPhone`). Another current
 * connection (a personal token) keeps Återkalla, and its question says first that it is the one in use.
 *
 * Where this connection may not read the list (it lacks the owner scope), the view is one calm sentence that points to
 * the server's command line, with no Try again: asking again cannot change the answer.
 */
export function ConnectionsView({
  initial,
  transport,
  labels,
  now = () => new Date(),
  onData,
  onModelContext,
  onOpenFull,
  onSwitchPhone,
  full = false,
}: {
  initial: ConnectionsRead;
  transport: ConnectionsTransport;
  labels: ControlLabels;
  now?: () => Date;
  /** Tells the card what this view holds now, so a switch away and back shows it, not the first read. */
  onData?: (data: ConnectionsRead) => void;
  /** Called once a revoke is saved, with a generic sentence for the host model. */
  onModelContext?: (summary: string) => void;
  /** Opens this view in fullscreen (the inline card's main link); absent: the card lists every row. */
  onOpenFull?: () => void;
  /** Opens the phone's screen about switching to a new one, from the row of the phone in use. Absent: no button. */
  onSwitchPhone?: () => void;
  full?: boolean;
}) {
  // Rows revoked in this view stay among the active ones, so the row the owner acted on does not jump away. The card
  // hands every change back as `initial` (use-reported-data), so this is not cleared on a new `initial`.
  const [revokedHere, setRevokedHere] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [list, change] = useReportedData(initial, onData);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | undefined>();
  const [failedRow, setFailedRow] = useState<string | null>(null);
  const [openCaps, setOpenCaps] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [endedOpen, setEndedOpen] = useState(false);
  const receipt = useReceipt();
  const rootRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const revokeButtons = useRef(new Map<string, HTMLButtonElement>());
  /** The row a revoke was on. Focus goes back there once it is over: its Återkalla, or the next row when it is gone. */
  const focusAfter = useRef<{ id: string; index: number } | null>(null);
  const capsId = useId();

  useEffect(() => {
    const target = focusAfter.current;
    const root = rootRef.current;
    if (busy !== null || target === null || !root) return;
    focusAfter.current = null;
    const active = document.activeElement;
    if (
      active?.isConnected &&
      active !== document.body &&
      !root.contains(active)
    )
      return;
    const button = revokeButtons.current.get(target.id);
    if (button?.isConnected) button.focus();
    else focusRowNear(root, target.index, noticeRef.current ?? root);
  }, [busy, list]);

  /** Closes the question and gives the focus back to the Återkalla that asked it. */
  function cancelConfirm() {
    const asked = confirming;
    setConfirming(null);
    queueMicrotask(() => {
      if (asked) revokeButtons.current.get(asked)?.focus();
    });
  }

  async function reload() {
    if (!transport.connections) return;
    try {
      const fresh = await transport.connections();
      setRevokedHere(new Set());
      change(() => fresh);
    } catch {
      // Keep the rows; the notice already said what happened.
    }
  }

  async function revoke(item: ConnectionRecord, index: number) {
    if (busy || !transport.revokeConnection) return;
    focusAfter.current = { id: item.id, index };
    setBusy(item.id);
    setNotice(undefined);
    setFailedRow(null);
    try {
      const result = await transport.revokeConnection(item);
      setConfirming(null);
      setRevokedHere((current) => new Set(current).add(item.id));
      change((current) =>
        current === CONNECTIONS_REFUSED
          ? current
          : {
              ...current,
              items: current.items.map((row) =>
                row.id === item.id && row.kind === item.kind
                  ? result.connection
                  : row,
              ),
            },
      );
      onModelContext?.(labels.modelNote.revoked);
      receipt.show({ message: labels.revokedReceipt(item.label) });
    } catch (error) {
      setConfirming(null);
      setFailedRow(item.id);
      const failure = writeFailure(error);
      const refused = confirmationNotice(failure, labels.locale);
      if (refused) {
        setNotice(refused);
      } else if (failure === "not_found") {
        setNotice({ text: labels.revokeGone });
        await reload();
      } else if (failure === "forbidden") {
        setNotice({ text: labels.revokeForbidden });
      } else if (errorReason(error) === "own_device") {
        setNotice({ text: labels.revokeOwnDevice });
      } else {
        setNotice({
          text: labels.revokeFailed,
          retry: () => void revoke(item, index),
        });
      }
    } finally {
      setBusy(null);
    }
  }

  const connectorNote = (
    <p className="control-note control-connector-note">
      {labels.connectorNote}
    </p>
  );

  if (list === CONNECTIONS_REFUSED)
    return (
      <div className="control-view" ref={rootRef}>
        <p className="control-refused" role="status">
          {labels.connectionsRefused}
        </p>
        {connectorNote}
      </div>
    );

  const items = list.items;
  // The connection in use stands first, so the owner sees at once which row is this one.
  const active = items
    .filter((row) => row.status === "active" || revokedHere.has(row.id))
    .sort((a, b) => Number(b.current) - Number(a.current));
  const ended = items.filter(
    (row) => row.status !== "active" && !revokedHere.has(row.id),
  );
  const limit = !full && onOpenFull ? INLINE_CONNECTIONS : undefined;
  const hidden = limit === undefined ? 0 : Math.max(0, active.length - limit);
  // The fold of ended ones, the truncation note and the connector note belong to the full view; the inline card leaves
  // them behind its link when it does not list every active row, so two rows and the link fit one phone screen at 320 px.
  const showFoot = full || !onOpenFull || hidden === 0;
  const failureInRow =
    notice !== undefined &&
    failedRow !== null &&
    active.some((row) => row.id === failedRow);
  const locale = labels.locale;

  /** The kind, then when it was last used (or when it ended), in the app's words for times. */
  function metaOf(row: ConnectionRecord): string {
    const watch = isWatch(row);
    const kind = row.current
      ? row.kind !== "companion_device"
        ? labels.thisConnection
        : watch
          ? labels.thisWatch
          : labels.thisPhone
      : watch
        ? labels.watchKind
        : labels.connectionKinds[row.kind];
    if (row.status === "revoked")
      return `${kind} · ${labels.revokedWhen(whenText(row.revoked_at, now(), locale))}`;
    if (row.status === "expired")
      return `${kind} · ${labels.expiredOn(dateText(row.expires_at, now(), locale))}`;
    const used = row.last_used_at
      ? labels.usedWhen(whenText(row.last_used_at, now(), locale))
      : labels.neverUsed;
    return `${kind} · ${used}`;
  }

  /**
   * Until when an active connection holds, a line of its own so a date is never cut across two lines: its end date, or
   * "until it is revoked" when it has none (a credential without an end date holds until the owner revokes it).
   */
  function validityOf(row: ConnectionRecord): string | undefined {
    if (row.status !== "active") return undefined;
    return row.expires_at
      ? labels.validUntil(dateText(row.expires_at, now(), locale))
      : labels.validUntilRevoked;
  }

  /**
   * What revoking a paired device means for what waits on it. A phone's question tells switching phones (let what
   * waits go first) from a lost phone (revoke now; what never left it does not arrive, its encrypted drafts are erased
   * once it reaches the server), so an urgent revoke is never held back by a check of the phone. A watch has one line.
   */
  function deviceCases(row: ConnectionRecord): ConfirmLine[] {
    if (row.kind !== "companion_device") return [];
    if (isWatch(row)) return [labels.revokeDeviceQueue(row.label)];
    // Where this connection is not a phone, the new phone may not be paired yet.
    const pairFirst = !items.some(
      (other) => other.current && other.kind === "companion_device",
    );
    return [
      {
        lead: labels.revokeSwitchLead,
        text: labels.revokeSwitch(row.label, pairFirst),
      },
      { lead: labels.revokeLostLead, text: labels.revokeLost(row.label) },
    ];
  }

  function toggleCaps(id: string) {
    setOpenCaps((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function activeRow(row: ConnectionRecord, index: number) {
    const live = row.status === "active";
    const count = row.capabilities.length;
    const capsOpen = live && openCaps.has(row.id);
    const regionId = `${capsId}-${index}`;
    const asking = confirming === row.id;
    const validity = validityOf(row);
    // This very phone is not revoked from itself (the server refuses it): its row says where it is disconnected.
    const ownDevice = row.current && row.kind === "companion_device";
    const actions = live ? (
      <>
        {count > 0 ? (
          <button
            type="button"
            className="sk-btn--quiet sk-btn--compact control-caps-toggle"
            aria-expanded={capsOpen}
            aria-controls={capsOpen ? regionId : undefined}
            aria-label={labels.capabilitiesLabel(count, row.label)}
            onClick={() => toggleCaps(row.id)}
          >
            <span>{labels.capabilitiesCount(count)}</span>
            <ChevronDownIcon size={16} />
          </button>
        ) : null}
        {ownDevice && onSwitchPhone ? (
          <button
            type="button"
            className="sk-btn--secondary sk-btn--compact control-row-btn control-switch-btn"
            onClick={onSwitchPhone}
          >
            {labels.switchPhone}
          </button>
        ) : null}
        {transport.revokeConnection && !asking && !ownDevice ? (
          <button
            type="button"
            className="sk-btn--secondary sk-btn--compact control-row-btn control-erase-btn control-revoke-btn"
            aria-label={labels.revokeLabel(row.label)}
            disabled={busy !== null || confirming !== null}
            ref={(node) => {
              if (node) revokeButtons.current.set(row.id, node);
              else revokeButtons.current.delete(row.id);
            }}
            onClick={() => {
              // An answer to an earlier try does not stand over the new question.
              setNotice(undefined);
              setFailedRow(null);
              setConfirming(row.id);
            }}
          >
            {labels.revoke}
          </button>
        ) : null}
      </>
    ) : undefined;
    const below = (
      <>
        {capsOpen ? (
          <ul
            id={regionId}
            className="control-caps"
            aria-label={labels.capabilitiesLabel(count, row.label)}
          >
            {capabilityLines(row.capabilities, labels).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
        {asking ? (
          <ConfirmErase
            question={labels.revokeQuestion(row.label)}
            // The row's own line under the name (kind, last use), so two devices with one name are told apart here.
            subject={metaOf(row)}
            // What the owner may not expect comes right after the loss of access: a device's queued changes are lost.
            detail={[
              ...(row.current ? [labels.revokeSelfDetail] : []),
              isWatch(row)
                ? labels.revokeWatchDetail
                : labels.revokeDetail[row.kind],
              ...deviceCases(row),
              labels.revokeScope,
            ]}
            {...(transport.confirmsOnPhone
              ? { note: labels.confirmOnPhone }
              : {})}
            yes={busy === row.id ? labels.revoking : labels.revokeYes}
            no={labels.revokeNo}
            busy={busy !== null}
            onYes={() => void revoke(row, index)}
            onNo={cancelConfirm}
          />
        ) : failureInRow && failedRow === row.id ? (
          <NoticeLine notice={notice} locale={locale} />
        ) : null}
      </>
    );
    return (
      <ControlRow
        primary={row.label}
        secondary={metaOf(row)}
        {...(validity || (ownDevice && live)
          ? {
              // Each on a line of its own (control.css .control-row-note).
              note: [validity, ownDevice && live ? labels.thisPhoneNote : ""]
                .filter(Boolean)
                .join("\n"),
            }
          : {})}
        quiet={!live}
        stackedAction
        action={actions}
        below={
          capsOpen || confirming === row.id || failedRow === row.id
            ? below
            : undefined
        }
      />
    );
  }

  return (
    <>
      <div
        className="control-view control-connections"
        ref={rootRef}
        tabIndex={-1}
      >
        {items.length > 0 ? (
          <p className="control-meta">
            {labels.connectionsMeta(
              items.filter((row) => row.status === "active").length,
              items.filter((row) => row.status !== "active").length,
            )}
          </p>
        ) : null}
        {notice && !failureInRow ? (
          <div ref={noticeRef} tabIndex={-1}>
            <NoticeLine notice={notice} locale={locale} />
          </div>
        ) : null}
        {items.length === 0 ? (
          <EmptyState
            title={labels.connectionsEmpty}
            hint={labels.connectionsEmptyHint}
          />
        ) : active.length === 0 ? (
          <p className="control-note">{labels.noneActive}</p>
        ) : (
          <RowList
            items={active}
            keyOf={(row) => `${row.kind}:${row.id}`}
            label={labels.connectionsTitle}
            limit={limit}
            wrapMeta
            renderRow={(row) => activeRow(row, active.indexOf(row))}
          />
        )}
        {showFoot && ended.length > 0 ? (
          <div className="control-ended">
            <Fold
              text={labels.endedFold(ended.length)}
              open={endedOpen}
              onToggle={() => setEndedOpen((open) => !open)}
            />
            {endedOpen ? (
              <RowList
                items={ended}
                keyOf={(row) => `${row.kind}:${row.id}`}
                label={labels.endedFold(ended.length)}
                wrapMeta
                renderRow={(row) => (
                  <ControlRow
                    primary={row.label}
                    secondary={metaOf(row)}
                    quiet
                  />
                )}
              />
            ) : null}
          </div>
        ) : null}
        {showFoot && list.truncated ? (
          <p className="control-note">{labels.connectionsTruncated}</p>
        ) : null}
        {showFoot ? connectorNote : null}
        <ViewOpenLink
          labels={labels}
          view="connections"
          hidden={hidden}
          full={full}
          onOpenFull={onOpenFull}
        />
      </div>
      <ReceiptBar receipt={receipt} />
    </>
  );
}
