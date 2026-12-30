import { vi } from "vitest";

import type { KeptSlot } from "@/features/mcp-apps/kept-text";

import type {
  ConfirmReason,
  ConfirmResult,
  FailedWrite,
  LeftKind,
  LeftOnPhone,
  SidekickNativePlugin,
  DeviceStatus,
  NativeLocale,
  NativeRequest,
  NativeResponse,
  PairingStatus,
  PairOptions,
  PhotoUploadOptions,
  PushStatus,
  QueuePurchaseOptions,
  QueueRecordWriteOptions,
  QueueShoppingAddOptions,
  SharedPictures,
  SharedText,
  TestPushResult,
} from "@/mobile/sidekick-native";
import { isGatewayWrite } from "@/mobile/companion-tools";

/** The plugin methods this fake replaces with mocks; taking them out keeps `expect(native.method)` from reading as an unbound method. */
type MockedMethod =
  | "request"
  | "uploadJournalPhoto"
  | "pair"
  | "status"
  | "unpair"
  | "widgetRefresh"
  | "setLocale"
  | "pushStatus"
  | "openNotificationSettings"
  | "shareToClaude"
  | "requestNotificationPermission"
  | "openNtfyInstall"
  | "deviceStatus"
  | "sendTestPush"
  | "queuePurchase"
  | "takeBackPurchase"
  | "queueShoppingAdd"
  | "queueRecordWrite"
  | "retryQueuedWrite"
  | "removeQueuedWrite"
  | "leftOnPhone"
  | "sendWaiting"
  | "forgetLostTaps"
  | "takeShare"
  | "readSharedPicture"
  | "readText"
  | "keepText"
  | "confirmDecision";

