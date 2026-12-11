import { useId, useRef, useState, type Ref } from "react";

import type { HostSettingsEntry } from "../mcp-apps/room-types";
import { MoreIcon } from "../mcp-apps/ui/icons";
import { Menu, MenuItem, menuButtonKeys } from "../mcp-apps/ui/menu";
import { RoomHead } from "../mcp-apps/ui/room-head";
import { MenuShortcutsRow } from "../mcp-apps/ui/shortcut-help";
import { ViewTabs } from "../mcp-apps/ui/view-tabs";
import type { LibraryLabels } from "./labels";

export type LibraryTab = "reading" | "topics" | "all";
const TABS: readonly LibraryTab[] = ["reading", "topics", "all"];
/** The letter after `g` that shows a tab, the same in both languages. */
const TAB_KEYS = { reading: "r", topics: "t", all: "l" } as const;

type HeadTool = {
  ref: Ref<HTMLButtonElement>;
  open: boolean;
  onPress: () => void;
  onKey?: () => void;
};

/** The room head: the tabs, search, + and ⋯ (refresh, the shortcuts, Control). */
export function HomeHead({
  t,
  tabs,
  search,
  add,
  control,
  onRefresh,
}: {
  t: LibraryLabels;
  tabs?: { value: LibraryTab; onChange: (tab: LibraryTab) => void };
  search?: HeadTool;
  add?: HeadTool;
  control?: HostSettingsEntry;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const close = () => setOpen(false);
  return (
    <RoomHead
      scope="sidekick-library"
      keysTitle={t.title}
      tabs={
        tabs ? (
          <ViewTabs<LibraryTab>
            label={t.tabsLabel}
            options={TABS.map((value) => ({ value, label: t.tabs[value] }))}
            value={tabs.value}
            onChange={tabs.onChange}
          />
        ) : (
          <span className="sk-shell-tabs-fill" aria-hidden="true" />
        )
      }
      views={TABS.filter(() => tabs).map((value) => ({
        key: TAB_KEYS[value],
        label: t.tabs[value],
        onChoose: () => tabs?.onChange(value),
      }))}
      searchRef={search?.ref}
      search={
        search && {
          label: t.search,
          onPress: search.onPress,
          onKey: search.onKey,
          expanded: search.open,
        }
      }
      addRef={add?.ref}
      add={add && { label: t.add, onPress: add.onPress, expanded: add.open }}
      more={
        <>
          <button
            ref={button}
            type="button"
            className="sk-iconbtn sk-room-head__tool"
            aria-label={t.moreActions}
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen(!open)}
            onKeyDown={menuButtonKeys(open, setOpen)}
          >
            <MoreIcon />
          </button>
          <Menu id={menuId} open={open} anchor={button} onClose={close}>
            <MenuItem
              label={t.refresh}
              onChoose={() => {
                close();
                onRefresh();
              }}
            />
            <MenuShortcutsRow
              onChosen={() => {
                close();
                button.current?.focus();
              }}
            />
            {control ? (
              <MenuItem
                label={control.label}
                onChoose={() => {
                  close();
                  control.onOpen();
                }}
              />
            ) : null}
          </Menu>
        </>
      }
    />
  );
}
