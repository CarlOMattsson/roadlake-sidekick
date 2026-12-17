import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { roomEnabled } from "@/features/mcp-apps/enabled-rooms";
import {
  navIcons,
  stripFace,
  type NavIcons,
  type StripFace,
} from "@/features/mcp-apps/nav-icons";
import {
  MORE_ROOM_IDS,
  PRIMARY_ROOM_IDS,
  type RoomId,
  type StripRoomId,
} from "@/features/mcp-apps/router";
import type { SidekickShellLabels } from "@/features/mcp-apps/sidekick-shell-labels";
import { ChevronDownIcon } from "@/features/mcp-apps/ui/icons";
import {
  Menu,
  menuButtonKeys,
  openMenuByKey,
  useMenuPopover,
} from "@/features/mcp-apps/ui/menu";
import { RoomGlyph, StripCellFace, stripCellNames } from "./strip-cell";
import type { MoreNames } from "./use-shell-measures";

/** What `useRoomStrip` works out: the strip's rooms and how its cells are drawn, for the shell and its bar. */
export type RoomStrip = {
  /** More than one room to lead to, and a host that draws the strip. */
  strip: boolean;
  /** The rooms with a cell of their own. */
  rooms: readonly StripRoomId[];
  /** The names the Mer cell carries: its own, and its rooms' while one of them is open (what the strip must hold). */
  moreNames: MoreNames;
  /** Every room of the strip, cells first: what the narrow room picker lists. */
  pickRooms: readonly StripRoomId[];
  /** What the cells draw: names, glyphs before the names, or glyphs alone. */
  icons: StripFace;
  /** The glyphs stand for the names of every room but the open one (`label` in a phone's frame): those cells get a tooltip. */
  openNameOnly: boolean;
  /** The room cell marked as the place the user is at; undefined while it is a room of Mer, or Control. */
  current: StripRoomId | undefined;
  /** The room cell that is the strip's one tab stop; undefined when it is the Mer cell. */
  tabStop: StripRoomId | undefined;
  /** The Mer cell and its menu; both null when Mer has no room. */
  moreParts: { cell: ReactNode; menu: ReactNode };
  /** Opens the Mer menu from a shortcut (`g 5`); undefined when there is no Mer cell. */
  openMore: (() => void) | undefined;
  /**
   * Closes the Mer menu while it lies open over the room as a panel (a phone), the focus back on its cell; undefined
   * otherwise. The shell's scrim and the system Back call it, so a press beside the menu only closes it.
   */
  closeMore: (() => void) | undefined;
};

/**
 * What the room strip shows (designsystem §3 "Rumsremsan"): the rooms used several times a week in cells of their own,
 * then the last cell, "Mer ⌄", with the rooms used about once a week or less as rows of the one menu (ui/menu.tsx), a
 * popover with a mouse or in a wide frame and a panel over the room on a phone. A room this instance leaves out
 * (SIDEKICK_ENABLED_ROOMS) is in neither; a Mer with no room is not drawn, and a strip of one room names nothing.
 *
 * While a room of Mer is open the Mer cell carries that room's name and the raised pill, so the place reads as clearly
 * as in the other rooms, and it is the strip's tab stop. The menu holds rooms only; tools stay in each room's ⋯.
 *
 * `icons` is the mode (nav-icons.ts), which with `phone`, a phone's frame at an ordinary text size, gives the face the
 * cells draw (strip-cell.tsx): with glyphs the Mer cell has four tiles before its ⌄,
 * or the glyph of its room that is open, and the menu's rows carry the same glyph before each name.
 *
 * The Mer cell and its menu come apart, as the room picker's do: the cell stands in the strip's row of tabs (it takes
 * part in their roving focus and is measured with them), the menu hangs under the strip. As the phone's panel it lies
 * over the room on the shell's scrim (shell-bar.tsx), which takes a press beside it (`closeMore`): that press only
 * closes the menu and never reaches a row under it.
 */
