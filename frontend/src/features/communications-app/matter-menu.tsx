import type { RefObject } from "react";

import { appLocale } from "../mcp-apps/app-locale";
import { roomEnabled } from "../mcp-apps/enabled-rooms";
import type { RoomTarget } from "../mcp-apps/room-types";
import { controlEntry } from "../mcp-apps/ui/control-entry";
import { Menu, MenuItem } from "../mcp-apps/ui/menu";
import type { CommunicationsLabels } from "./labels";
import type { linksOf } from "./links-section";

type Link = ReturnType<typeof linksOf>[number];

/**
 * The matter's ⋯: Edit, Link …, one Remove per link, Erase the source text, Move to trash and Memory and control. A
 * choice the host or the matter has nothing for is absent.
 */
export function MatterMenu({
  id,
  anchor,
  labels,
  links,
  busy,
  onClose,
  onEdit,
  onLink,
  onUnlink,
  onErase,
  onTrash,
  onNavigate,
}: {
  id: string;
  anchor: RefObject<HTMLButtonElement | null>;
  labels: CommunicationsLabels;
  links: readonly Link[];
  busy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onLink?: () => void;
  onUnlink: (link: Link) => void;
  onErase?: () => void;
  onTrash?: () => void;
  onNavigate?: (target: RoomTarget) => void;
}) {
  const m = labels.matterView;
  const control =
    onNavigate && roomEnabled("control") ? controlEntry(appLocale()) : null;
  const item = (label: string, choose?: () => void, danger = false) =>
    choose ? (
      <MenuItem
        key={label}
        label={label}
        disabled={busy}
        danger={danger}
        onChoose={() => {
          onClose();
          choose();
        }}
      />
    ) : null;
  return (
    <Menu id={id} anchor={anchor} onClose={onClose}>
      {item(m.edit, onEdit)}
      {item(m.linkMenu, onLink)}
      {links.map((link) =>
        item(labels.removeLink(link.name), () => onUnlink(link)),
      )}
      {item(labels.source.clear, onErase)}
      {item(m.trash, onTrash, true)}
      {control ? (
        <MenuItem
          label={control.label}
          onChoose={() => {
            onClose();
            onNavigate?.(control.target);
          }}
        />
      ) : null}
    </Menu>
  );
}
