/**
 * The mobile shell: Start (the home view and the suggestion inbox), the Work room (Idag, Agenda, a Task with its Steps,
 * Projekt), the Journal and Shopping, in full mode, over CompanionRoomTransport. It is the Sidekick shell and the rooms
 * as they are; this file adds only what a phone around them needs: the room host for a transport that is not a
 * postMessage bridge, system Back, the launch hint, and the safe-area insets. No room is copied and there is no model to
 * message. The room strip stands at the top with the four rooms the app serves (MOBILE_STRIP_ROOMS) and Contacts, the
 * Library and Communications under Mer, those the server shows (SIDEKICK_ENABLED_ROOMS, read by server-rooms.ts; with Work alone there is no strip), and the narrow room
 * picker takes its place when they do not fit; there is no bottom bar. What the app cannot answer (the AI drafts of the
 * Journal, the recipient search of Shopping, a ready conversation to start, the automations) the rooms leave out
 * themselves, by asking the transport which tools it has.
 *
 * The phone's settings (settings-panel.tsx) open from the settings entry at the end of every room's ⋯ menu, where
 * Control stands in Claude. They cover the shell, which stays mounted, and Back (‹ Arbete or system Back) returns.
 * The trash (phone-trash.tsx), the interruptions (attention-screen.tsx), health (health-setup.tsx) and the screen about switching phones
 * (phone-switch.tsx) open from rows in the settings and cover them the same way; Back closes them first. The last one
 * opens from Anslutningar too, and Back then leads there.
 *
 * The share sheet stands over everything while another app's share is open; so does the task form over a collected
 * notification (phone-interruptions.tsx), which the interruptions' review opens and which leads back there.
 */
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { hasHandover } from "@/features/mcp-apps/handover";
import type { AppLocale } from "@/features/mcp-apps/app-locale";
import type { RoomId } from "@/features/mcp-apps/router";
import { ROOT_VIEW } from "@/features/mcp-apps/nav-state";
import { Button } from "@/features/mcp-apps/ui/button";
import { SidekickShell } from "@/features/mcp-apps/sidekick-shell";
import { controlLabels } from "@/features/control-app/labels";
import {
  SIDEKICK_ROOMS,
  RoomHostContext,
  type RoomHost,
} from "@/features/mcp-apps/sidekick-rooms";
import {
  LicenseHostContext,
  type LicenseHost,
} from "@/features/mcp-apps/license-mark";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import type { SidekickNativePlugin } from "./sidekick-native";
import { useAppNavIcons } from "./app-nav-icons";
import type { SidekickAttentionPlugin } from "./attention-native";
import { HealthHostContext } from "@/features/start-app/health/transport";
import { healthLabelsFor } from "@/features/start-app/health/labels";
import { HealthSetup } from "./health-setup";
import { LeftHealthContext } from "./phone-left";
import { useHealthHost, type PhoneHealth } from "./use-health-host";
import { useSafeAreaInsets } from "./insets";
import { parseLaunchHint, startEntryOf, type LaunchHint } from "./launch-hint";
import { PairingGateContext } from "./pairing-gate";
import { PhoneSwitch, type SwitchNative } from "./phone-switch";
import { PhoneTrash } from "./phone-trash";
import type { MobilePlatform } from "./platform";
import { PushNotice } from "./push-notice";
import { PhoneInterruptions } from "./phone-interruptions";
import { QueueNotice, type QueueNoticeProps } from "./queue-notice";
import { useSentRefresh } from "./use-sent-refresh";
import { SharePictures } from "./share-pictures";
import { ShareSheet } from "./share-sheet";
import type { IncomingShare } from "./use-incoming-share";
import { useServerLicense, type ServerLicenseNative } from "./server-license";
import { useServerRooms, type ServerRoomsNative } from "./server-rooms";
import { SettingsPanel, type SettingsNative } from "./settings-panel";
import { settingsLabelsFor } from "./settings-labels";
import { useUnsentPhotoWarning } from "./unsent-photos-notice";
import { useNoticeTask } from "./use-notice-task";

/** The host features of the phone: rooms may call tools (the companion routes) and navigate; nothing else exists. */
const MOBILE_FEATURES = {
  serverTools: true,
  message: false,
  openLinks: false,
} as const;

/**
 * The views the companion serves: Agenda (with Idag), the Status board (its read and its column order go through the
 * device tools of ADR-016) and Projekt (the hierarchy, its Projects, Domains and Processes). Tasks and Projects open
 * as steps on the shell's stack, as in Claude.
 */
const MOBILE_VIEWS: NonNullable<RoomHost["availableViews"]> = {
  work: ["agenda", "board", "hierarchy"],
};

