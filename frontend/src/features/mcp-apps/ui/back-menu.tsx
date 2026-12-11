import { useId, useRef, useState } from "react";

import { BackHeaderActions, useBackHeaderSlot } from "./back-header";
import { MoreIcon } from "./icons";
import { Menu, MenuItem, menuButtonKeys } from "./menu";
import "./back-header.css";

/**
 * The ⋯ of a detail view with a short menu: in the shell's Back row where there is one, else in a row of its own at the
 * view's end edge. Put it first in the view, so the phone's panel opens right under the row. `inPlace` draws the bare ⋯
 * where it stands instead: at the end of a title row the caller draws, for a view whose one narrow column would be far
 * from a wide Back row's end. Choosing an entry closes the menu first.
 */
export function BackMenu({
  label,
  items,
  inPlace = false,
}: {
  /** The ⋯'s accessible name ("Fler val för källan"). */
  label: string;
  items: readonly { label: string; danger?: boolean; onChoose: () => void }[];
  inPlace?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const inBack = useBackHeaderSlot();
  const tool = (
    <button
      ref={button}
      type="button"
      className="sk-iconbtn"
      aria-label={label}
      aria-expanded={open}
      aria-controls={menuId}
      onClick={() => setOpen(!open)}
      onKeyDown={menuButtonKeys(open, setOpen)}
    >
      <MoreIcon />
    </button>
  );
  return (
    <>
      {inPlace ? (
        tool
      ) : inBack ? (
        <BackHeaderActions>{tool}</BackHeaderActions>
      ) : (
        <div className="sk-back-header__actions">{tool}</div>
      )}
      <Menu
        id={menuId}
        open={open}
        anchor={button}
        onClose={() => setOpen(false)}
      >
        {items.map((item) => (
          <MenuItem
            key={item.label}
            label={item.label}
            danger={item.danger}
            onChoose={() => {
              setOpen(false);
              item.onChoose();
            }}
          />
        ))}
      </Menu>
    </>
  );
}
