import { useEffect, useId, useRef, useState } from "react";

import { roomEnabled } from "../mcp-apps/enabled-rooms";
import type { HostSettingsEntry, RoomTarget } from "../mcp-apps/room-types";
import { controlEntry } from "../mcp-apps/ui/control-entry";
import { MoreIcon } from "../mcp-apps/ui/icons";
import { Menu, MenuItem, menuButtonKeys } from "../mcp-apps/ui/menu";
import { ReceiptBar, type ReceiptState } from "../mcp-apps/ui/receipt";
import { RoomHead } from "../mcp-apps/ui/room-head";
import { MenuShortcutsRow } from "../mcp-apps/ui/shortcut-help";
import type { AppLocale } from "../mcp-apps/app-locale";
import type { CommunicationsLabels } from "./labels";
import { StateTabs } from "./queue-pane";
import { MAX_PER_CONFIRMATION, type QueueActions } from "./use-queue-actions";
import type { LiveQueue } from "./use-live-queue";

/**
 * The room head over the queue (design M1, M3): the states as tabs at every width, + and ⋯ at their places. While
 * several are chosen the head is that mode's own: how many are chosen, and Done where ⋯ stands.
 */
export function QueueHead({
  labels,
  locale,
  live,
  actions,
  creating,
  onCreate,
  searching,
  onSearch,
  hostSettings,
  onNavigate,
}: {
  labels: CommunicationsLabels;
  locale: AppLocale;
  live: LiveQueue;
  actions: QueueActions;
  creating: boolean;
  onCreate: () => void;
  searching: boolean;
  onSearch: (open: boolean) => void;
  hostSettings?: HostSettingsEntry;
  onNavigate?: (target: RoomTarget) => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const { choosing } = actions;
  // The focus follows the mode: onto Done when it starts (⋯ is gone), back onto ⋯ when it ends.
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      return;
    }
    (choosing ? doneButton : moreButton).current?.focus();
  }, [choosing]);

  const control: HostSettingsEntry | undefined =
    hostSettings ??
    (onNavigate && roomEnabled("control")
      ? {
          label: controlEntry(locale).label,
          onOpen: () => onNavigate(controlEntry(locale).target),
        }
      : undefined);
  const close = () => setMoreOpen(false);
  const rows = live.queue?.items.length ?? 0;

  if (choosing)
    return (
      <RoomHead
        scope="sidekick-communications"
        keysTitle={labels.title}
        tabs={
          <p className="comm-choose-head" aria-live="polite">
            {actions.chosen.size > 0
              ? labels.chosenCount(actions.chosen.size)
              : labels.chooseNone}
          </p>
        }
        more={
          <button
            ref={doneButton}
            type="button"
            className="sk-btn sk-btn--quiet sk-btn--compact comm-choose-done"
            onClick={actions.endChoosing}
          >
            {labels.chooseDone}
          </button>
        }
      />
    );
  return (
    <RoomHead
      scope="sidekick-communications"
      keysTitle={labels.title}
      tabs={<StateTabs labels={labels} live={live} />}
      search={{
        label: labels.search,
        onPress: () => onSearch(!searching),
        onKey: () => onSearch(true),
        expanded: searching,
      }}
      add={{
        label: labels.newItem,
        onPress: onCreate,
        expanded: creating,
      }}
      more={
        <>
          <button
            ref={moreButton}
            type="button"
            className="sk-iconbtn sk-room-head__tool"
            aria-label={labels.moreActions}
            aria-expanded={moreOpen}
            aria-controls={menuId}
            onClick={() => setMoreOpen(!moreOpen)}
            onKeyDown={menuButtonKeys(moreOpen, setMoreOpen)}
          >
            <MoreIcon />
          </button>
          <Menu id={menuId} open={moreOpen} anchor={moreButton} onClose={close}>
            <MenuItem
              label={labels.chooseMany}
              disabled={rows === 0}
              onChoose={() => {
                close();
                actions.startChoosing();
              }}
            />
            <MenuShortcutsRow
              onChosen={() => {
                close();
                moreButton.current?.focus();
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

/**
 * The foot of the view: while several are chosen, their actions in one row (at most MAX_PER_CONFIRMATION per press,
 * the rest named under it), and the receipt bar, always last. One sticky band, so the two never lie over each other.
 */
export function QueueFoot({
  labels,
  live,
  actions,
  receipt,
}: {
  labels: CommunicationsLabels;
  live: LiveQueue;
  actions: QueueActions;
  receipt: ReceiptState;
}) {
  const state = live.queue?.filter.states[0] ?? "open";
  const { batch, beyond, bulk } = actions;
  const n = batch.length;
  return (
    <div className="comm-foot">
      {actions.choosing && n > 0 ? (
        <div
          className="comm-choosebar"
          role="group"
          aria-label={labels.chosenCount(actions.chosen.size)}
        >
          <div className="comm-choosebar__actions">
            {state === "open" ? (
              <button
                type="button"
                className="sk-btn sk-btn--secondary sk-btn--compact"
                disabled={bulk.busy}
                onClick={() => actions.change("deferred")}
              >
                {labels.chooseLater}
              </button>
            ) : (
              <button
                type="button"
                className="sk-btn sk-btn--secondary sk-btn--compact"
                disabled={bulk.busy}
                onClick={() => actions.change("open")}
              >
                {labels.chooseReopen(n)}
              </button>
            )}
            {state !== "resolved" ? (
              <button
                type="button"
                className="sk-btn sk-btn--secondary sk-btn--compact"
                disabled={bulk.busy}
                onClick={() => actions.change("resolved")}
              >
                {labels.chooseResolve(n)}
              </button>
            ) : null}
          </div>
          {beyond > 0 ? (
            <p className="comm-choosebar__note">
              {labels.chooseBeyond(beyond, MAX_PER_CONFIRMATION)}
            </p>
          ) : null}
          {bulk.failed ? (
            <p className="comm-row-error" role="alert">
              {labels.bulkFailed}
            </p>
          ) : null}
        </div>
      ) : null}
      <ReceiptBar receipt={receipt} />
    </div>
  );
}