export type FakeNative = Omit<SidekickNativePlugin, MockedMethod> & {
  request: ReturnType<
    typeof vi.fn<(request: NativeRequest) => Promise<NativeResponse>>
  >;
  /** Every photo sent as a form, in order. */
  uploadJournalPhoto: ReturnType<
    typeof vi.fn<(options: PhotoUploadOptions) => Promise<NativeResponse>>
  >;
  pair: ReturnType<
    typeof vi.fn<(options: PairOptions) => Promise<PairingStatus>>
  >;
  status: ReturnType<typeof vi.fn<() => Promise<PairingStatus>>>;
  unpair: ReturnType<
    typeof vi.fn<
      () => Promise<{ serverRevoked: boolean; healthLeft?: boolean }>
    >
  >;
  widgetRefresh: ReturnType<typeof vi.fn<() => Promise<void>>>;
  setLocale: ReturnType<
    typeof vi.fn<(options: { tag: NativeLocale }) => Promise<void>>
  >;
  pushStatus: ReturnType<typeof vi.fn<() => Promise<PushStatus>>>;
  openNotificationSettings: ReturnType<typeof vi.fn<() => Promise<void>>>;
  requestNotificationPermission: ReturnType<typeof vi.fn<() => Promise<void>>>;
  openNtfyInstall: ReturnType<typeof vi.fn<() => Promise<void>>>;
  shareToClaude: ReturnType<
    typeof vi.fn<() => Promise<{ opened: "claude" | "list" }>>
  >;
  deviceStatus: ReturnType<typeof vi.fn<() => Promise<DeviceStatus>>>;
  sendTestPush: ReturnType<typeof vi.fn<() => Promise<TestPushResult>>>;
  /** Every request in order. */
  requests: NativeRequest[];
  /** Fires `pairingLost` as the native side does after a 401. */
  losePairing: () => void;
  queuePurchase: ReturnType<
    typeof vi.fn<
      (
        options: QueuePurchaseOptions,
      ) => Promise<{ queued: boolean; purchased?: boolean }>
    >
  >;
  /**
   * Takes an unsent purchase out of `outbox` (`takenBack`); one whose item is in `sending` (being sent, or tried) is
   * undone by queueing the opposite behind it (`undoQueued`): the fake keeps the one entry, showing the state it ends in.
   */
  takeBackPurchase: ReturnType<
    typeof vi.fn<
      (options: {
        itemId: string;
      }) => Promise<{ takenBack: boolean; undoQueued?: boolean }>
    >
  >;
  /** The ids of purchases the phone has already begun to send: taking one back queues its opposite instead. */
  sending: Set<string>;
  queueShoppingAdd: ReturnType<
    typeof vi.fn<
      (options: QueueShoppingAddOptions) => Promise<{ queued: boolean }>
    >
  >;
  queueRecordWrite: ReturnType<
    typeof vi.fn<
      (options: QueueRecordWriteOptions) => Promise<{ queued: boolean }>
    >
  >;
  /** The phone's outbox of record writes (new and edited Tasks, Projects, journal entries), by key. */
  records: Map<string, QueueRecordWriteOptions>;
  /** The phone's outbox of purchases, by item id. */
  outbox: Map<string, QueuePurchaseOptions>;
  /** The phone's outbox of added items, by the key of the add. */
  addOutbox: Map<string, QueueShoppingAddOptions>;
  /** The Task completions waiting in the phone's outbox (the widget's ticks too), by task id. */
  completions: Map<string, number>;
  /** The writes the phone gave up on (expired or refused), by key; `queueChanged` fires when a test adds one with `runOutbox`. */
  failedWrites: Map<string, FailedWrite>;
  retryQueuedWrite: ReturnType<
    typeof vi.fn<(options: { key: string }) => Promise<{ retried: boolean }>>
  >;
  removeQueuedWrite: ReturnType<
    typeof vi.fn<(options: { key: string }) => Promise<{ removed: boolean }>>
  >;
  /** Counts what the maps above hold, and `losses`. */
  leftOnPhone: ReturnType<typeof vi.fn<() => Promise<LeftOnPhone>>>;
  /** With `reach.server` everything that waits is sent, as `runOutbox` does; without it nothing is, and none is answered. */
  sendWaiting: ReturnType<
    typeof vi.fn<() => Promise<LeftOnPhone & { answered: boolean }>>
  >;
  forgetLostTaps: ReturnType<
    typeof vi.fn<(options: { seen: number }) => Promise<{ forgotten: boolean }>>
  >;
  /** Whether the phone's own run of the outbox reaches the server. True until a test says otherwise. */
  reach: { server: boolean };
  /** The ticks the server never took, and a queue that could not be read. */
  losses: { lostTaps: number; damaged: boolean };
  takeShare: ReturnType<
    typeof vi.fn<
      () => Promise<{ share?: SharedText; pictures?: SharedPictures }>
    >
  >;
  /** A picture's bytes; a small stand-in unless a test says otherwise. */
  readSharedPicture: ReturnType<
    typeof vi.fn<
      (options: { id: number; index: number }) => Promise<{ data: string }>
    >
  >;
  /** Pictures shared to the app, as `receiveShare`. */
  receivePictures: (pictures: SharedPictures) => void;
  /** What the page kept on the phone, by slot (the encrypted store): a slot is absent when nothing is kept in it. */
  texts: Map<KeptSlot, string>;
  readText: ReturnType<
    typeof vi.fn<(options: { slot: KeptSlot }) => Promise<{ text?: string }>>
  >;
  /** Every keep, in order; an empty text erases the slot, as on the phone. `keepText.mockResolvedValueOnce` fails one. */
  keepText: ReturnType<
    typeof vi.fn<
      (options: { slot: KeptSlot; text: string }) => Promise<{ kept: boolean }>
    >
  >;
  /**
   * The question the phone puts before a guarded decision (decision-confirm.ts). Answers yes unless a test says no with
   * `mockResolvedValueOnce({ confirmed: false, reason: "canceled" })`; every call is kept for `expect`.
   */
  confirmDecision: ReturnType<
    typeof vi.fn<(options: { reason: ConfirmReason }) => Promise<ConfirmResult>>
  >;
  /** Text shared to the app: waits for `takeShare`, and `shareReceived` fires when a listener is there (a running app). */
  receiveShare: (share: SharedText) => void;
  /** Ends a run of the outbox: `sent` (item ids, or the keys of adds and record writes) leave it, then `queueChanged` fires as the native sync does. */
  runOutbox: (sent?: string[]) => void;
};

