import type { ReactNode } from "react";

import { roomEnabled } from "../mcp-apps/enabled-rooms";
import type { RoomTarget } from "../mcp-apps/room-types";
import { FolderIcon, PlusIcon } from "../mcp-apps/ui/icons";
import { initialsOf } from "../mcp-apps/ui/initials";
import { Row } from "../mcp-apps/ui/row";
import { StatusGlyph } from "../mcp-apps/ui/status-glyph";
import type { CommunicationsLabels } from "./labels";
import { LINK_KINDS, type ItemDetail, type LinkKind } from "./transport";

/** Where a link opens: the record's own room and view. */
function targetOf(
  kind: LinkKind,
  id: string,
  label: string,
): RoomTarget | undefined {
  if (kind === "contact")
    return roomEnabled("contacts")
      ? { room: "contacts", view: "contact", id, label }
      : undefined;
  return { room: "work", view: kind, id, label };
}

/** One link of a matter: the record's id and the name to show (a title the server did not give is the kind's name). */
export type MatterLink = { kind: LinkKind; id: string; name: string };

/** The matter's links in the order they read: who, then what (contact, project, task). */
export function linksOf(
  item: ItemDetail,
  labels: CommunicationsLabels,
): MatterLink[] {
  const pairs: Record<LinkKind, [string | null, string | null]> = {
    contact: [item.contact_id, item.contact_name],
    project: [item.project_id, item.project_title],
    task: [item.task_id, item.task_title],
  };
  return LINK_KINDS.flatMap((kind) => {
    const [id, title] = pairs[kind];
    return id ? [{ kind, id, name: title ?? labels[kind] }] : [];
  });
}

/** The leading glyph of a linked record or a hit: initials for a person, the folder for a project, the ring for a task. */
export function LinkGlyph({
  kind,
  name,
  status = "todo",
}: {
  kind: LinkKind;
  name: string;
  status?: string;
}): ReactNode {
  if (kind === "contact")
    return (
      <span className="comm-avatar" aria-hidden="true">
        {initialsOf(name)}
      </span>
    );
  if (kind === "project")
    return (
      <span className="comm-link-glyph" aria-hidden="true">
        <FolderIcon />
      </span>
    );
  return (
    <span className="comm-link-glyph" aria-hidden="true">
      <StatusGlyph kind="task" status={status} />
    </span>
  );
}

/**
 * Who and what a matter is about (design 2026-12-01 §2.4): each link a row of the family's row form, the record's
 * glyph, its name and ›, and a tap opens the record in its room. A row has no Change and no ×: linking and removing a
 * link are in the matter's ⋯. Without any link, and where the host can search, one action row offers to link one.
 */
export function LinksSection({
  item,
  labels,
  busy,
  onNavigate,
  onLink,
}: {
  item: ItemDetail;
  labels: CommunicationsLabels;
  busy: boolean;
  onNavigate?: (target: RoomTarget) => void;
  /** Opens the link sheet; absent where the host cannot search. */
  onLink?: () => void;
}) {
  const links = linksOf(item, labels);
  if (links.length === 0)
    return onLink ? (
      <button
        type="button"
        className="sk-action-row comm-action-row"
        disabled={busy}
        onClick={onLink}
      >
        <PlusIcon />
        {labels.matterView.linkSomething}
      </button>
    ) : null;
  return (
    <ul className="comm-links" aria-label={labels.links}>
      {links.map((link) => {
        const target = targetOf(link.kind, link.id, link.name);
        const open =
          target && onNavigate ? () => onNavigate(target) : undefined;
        return (
          <Row
            key={link.kind}
            leading={<LinkGlyph kind={link.kind} name={link.name} />}
            primary={link.name}
            navigates={Boolean(open)}
            onOpen={open}
          />
        );
      })}
    </ul>
  );
}
