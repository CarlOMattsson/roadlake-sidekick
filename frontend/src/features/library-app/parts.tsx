import { useId, useState, type ReactNode } from "react";

import type { RoomTarget } from "../mcp-apps/room-types";
import { Counted } from "../mcp-apps/ui/count";
import { Row } from "../mcp-apps/ui/row";
import { ErrorNotice, Skeleton } from "../mcp-apps/ui/states";
import { TurnOn } from "../mcp-apps/ui/turn-on";
import type { LibraryRow } from "./contract";
import type { LibraryLabels } from "./labels";
import { itemTarget, rowMeta, titleOf } from "./model";
import type { LibraryTransport } from "./transport";
import type { ListState } from "./use-library-list";

/** What the room's views share: the way to another record, and the host's message function. */
export type Ways = {
  onNavigate?: (target: RoomTarget) => void;
  sendMessage?: (text: string) => Promise<boolean>;
};

/** Sources as rows: a title, its line, and the whole row opens the source. */
export function SourceRows({
  rows,
  t,
  label,
  onNavigate,
  children,
}: {
  rows: readonly LibraryRow[];
  t: LibraryLabels;
  /** Names the list where no heading does. */
  label?: string;
  onNavigate?: (target: RoomTarget) => void;
  /** Rows of another kind before the sources. */
  children?: ReactNode;
}) {
  return (
    <ul className="lib-rows" aria-label={label}>
      {children}
      {rows.map((row) => (
        <Row
          key={row.id}
          primary={titleOf(row)}
          secondary={rowMeta(row, t)}
          navigates={Boolean(onNavigate)}
          onOpen={onNavigate ? () => onNavigate(itemTarget(row)) : undefined}
          record={{ room: "library", view: "item", id: row.id }}
        />
      ))}
    </ul>
  );
}

/** A part of a view under its own heading; its count stands muted after it. */
export function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="lib-section" aria-labelledby={id}>
      <h3 className="lib-section__title" id={id}>
        <Counted text={title} />
      </h3>
      {children}
    </section>
  );
}

/** The end of a list whose rows wait on the server: "Visa fler", or that they could not be read. */
export function MoreRows({ list, t }: { list: ListState; t: LibraryLabels }) {
  if (!list.hasMore) return null;
  if (list.more === "failed")
    return (
      <ErrorNotice
        locale={t.dateLocale}
        placement="row"
        message={t.moreFailed}
        onRetry={list.loadMore}
      />
    );
  return (
    <button
      type="button"
      className="sk-btn sk-btn--quiet sk-more"
      aria-busy={list.more === "busy" || undefined}
      onClick={list.loadMore}
    >
      {t.showMore}
    </button>
  );
}

/** A list that is being read, or could not be; null once its rows are there. */
export function ListWait({ list, t }: { list: ListState; t: LibraryLabels }) {
  if (list.read.phase === "reading") return <Skeleton heading />;
  if (list.read.phase === "failed")
    return (
      <ErrorNotice
        locale={t.dateLocale}
        subject="library"
        cause={list.read.cause}
        onRetry={list.retry}
      />
    );
  return null;
}

/** Hands a piece of work to Claude as the owner's own message. Absent where the host sends no messages. */
export function AskClaude({
  label,
  phrase,
  t,
  sendMessage,
}: {
  label: string;
  phrase: string;
  t: LibraryLabels;
  sendMessage?: (text: string) => Promise<boolean>;
}) {
  const [sent, setSent] = useState(false);
  if (!sendMessage) return null;
  return sent ? (
    <p role="status" className="lib-note">
      {t.sent}
    </p>
  ) : (
    <button
      type="button"
      className="sk-btn sk-btn--secondary sk-btn--compact lib-ask"
      onClick={() => void sendMessage(phrase).then(setSent, () => undefined)}
    >
      {label}
    </button>
  );
}

/** The library is switched off for the owner: one calm line, and the way to turn it on. */
export function LibraryOff({
  api,
  t,
  onTurnedOn,
}: {
  api: LibraryTransport;
  t: LibraryLabels;
  onTurnedOn: () => void;
}) {
  return (
    <TurnOn
      locale={t.dateLocale}
      title={t.off}
      hint={t.offHint}
      action={t.turnOn}
      failed={t.turnOnFailed}
      enable={api.enable}
      onTurnedOn={onTurnedOn}
    />
  );
}