export function useRoomStrip({
  primary = PRIMARY_ROOM_IDS,
  more = MORE_ROOM_IDS,
  icons: mode = navIcons(),
  phone,
  allowed,
  active,
  inControl,
  labels,
  onChoose,
}: {
  /** The rooms with a cell of their own, in order, before the instance's own choice (PRIMARY_ROOM_IDS). */
  primary?: readonly StripRoomId[];
  /** The rooms of Mer, in order, before the instance's own choice (MORE_ROOM_IDS). */
  more?: readonly StripRoomId[];
  /** What the cells draw; absent, what the app document declares (names alone unless it says otherwise). */
  icons?: NavIcons;
  /** A phone's frame at an ordinary text size (use-shell-measures.ts), where `auto` draws glyphs. */
  phone: boolean;
  /** False: the host draws no strip. */
  allowed: boolean;
  /** The room on screen, and whether Control is open over it (no room is marked then). */
  active: RoomId;
  inControl: boolean;
  labels: SidekickShellLabels;
  onChoose: (room: RoomId) => void;
}): RoomStrip {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const popover = useMenuPopover();

  const icons = stripFace(mode, phone);
  // `label` leaves the names of the other rooms out in every frame of a phone's width (sidekick-shell.css); `phone`
  // is that width at an ordinary text size, which is where a pointer that can hover is at all likely.
  const openNameOnly = icons === "label" && phone;
  const rooms = primary.filter((room) => roomEnabled(room));
  const moreRooms = more.filter((room) => roomEnabled(room));
  const pickRooms = [...rooms, ...moreRooms];
  const here = (among: readonly StripRoomId[]) =>
    inControl ? undefined : among.find((room) => room === active);
  const current = here(rooms);
  const moreCurrent = here(moreRooms);
  const base = {
    strip: allowed && pickRooms.length > 1,
    rooms,
    moreNames: {
      rest: labels.more,
      open: moreRooms.map((room) => labels.rooms[room]),
    },
    pickRooms,
    icons,
    openNameOnly,
    current,
    tabStop:
      current ?? (moreCurrent || rooms.length === 0 ? undefined : rooms[0]),
  };
  if (moreRooms.length === 0)
    return {
      ...base,
      moreParts: { cell: null, menu: null },
      openMore: undefined,
      closeMore: undefined,
    };

  const name = moreCurrent ? labels.rooms[moreCurrent] : labels.more;
  const names = stripCellNames(icons, name, openNameOnly && !moreCurrent);
  const keys = menuButtonKeys(open, setOpen);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    keys(event);
    // ↑ and ↓ open the menu here; the strip's roving focus must not move on as well.
    if (event.defaultPrevented) event.stopPropagation();
  }

  function choose(room: RoomId) {
    // The focus waits on the cell; the shell moves it on to the room's heading when the room changes.
    button.current?.focus({ preventScroll: true });
    setOpen(false);
    onChoose(room);
  }

  const cell = (
    <button
      ref={button}
      type="button"
      className="sk-rooms__tab sk-rooms__more"
      data-label={name}
      aria-label={moreCurrent ? labels.moreWith(name) : names.label}
      title={names.tip}
      aria-current={moreCurrent ? "page" : undefined}
      aria-expanded={open}
      aria-controls={menuId}
      tabIndex={base.tabStop === undefined ? 0 : -1}
      onClick={() => setOpen(!open)}
      onKeyDown={onKeyDown}
    >
      <span className="sk-rooms__more-name">
        <StripCellFace icons={icons} room={moreCurrent} name={name} />
        <ChevronDownIcon size={16} />
      </span>
    </button>
  );

  // The menu's rows carry the glyphs the cells draw, so a room is found by the same mark in both places.
  const menu = open ? (
    <Menu
      id={menuId}
      anchor={button}
      align="start"
      label={labels.moreMenu}
      className="sk-rooms__more-menu"
      panelClassName="sk-menu-panel sk-rooms__more-panel"
      onClose={() => setOpen(false)}
    >
      {moreRooms.map((room) => (
        <button
          key={room}
          type="button"
          className="sk-menu-item sk-rooms__more-item"
          aria-current={room === moreCurrent ? "page" : undefined}
          onClick={() => choose(room)}
        >
          {icons === "off" ? null : <RoomGlyph room={room} />}
          {labels.rooms[room]}
        </button>
      ))}
    </Menu>
  ) : null;

  return {
    ...base,
    moreParts: { cell, menu },
    openMore: () => openMenuByKey(button.current, setOpen),
    closeMore:
      open && !popover
        ? () => {
            setOpen(false);
            button.current?.focus({ preventScroll: true });
          }
        : undefined,
  };
}
