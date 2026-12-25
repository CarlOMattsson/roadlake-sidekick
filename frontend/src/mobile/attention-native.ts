/**
 * The Capacitor plugin `SidekickAttention`: which apps and channels interrupt, counted on the phone (ADR-017, shadow
 * mode). The Kotlin side is android/app/src/main/kotlin/com/roadlake/sidekick/interruptions/ over the `:attention`
 * module.
 *
 * Contract:
 * - Nothing here touches the network, and nothing removes, snoozes or changes a notification.
 * - No notification text, title or sender ever crosses the bridge, nor a package name or a channel id: a source is its
 *   opaque `id`, the app's name and the channel's name. These stay on the phone: never log them and never put them in a
 *   request.
 * - `interruptions` counts sounds and vibrations Android reported; `received` counts notifications, updates once.
 *   `protected` (calls, alarms, codes, banks, security, ongoing) has no app and is in neither of the other two.
 */
import { registerPlugin } from "@capacitor/core";

/**
 * `access_missing`: notification access was never given. `access_revoked`: it was, and has been taken back.
 * `paused`: the owner stopped the collecting in the app. `connecting`: allowed, Android has not bound the listener yet.
 */
export type AttentionStatus =
  "access_missing" | "access_revoked" | "paused" | "connecting" | "collecting";

export type AttentionGapReason =
  "restart" | "disconnected" | "access_off" | "paused";

/** Time in which notifications may have passed uncounted (epoch millis); no `to` while it lasts. */
export type AttentionGap = {
  from: number;
  to?: number;
  reason: AttentionGapReason;
};

/** A suggestion only; nothing is changed by it. All but `could_collect` say why a source is best left alone. */
export type AttentionAdvice =
  | "could_collect"
  | "conversation"
  | "time_bound"
  | "carries_codes"
  | "rare"
  | "often_opened";

export type AttentionTotals = {
  received: number;
  interruptions: number;
  protected: number;
};

export type AttentionSource = {
  id: string;
  /** The app's name, or "Okänd app"/"Unknown app" when the phone cannot read it. */
  app: string;
  /**
   * Absent on the one row an app has for what is counted without a channel: its conversations, whose channel often
   * names a person, its group summaries and what came without one.
   */
  channel?: string;
  /** The row holds conversations. It never has a channel. */
  conversation: boolean;
  today: AttentionTotals;
  week: AttentionTotals;
  /** How often the owner tapped one this week. */
  opened: number;
  advice: AttentionAdvice;
};

/** The most sources the phone reports; `today` and `week` count every source, also those left out. */
export const REPORTED_SOURCES = 40;

export type AttentionOverview = {
  /** False before Android 10 and in a browser: then there is nothing else to show. */
  supported: boolean;
  status: AttentionStatus;
  /** When counting began; absent before that. */
  since?: number;
  today: AttentionTotals;
  /** Today and the six days before it. */
  week: AttentionTotals;
  /** At most `REPORTED_SOURCES`, the sources where a change would help most first. */
  sources: AttentionSource[];
  /** The gaps of the past week, oldest first. */
  gaps: AttentionGap[];
  /** The local store is full: something was not counted. */
  full: boolean;
  /** The counts cannot be read or written right now. */
  storeProblem: boolean;
};

export interface SidekickAttentionPlugin {
  overview(): Promise<AttentionOverview>;
  /** Stops collecting without taking back Android's access; `start` resumes. Both survive a restart. */
  stop(): Promise<void>;
  start(): Promise<void>;
  /** Removes all counts and their key. */
  deleteAll(): Promise<{ deleted: boolean }>;
  /** Android's screen where notification access is given and taken back. */
  openAccessSettings(): Promise<{ opened: boolean }>;
  /** The app's info page, where "Allow restricted settings" is for an app installed outside a store. */
  openAppInfo(): Promise<{ opened: boolean }>;
  /** Android's settings for the source's channel, or for its app when it has no channel. */
  openSourceSettings(options: { id: string }): Promise<{ opened: boolean }>;
  /** A plain notification of Sidekick's own, to see whether it reaches the watch. `sent` false: not allowed. */
  sendTestNotification(): Promise<{ sent: boolean }>;
}

const NONE: AttentionTotals = { received: 0, interruptions: 0, protected: 0 };

/** A browser has no notification access: the stand-in says so and does nothing. */
function webStandIn(): SidekickAttentionPlugin {
  const nothing = () => Promise.resolve({ opened: false });
  return {
    overview: () =>
      Promise.resolve({
        supported: false,
        status: "access_missing",
        today: NONE,
        week: NONE,
        sources: [],
        gaps: [],
        full: false,
        storeProblem: false,
      }),
    stop: () => Promise.resolve(),
    start: () => Promise.resolve(),
    deleteAll: () => Promise.resolve({ deleted: true }),
    openAccessSettings: nothing,
    openAppInfo: nothing,
    openSourceSettings: nothing,
    sendTestNotification: () => Promise.resolve({ sent: false }),
  };
}

export const SidekickAttention = registerPlugin<SidekickAttentionPlugin>(
  "SidekickAttention",
  { web: webStandIn },
);