/**
 * The rooms the strip and the room picker offer: Start, then the three rooms as before (the order of PRIMARY_ROOM_IDS),
 * and Contacts, the Library, Communications and Control under Mer (the device tools of companion:contacts:*,
 * companion:library:*, companion:communications:* and companion:control:*, ADR-016).
 * The Mer cell is there when the server shows one of them.
 */
const MOBILE_STRIP_ROOMS = ["start", "work", "journal", "shopping"] as const;
const MOBILE_MORE_ROOMS = [
  "contacts",
  "library",
  "communications",
  "control",
] as const;

/** Coming back to the foreground reads again only when the last read is older than this. */
export const RESUME_REFRESH_AFTER_MS = 30_000;
/** The same while something is handed over to Claude: the owner may be back just after Claude is done. */
export const RESUME_HANDED_OVER_AFTER_MS = 5_000;

/** The tools that read; a call to one of them is a read of the room's data. */
const READ_TOOL = /^(get|list)_/;

type QueueNoticeNative = QueueNoticeProps["native"];

/** The screens that cover the settings, each opened from a row there. */
type OverScreen = "trash" | "attention" | "health" | "switch";

export type MobileAppProps = {
  transport: RoomTransport;
  platform: MobilePlatform;
  locale: AppLocale;
  /** Chooses the app's language (Inställningar' Svenska | English). Absent: no choice there. */
  onLocale?: (locale: AppLocale) => void;
  /**
   * Text or pictures another app shared to Sidekick (use-incoming-share.ts): while set, the share sheet stands over the
   * shell, and `onShareClosed` says it was saved or cancelled. `n` opens a fresh sheet for a second share.
   */
  share?: IncomingShare["share"];
  onShareClosed?: () => void;
  /** The share sheet has started saving: a share that arrives now waits for it to close. */
  onShareHeld?: () => void;
  /**
   * Tells the home-screen widget the app language, reads whether push can work (the note about a missing
   * distributor) and serves the settings. Absent: the widget keeps the system language, and there is no push note and
   * no settings entry.
   */
  native?: Pick<SidekickNativePlugin, "setLocale" | "readSharedPicture"> &
    SettingsNative &
    SwitchNative &
    ServerRoomsNative &
    ServerLicenseNative &
    QueueNoticeNative;
  /** The phone's own interruption counts (ADR-017): a row in the settings. Absent (a browser): no such row. */
  attention?: SidekickAttentionPlugin;
  /** Health data on the phone (ADR-018). Absent (a browser), or off on the server: nothing of it is drawn. */
  health?: PhoneHealth;
};