export type FakePairing = {
  /** Paired at the start. Default true. */
  paired?: boolean;
  /** Answers `pair`; a thrown error carries the closed code as the plugin's rejections do. */
  pair?: (options: PairOptions) => PairingStatus | Promise<PairingStatus>;
  /** What `deviceStatus` reports as `pushEnabled`; left out (unknown) by default, as for an older server. */
  pushEnabled?: boolean;
};

/**
 * A rejection as Capacitor delivers a native one: an Error with a closed `code`. A connection failure of `request`
 * also carries, in `data`, the pairing `generation` the request began under.
 */
export function nativeError(code: string, generation?: number): Error {
  return Object.assign(
    new Error(code),
    { code },
    generation === undefined ? {} : { data: { generation } },
  );
}

/**
 * A SidekickNative plugin that answers `request` from `handler` (a thrown error is "no answer came") and keeps a small
 * pairing state: `status` reports it, `pair` sets it, `unpair` clears it, `losePairing` fires `pairingLost`.
 */
export function fakeNative(
  handler: (request: NativeRequest) => NativeResponse | Promise<NativeResponse>,
  pairing: FakePairing = {},
): FakeNative {
  const requests: NativeRequest[] = [];
  const listeners = new Set<() => void>();
  const queueListeners = new Set<() => void>();
  const shareListeners = new Set<() => void>();
  let sharedText: SharedText | undefined;
  const outbox = new Map<string, QueuePurchaseOptions>();
  const addOutbox = new Map<string, QueueShoppingAddOptions>();
  const records = new Map<string, QueueRecordWriteOptions>();
  let state: PairingStatus =
    pairing.paired === false
      ? { paired: false }
      : { paired: true, serverHost: "sidekick.example" };

  const request = vi.fn(async (req: NativeRequest) => {
    requests.push(req);
    await Promise.resolve();
    return handler(req);
  });
  const pair = vi.fn(async (options: PairOptions) => {
    await Promise.resolve();
    state = pairing.pair
      ? await pairing.pair(options)
      : { paired: true, serverHost: new URL(options.serverUrl).hostname };
    return state;
  });
  const status = vi.fn(() => Promise.resolve(state));
  const unpair = vi.fn(() => {
    state = { paired: false };
    return Promise.resolve({ serverRevoked: true });
  });

  // A phone with ntfy installed and push working, so the push note is not drawn unless a test asks for it.
  const pushStatus = vi.fn<() => Promise<PushStatus>>(() =>
    Promise.resolve({
      distributor: true,
      registered: true,
      permission: "granted",
    }),
  );
  // The phone of the settings: named, paired a week ago, its credential good for another week.
  const deviceStatus = vi.fn<() => Promise<DeviceStatus>>(() =>
    Promise.resolve(
      state.paired
        ? {
            paired: true,
            name: "Samsung",
            pairedAt: "2026-11-01T09:00:00Z",
            expiresAt: "2026-11-15T09:00:00Z",
            ...(pairing.pushEnabled === undefined
              ? {}
              : { pushEnabled: pairing.pushEnabled }),
          }
        : { paired: false },
    ),
  );
  const sendTestPush = vi.fn<() => Promise<TestPushResult>>(() =>
    Promise.resolve({ outcome: "queued" }),
  );
  const openNotificationSettings = vi.fn(() => Promise.resolve());
  const requestNotificationPermission = vi.fn(() => Promise.resolve());
  const openNtfyInstall = vi.fn(() => Promise.resolve());
  const shareToClaude = vi.fn<() => Promise<{ opened: "claude" | "list" }>>(
    () => Promise.resolve({ opened: "claude" }),
  );
  const widgetRefresh = vi.fn(() => Promise.resolve());
  const setLocale = vi.fn<(options: { tag: NativeLocale }) => Promise<void>>(
    () => Promise.resolve(),
  );

  const queuePurchase = vi.fn((options: QueuePurchaseOptions) => {
    const kept = outbox.get(options.itemId) ?? options;
    outbox.set(options.itemId, kept);
    return Promise.resolve({ queued: true, purchased: kept.purchased });
  });

  const sending = new Set<string>();
  const takeBackPurchase = vi.fn((options: { itemId: string }) => {
    const entry = outbox.get(options.itemId);
    if (entry && sending.has(options.itemId)) {
      outbox.set(options.itemId, { ...entry, purchased: !entry.purchased });
      return Promise.resolve({ takenBack: false, undoQueued: true });
    }
    return Promise.resolve({ takenBack: outbox.delete(options.itemId) });
  });

  // The same add queued again (same key) is the same add.
  const queueShoppingAdd = vi.fn((options: QueueShoppingAddOptions) => {
    if (!addOutbox.has(options.idempotencyKey))
      addOutbox.set(options.idempotencyKey, options);
    return Promise.resolve({ queued: true });
  });

  // The same write queued again (same key) is the same write.
  const queueRecordWrite = vi.fn((options: QueueRecordWriteOptions) => {
    if (!records.has(options.idempotencyKey))
      records.set(options.idempotencyKey, options);
    return Promise.resolve({ queued: true });
  });

  const completions = new Map<string, number>();
  const failedWrites = new Map<string, FailedWrite>();
  const retryQueuedWrite = vi.fn((options: { key: string }) =>
    Promise.resolve({ retried: failedWrites.delete(options.key) }),
  );
  const removeQueuedWrite = vi.fn((options: { key: string }) =>
    Promise.resolve({ removed: failedWrites.delete(options.key) }),
  );

  const losses = { lostTaps: 0, damaged: false };
  const reach = { server: true };
  const countOf = (kinds: [LeftKind, number][]) => {
    const counts: Partial<Record<LeftKind, number>> = {};
    for (const [kind, count] of kinds)
      if (count > 0) counts[kind] = (counts[kind] ?? 0) + count;
    return counts;
  };
  const left = (): LeftOnPhone => ({
    waiting: countOf([
      ["task", completions.size],
      ["purchase", outbox.size],
      ...[...addOutbox.values()].map((entry): [LeftKind, number] => [
        "add",
        entry.body.items.length,
      ]),
      ...[...records.values()].map((entry): [LeftKind, number] => [
        entry.kind,
        1,
      ]),
    ]),
    failed: countOf([...failedWrites.values()].map((entry) => [entry.kind, 1])),
    ...losses,
  });
  const leftOnPhone = vi.fn(() => Promise.resolve(left()));
  const runQueue = () => {
    for (const listener of queueListeners) listener();
  };
  const sendWaiting = vi.fn(() => {
    if (reach.server)
      for (const queue of [completions, outbox, addOutbox, records])
        queue.clear();
    runQueue();
    return Promise.resolve({ ...left(), answered: reach.server });
  });
  const forgetLostTaps = vi.fn(({ seen }: { seen: number }) => {
    losses.lostTaps = Math.max(0, losses.lostTaps - seen);
    return Promise.resolve({ forgotten: true });
  });

  // Cleared as it is taken, as the plugin does.
  let sharedPictures: SharedPictures | undefined;
  const takeShare = vi.fn(() => {
    const share = sharedText;
    const pictures = sharedPictures;
    sharedText = undefined;
    sharedPictures = undefined;
    return Promise.resolve(share ? { share } : pictures ? { pictures } : {});
  });
  const readSharedPicture = vi.fn((options: { id: number; index: number }) =>
    Promise.resolve({ data: btoa(`picture ${options.index}`) }),
  );

  const texts = new Map<KeptSlot, string>();
  const readText = vi.fn((options: { slot: KeptSlot }) => {
    const text = texts.get(options.slot);
    return Promise.resolve(text === undefined ? {} : { text });
  });
  const keepText = vi.fn((options: { slot: KeptSlot; text: string }) => {
    if (options.text === "") texts.delete(options.slot);
    else texts.set(options.slot, options.text);
    return Promise.resolve({ kept: true });
  });

  const confirmDecision = vi.fn<
    (options: { reason: ConfirmReason }) => Promise<ConfirmResult>
  >(() => Promise.resolve({ confirmed: true }));

  const uploadJournalPhoto = vi.fn<
    (options: PhotoUploadOptions) => Promise<NativeResponse>
  >(() => Promise.resolve({ status: 200, body: {} }));

  return {
    request,
    uploadJournalPhoto,
    confirmDecision,
    leftOnPhone,
    sendWaiting,
    forgetLostTaps,
    reach,
    losses,
    takeShare,
    readSharedPicture,
    receivePictures: (pictures) => {
      sharedPictures = pictures;
      for (const listener of shareListeners) listener();
    },
    texts,
    readText,
    keepText,
    receiveShare: (share) => {
      sharedText = share;
      for (const listener of shareListeners) listener();
    },
    queuePurchase,
    takeBackPurchase,
    failedWrites,
    completions,
    retryQueuedWrite,
    removeQueuedWrite,
    queueShoppingAdd,
    queueRecordWrite,
    records,
    queuedWrites: () =>
      Promise.resolve({
        purchases: [...outbox.values()].map((entry) => ({
          itemId: entry.itemId,
          purchased: entry.purchased,
        })),
        adds: [...addOutbox.values()].map((entry, index) => ({
          listId: entry.listId,
          key: entry.idempotencyKey,
          queuedAt: Date.UTC(2026, 10, 11, 12, 0, index),
          items: entry.body.items,
          mergeDuplicates: entry.body.merge_duplicates === true,
        })),
        failed: [...failedWrites.values()],
        completions: [...completions].map(([taskId, queuedAt]) => ({
          taskId,
          queuedAt,
        })),
        records: [...records.values()].map((entry, index) => ({
          key: entry.idempotencyKey,
          kind: entry.kind,
          ...(entry.subjectId ? { subjectId: entry.subjectId } : {}),
          queuedAt: Date.UTC(2026, 10, 11, 13, 0, index),
          body: entry.body,
        })),
      }),
    outbox,
    sending,
    addOutbox,
    runOutbox: (
      sent = [...outbox.keys(), ...addOutbox.keys(), ...records.keys()],
    ) => {
      for (const id of sent) {
        outbox.delete(id);
        sending.delete(id);
        addOutbox.delete(id);
        records.delete(id);
      }
      runQueue();
    },
    pair,
    status,
    unpair,
    widgetRefresh,
    setLocale,
    pushStatus,
    openNotificationSettings,
    requestNotificationPermission,
    openNtfyInstall,
    shareToClaude,
    deviceStatus,
    sendTestPush,
    addListener: (event, listener) => {
      const set =
        event === "queueChanged"
          ? queueListeners
          : event === "shareReceived"
            ? shareListeners
            : listeners;
      set.add(listener);
      return Promise.resolve({
        remove: () => {
          set.delete(listener);
          return Promise.resolve();
        },
      });
    },
    requests,
    losePairing: () => {
      state = { paired: false };
      texts.clear();
      for (const listener of listeners) listener();
    },
  };
}

export const ok = (body: unknown): NativeResponse => ({ status: 200, body });

const GATEWAY_PATH = "/companion/v1/tools/";

/**
 * Whether a request changes something. A route is a write unless it is a GET; a call through the device tool gateway
 * is a POST either way, so it is a write by the name of its tool (`isGatewayWrite`), not by whether it carries a key.
 */
export const isWrite = (request: NativeRequest): boolean =>
  request.path.startsWith(GATEWAY_PATH)
    ? isGatewayWrite(request.path.slice(GATEWAY_PATH.length))
    : request.method !== "GET";

/** The requests that change something, in order. */
export const writesOf = (requests: readonly NativeRequest[]): NativeRequest[] =>
  requests.filter(isWrite);
