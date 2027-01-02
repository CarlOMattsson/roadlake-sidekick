/**
 * The interruptions screen over the settings, and the task form that its review of collected notifications opens. The
 * screen stays mounted under the form, so that the review is where it was when the form closes. Another app's share
 * stands over both; the form then waits underneath with what was typed.
 */
import type { ComponentProps } from "react";

import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { AttentionScreen } from "./attention-screen";
import { NoticeTaskSheet } from "./notice-task-sheet";
import type { SidekickNativePlugin } from "./sidekick-native";
import type { useNoticeTask } from "./use-notice-task";

export function PhoneInterruptions({
  notice,
  transport,
  shown,
  covered,
  digests,
  native,
  ...screen
}: Omit<
  ComponentProps<typeof AttentionScreen>,
  "onCreateTask" | "onNotificationSettings" | "startCollected"
> & {
  /** Opens Android's settings for Sidekick's notifications. Absent: no way there from here. */
  native?: Pick<SidekickNativePlugin, "openNotificationSettings">;
  notice: ReturnType<typeof useNoticeTask>;
  transport: RoomTransport;
  /** The screen is the one open over the settings. */
  shown: boolean;
  /** A share stands over everything. */
  covered: boolean;
  /** How many times the digest's notification was pressed: each press opens what was collected anew. */
  digests: number;
}) {
  const { task } = notice;
  /** A refusal leaves the owner where they were. */
  const openNotificationSettings =
    native &&
    (() => void native.openNotificationSettings().catch(() => undefined));
  return (
    <>
      {shown && (!covered || task) ? (
        <div hidden={covered || task !== undefined}>
          <AttentionScreen
            {...screen}
            key={digests}
            startCollected={digests > 0}
            refreshKey={(screen.refreshKey ?? 0) + notice.made}
            onCreateTask={notice.open}
            onNotificationSettings={openNotificationSettings}
          />
        </div>
      ) : null}
      {task ? (
        <div hidden={covered}>
          <NoticeTaskSheet
            key={task.n}
            attention={screen.attention}
            task={task}
            transport={transport}
            locale={screen.locale}
            onClose={notice.close}
            onSaving={notice.onSaving}
            onDirty={notice.onDirty}
            onMade={notice.noteMade}
          />
        </div>
      ) : null}
    </>
  );
}