export function MobileApp({
  transport,
  platform,
  locale,
  native,
  onLocale,
  share,
  onShareClosed,
  onShareHeld,
  attention,
  health,
}: MobileAppProps) {
  const [launched] = useState(() => parseLaunchHint(platform.launchSearch()));
  const [start, setStart] = useState(() => startEntryOf(launched));

  useSafeAreaInsets(platform);
  // What the room strip draws is the owner's choice here (Inställningar), kept on the phone.
  const [navIcons, chooseNavIcons] = useAppNavIcons();

  // The widget draws its texts in the app's language, also after the language changes. A refusal is not the page's to show.
  useEffect(() => {
    if (!native) return;
    native
      .setLocale({ tag: locale === "en" ? "en" : "sv" })
      .catch(() => undefined);
  }, [native, locale]);

  // Back in the foreground: the rooms read again in place (the shell's stale mechanism), unless a read is younger than
  // RESUME_REFRESH_AFTER_MS, or RESUME_HANDED_OVER_AFTER_MS with a handover to Claude open (the first read of the app
  // counts, through `noting` below). The moment is taken when the event arrives, so a second event before the read starts
  // adds none.
  const lastRead = useRef(0);
  const [staleTick, setStaleTick] = useState(0);
  // Push is read again on every return too: the owner may have installed ntfy meanwhile.
  const [pushTick, setPushTick] = useState(0);
  // The rooms the server shows (SIDEKICK_ENABLED_ROOMS), read from the pairing and from the server on each return.
  const roomsKey = useServerRooms(native, pushTick);
  // The license display state (see docs/decisions/log.md D-083: license terms), read the same way: the coin and the row in Inställningar follow it.
  useServerLicense(native, pushTick);
  useEffect(
    () =>
      platform.onResume(() => {
        setPushTick((tick) => tick + 1);
        const now = Date.now();
        const fresh = hasHandover()
          ? RESUME_HANDED_OVER_AFTER_MS
          : RESUME_REFRESH_AFTER_MS;
        if (now - lastRead.current < fresh) return;
        lastRead.current = now;
        setStaleTick((tick) => tick + 1);
      }),
    [platform],
  );
  // The refused purchases the Shopping room on screen tells of itself: the phone's card leaves them out.
  const [refusedShown, setRefusedShown] = useState<ReadonlySet<string>>(
    new Set(),
  );
  // The outbox changed through the page (a purchase settled in its row): the card reads it again.
  const [queueTick, setQueueTick] = useState(0);
  useEffect(
    () => transport.offline?.onQueueChanged(() => setQueueTick((n) => n + 1)),
    [transport],
  );
  // A shopping list opened from the card: read here and handed to the room as a result, so the room opens on it.
  const showList = useCallback(
    (listId: string) => {
      const open = (data?: unknown) =>
        setStart({
          room: "shopping",
          view: ROOT_VIEW,
          data,
          resultId: Date.now(),
        });
      transport
        .call("get_shopping_list", { list_id: listId, limit: 100, offset: 0 })
        .then(open, () => open());
    },
    [transport],
  );
  const noting = useMemo<RoomTransport>(
    () => ({
      call: (name, args) => {
        if (READ_TOOL.test(name)) lastRead.current = Date.now();
        return transport.call(name, args);
      },
      requestDisplayMode: transport.requestDisplayMode,
      updateModelContext: transport.updateModelContext,
      supportsTool: transport.supportsTool,
      supportsCall: transport.supportsCall,
      holdsDecision: transport.holdsDecision,
      offline: transport.offline && {
        ...transport.offline,
        refusedShown: (keys) => setRefusedShown(new Set(keys)),
      },
    }),
    [transport],
  );

  // The settings over the shell. The focus goes back to what opened them (⋯) when they close.
  const [settingsOpen, setSettingsOpen] = useState(overRooms(launched));
  // The room the settings were opened from: their Back leads there and is named after it.
  const [settingsFrom, setSettingsFrom] = useState<RoomId>("work");
  // The room under it all, for a link that opens the settings without a press in a room.
  const roomShown = useRef<RoomId>("work");
  const noteRoom = useCallback((room: RoomId) => {
    roomShown.current = room;
  }, []);
  const opener = useRef<HTMLElement | null>(null);
  const openSettings = useCallback((from: RoomId) => {
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setSettingsFrom(from);
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !settingsOpen) opener.current?.focus();
    wasOpen.current = settingsOpen;
  }, [settingsOpen]);

  // The screen over the settings (the trash, the interruptions, switching phones). The focus goes back to its row when
  // it closes.
  const [over, setOver] = useState<OverScreen | undefined>(
    launched.view === "digest" ? "attention" : undefined,
  );
  // How many times the digest's notification was pressed: each press opens what was collected anew.
  const [digests, setDigests] = useState(launched.view === "digest" ? 1 : 0);
  const overOpener = useRef<HTMLElement | null>(null);
  const openOver = useCallback((screen: OverScreen) => {
    overOpener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setOver(screen);
  }, []);
  const overWasOpen = useRef(false);
  useEffect(() => {
    if (overWasOpen.current && !over) overOpener.current?.focus();
    overWasOpen.current = over !== undefined;
  }, [over]);
  // A room opened the screen itself (Anslutningar the switch screen, Hälsa its own): it leads back there, and not to the
  // settings under it.
  const [roomBack, setRoomBack] = useState(false);
  const openOverRoom = useCallback(
    (screen: OverScreen, from: RoomId) => {
      openSettings(from);
      overOpener.current = null;
      setRoomBack(true);
      setOver(screen);
    },
    [openSettings],
  );
  const openSwitchFromRoom = useCallback(
    (from: RoomId) => openOverRoom("switch", from),
    [openOverRoom],
  );
  const openHealthFromRoom = useCallback(
    () => openOverRoom("health", "start"),
    [openOverRoom],
  );
  const {
    host: healthHost,
    offered: healthOffered,
    changed: healthChanged,
  } = useHealthHost(health, pushTick, openHealthFromRoom);
  // A restored record is back in its room: the rooms read again, as when the app returns to the foreground.
  const roomsChanged = useCallback(() => setStaleTick((tick) => tick + 1), []);
  // The task form over a collected notification. The rooms read again once it has made a task.
  const notice = useNoticeTask(roomsChanged);
  const { back: noticeBack, hinted: noticeHinted } = notice;
  // A hint of a room on a warm app re-roots it, as a new tool result re-roots the card in Claude.
  useEffect(
    () =>
      platform.onLaunchSearch((search) => {
        const hint = parseLaunchHint(search);
        noticeHinted();
        opener.current = null;
        overOpener.current = null;
        // A screen over the rooms leaves the room under it as it is, with what is being written there.
        if (!overRooms(hint)) setStart(startEntryOf(hint));
        setSettingsFrom(roomShown.current);
        setSettingsOpen(overRooms(hint));
        setRoomBack(false);
        setOver(hint.view === "digest" ? "attention" : undefined);
        setDigests((n) => (hint.view === "digest" ? n + 1 : 0));
      }),
    [platform, noticeHinted],
  );
  const closeOver = useCallback(() => {
    setOver(undefined);
    setDigests(0);
    if (!roomBack) return;
    setRoomBack(false);
    setSettingsOpen(false);
  }, [roomBack]);
  // Records written without a network that the phone has since sent are read again, in place of their stand-ins.
  useSentRefresh(transport.offline, roomsChanged);
  const gate = useContext(PairingGateContext);
  const settingsLabel = settingsLabelsFor(locale).title;
  const hostSettings = useMemo(
    () =>
      native
        ? {
            label: settingsLabel,
            onOpen: openSettings,
            onSwitchPhone: openSwitchFromRoom,
          }
        : undefined,
    [native, settingsLabel, openSettings, openSwitchFromRoom],
  );

  // System Back: the settings close first, then the shell's handler when it has one layer to leave, else the platform's.
  const shellBack = useRef<(() => boolean) | undefined>(undefined);
  const registerBack = useCallback((handler: (() => boolean) | undefined) => {
    shellBack.current = handler;
  }, []);
  // The interruptions and health have steps of their own, which Back leaves before the screen.
  const overBack = useRef<(() => boolean) | undefined>(undefined);
  const registerOverBack = useCallback(
    (handler: (() => boolean) | undefined) => {
      overBack.current = handler;
    },
    [],
  );
  const settingsShown = useRef(false);
  const overShown = useRef(false);
  useLayoutEffect(() => {
    settingsShown.current = settingsOpen;
    overShown.current = over !== undefined;
  }, [settingsOpen, over]);
  // Back leaves a share sheet that is open before anything else; the shared text is not kept. While the sheet saves,
  // Back is taken and does nothing: closing then would drop what is not yet sent. Set in a layout effect, so a Back
  // pressed the moment the sheet is on screen already finds it.
  const shareShown = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    shareShown.current = share ? onShareClosed : undefined;
  }, [share, onShareClosed]);
  const shareSaving = useRef(false);
  const onShareSaving = useCallback(
    (saving: boolean) => {
      shareSaving.current = saving;
      if (saving) onShareHeld?.();
    },
    [onShareHeld],
  );
  const [photoWarning, warnOfPhotos] = useUnsentPhotoWarning(locale);
  // Registered in a layout effect too: a Back pressed the moment the app is on screen must find a handler.
  useLayoutEffect(
    () =>
      platform.onBack(() => {
        if (shareShown.current) {
          if (!shareSaving.current) shareShown.current();
          return true;
        }
        if (noticeBack()) return true;
        if (overShown.current) {
          if (!overBack.current?.()) closeOver();
          return true;
        }
        if (settingsShown.current) {
          setSettingsOpen(false);
          return true;
        }
        return (shellBack.current?.() ?? false) || warnOfPhotos();
      }),
    [platform, closeOver, noticeBack, warnOfPhotos],
  );

  const host = useMemo<RoomHost>(
    () => ({
      transport: noting,
      // The phone is always full: no room has a fullscreen to ask for.
      fullscreenAvailable: () => false,
      onExpand: () => undefined,
      availableViews: MOBILE_VIEWS,
      hostSettings,
    }),
    [noting, hostSettings],
  );

  // The license row's host: the key through the companion transport (PUT /companion/v1/license), and the coin opens
  // Inställningar, which hold the row. `buy` is a plain link: the system browser opens it.
  const licenseHost = useMemo<LicenseHost>(
    () => ({
      call: noting.call,
      openSettings: native ? openSettings : undefined,
    }),
    [noting, native, openSettings],
  );

  function unpaired(serverRevoked: boolean, healthLeft?: boolean) {
    // What the page held of the old pairing (a journal draft) is forgotten before the form shows.
    transport.offline?.pairingEnded?.();
    gate?.unpaired(serverRevoked, healthLeft);
  }

  // The stored rooms are read before the first draw, so a room that is off never shows, not even for a moment.
  // The shell's own background covers the screen meanwhile (no blank frame between the pairing gate and the rooms).
  if (roomsKey === undefined)
    return <div className="mobile-shell mobile-shell--loading" aria-busy />;

  return (
    <LicenseHostContext.Provider value={licenseHost}>
      <HealthHostContext.Provider value={healthHost}>
        <LeftHealthContext.Provider value={health?.plugin}>
          <RoomHostContext.Provider value={host}>
            <div
              className="mobile-shell"
              hidden={settingsOpen || !!share || !!notice.task}
            >
              {photoWarning}
              {gate?.linkNotice ? (
                <div role="status" className="mobile-link-notice" lang={locale}>
                  <p className="mobile-link-notice__text">
                    {gate.linkNotice.text}
                  </p>
                  <Button variant="quiet" onClick={gate.dismissLinkNotice}>
                    {gate.linkNotice.dismiss}
                  </Button>
                </div>
              ) : null}
              <SidekickShell
                // Keyed on the rooms only: a language change re-renders labels in place and keeps unsaved form text.
                key={roomsKey}
                locale={locale}
                rooms={SIDEKICK_ROOMS}
                start={start}
                full
                features={MOBILE_FEATURES}
                primaryRooms={MOBILE_STRIP_ROOMS}
                moreRooms={MOBILE_MORE_ROOMS}
                navIcons={navIcons}
                registerBack={registerBack}
                onRoom={noteRoom}
                staleTick={staleTick}
              />
              {native ? (
                <QueueNotice
                  native={native}
                  locale={locale}
                  refreshKey={pushTick + queueTick}
                  shownElsewhere={refusedShown}
                  onShowItem={showList}
                  onChanged={transport.offline?.queueChanged}
                />
              ) : null}
              {native ? (
                <PushNotice
                  native={native}
                  locale={locale}
                  refreshKey={pushTick}
                />
              ) : null}
            </div>
            {share?.text ? (
              <ShareSheet
                key={share.n}
                transport={noting}
                share={share.text}
                locale={locale}
                onClose={() => onShareClosed?.()}
                onSaving={onShareSaving}
              />
            ) : null}
            {share?.pictures && native ? (
              <SharePictures
                key={share.n}
                transport={noting}
                native={native}
                pictures={share.pictures}
                locale={locale}
                onClose={() => onShareClosed?.()}
                onSaving={onShareSaving}
              />
            ) : null}
            {native && settingsOpen && !share ? (
              <div hidden={over !== undefined}>
                <SettingsPanel
                  native={native}
                  locale={locale}
                  from={settingsFrom}
                  refreshKey={pushTick}
                  onLocale={onLocale}
                  navIcons={{ value: navIcons, onChange: chooseNavIcons }}
                  onOpenTrash={() => openOver("trash")}
                  onOpenAttention={
                    attention ? () => openOver("attention") : undefined
                  }
                  onOpenHealth={
                    healthOffered ? () => openOver("health") : undefined
                  }
                  onOpenSwitch={() => openOver("switch")}
                  onBack={closeSettings}
                  onUnpaired={unpaired}
                />
              </div>
            ) : null}
            {native && settingsOpen && over === "switch" && !share ? (
              <PhoneSwitch
                native={native}
                locale={locale}
                backLabel={
                  roomBack
                    ? controlLabels[locale].connectionsTitle
                    : settingsLabel
                }
                onBack={closeOver}
                refreshKey={pushTick}
                onUnpaired={unpaired}
                onAtStake={gate?.atStake}
                onQueueChanged={transport.offline?.queueChanged}
              />
            ) : null}
            {native && settingsOpen && over === "trash" && !share ? (
              <PhoneTrash
                transport={noting}
                locale={locale}
                onBack={closeOver}
                onChanged={roomsChanged}
              />
            ) : null}
            {health && settingsOpen && over === "health" && !share ? (
              <HealthSetup
                phone={health}
                locale={locale}
                refreshKey={pushTick}
                back={roomBack ? healthLabelsFor(locale).title : settingsLabel}
                onBack={closeOver}
                registerBack={registerOverBack}
                onChanged={healthChanged}
              />
            ) : null}
            {attention ? (
              <PhoneInterruptions
                notice={notice}
                transport={noting}
                shown={settingsOpen && over === "attention"}
                covered={share !== undefined}
                digests={digests}
                attention={attention}
                locale={locale}
                refreshKey={pushTick}
                onBack={closeOver}
                registerBack={registerOverBack}
                native={native}
              />
            ) : null}
          </RoomHostContext.Provider>
        </LeftHealthContext.Provider>
      </HealthHostContext.Provider>
    </LicenseHostContext.Provider>
  );
}

/** The hint leads to a screen over the rooms. */
function overRooms({ view }: LaunchHint): boolean {
  return view === "settings" || view === "digest";
}
