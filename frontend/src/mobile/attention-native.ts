/**
 * The Capacitor plugin `SidekickAttention`: which apps and channels interrupt, counted on the phone (ADR-017, shadow
 * mode), and what the owner does about them. The Kotlin side is
 * android/app/src/main/kotlin/com/roadlake/sidekick/interruptions/ over the `:attention` module.
 *
 * Contract:
 * - Nothing here touches the network, and nothing removes, snoozes or changes a notification. A rule only says what
 *   Sidekick suggests (`pass`: not this), collects for the digest (`digest`) and reads and counts by app (`protect`:
 *   neither).
 * - Nothing of a notification's text is kept until the owner has said yes (`setHistory`), and `digest()` and
 *   `collectedEntry()` alone hand it to the page. No package name or channel id crosses the bridge: a source is its opaque
 *   `id`, the app's name and opaque `appId`, and the channel's name. All of it stays on the phone: never log it and never
 *   put it in a request. The one way out is the task form (notice-task.ts): what the owner leaves in it and saves becomes
 *   an ordinary task. The ids of apps, rules and entries hold for as long as the page is open.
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

/**
 * `pass`: comes as usual, and is not suggested for silencing. `digest`: comes as usual, and is in the digest too while
 * the history is on. `protect`: neither read nor counted by app.
 */
export type AttentionRuleOutcome = "pass" | "digest" | "protect";

export type AttentionSource = {
  id: string;
  appId: string;
  /**
   * The app's name, or "Okänd app"/"Unknown app" when the phone cannot read it. A second app of the same name is
   * "Name (2)", here and wherever else an app is named, for as long as the page is open.
   */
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
  /** The outcome of the owner's rule that covers it now; none while the rules are paused, except `protect`. */
  rule?: AttentionRuleOutcome;
  /** When the owner last opened its settings in Android from here (epoch millis). */
  openedAt?: number;
  /** A rule can be for its channel alone. False for what is counted without a channel. */
  ownChannel: boolean;
  /** How many of the app's channels the phone knows; without one only a protecting rule can be for the whole app. */
  appChannels: number;
};

/** What a rule is about: a channel by its name (none: it has no name), or with `whole` an app. */
export type AttentionTarget = { app: string; channel?: string; whole: boolean };

export type AttentionRule = AttentionTarget & {
  id: string;
  outcome: AttentionRuleOutcome;
};

/** One change: no `outcome` for a rule that was removed, no `before` for a new one. */
export type AttentionRuleChange = AttentionTarget & {
  at: number;
  outcome?: AttentionRuleOutcome;
  before?: AttentionRuleOutcome;
};

export type AttentionRules = {
  /** They cannot be read right now: `items` is then empty and says nothing. */
  problem: boolean;
  /** Every rule but the protecting ones is off. */
  paused: boolean;
  items: AttentionRule[];
  /** The latest changes, the newest first: that is the one `undoRule` takes back. */
  changes: AttentionRuleChange[];
};

/** Settings opened in Android from here. What was changed there the phone does not know. */
export type AttentionOpened = AttentionTarget & { id: string; at: number };

export type AttentionAmount = { received: number; interruptions: number };

/** Why a preview says less than what would have happened (`PreviewLimit` in the `:attention` module). */
export type AttentionPreviewLimit =
  | "conversations_not_kept"
  | "channel_not_kept"
  | "protected_not_per_app"
  | "shorter_than_a_week"
  | "coverage_gaps"
  | "counts_full";

/** What a rule would have covered in the past seven days, as far as the counts tell. */
export type AttentionPreview = {
  /** What `confirmRule` takes: exactly the rule shown here. */
  id: string;
  /** The owner has this very rule already. */
  current: boolean;
  /** The outcome of the rule for the same target that this one would replace. */
  replaces?: AttentionRuleOutcome;
  applied: AttentionAmount;
  /** Others from the app that the rule does not cover. */
  leftAlone: AttentionAmount;
  /** Those of which the counts cannot tell. */
  unknown: AttentionAmount;
  /** The app is on the protected list that comes with Sidekick: no rule changes that. */
  protectedApp: boolean;
  limits: AttentionPreviewLimit[];
  /** For the whole app: the channels it covers. `count` holds those without a name too. */
  channels?: { names: string[]; count: number };
};

/** The history with text and the digest made from it. Nothing here holds a word of a notification. */
export type AttentionDigest = {
  /** `off`: no yes from the owner, and nothing is kept. `unavailable`: on, but it cannot be read right now. */
  state: "off" | "on" | "unavailable";
  /** The two times of the digest, in minutes after midnight, the earlier first. */
  first: number;
  second: number;
  /** When the next one may come (epoch millis); absent while the history is off. */
  nextAt?: number;
  lastAt?: number;
  /** Collected since the last digest. */
  waiting: number;
  /** Android lets Sidekick show the digest's notification. */
  allowed: boolean;
  full: boolean;
  storeProblem: boolean;
  /**
   * The rules could never be read again and are gone, with what they protected, and the history was turned off. True until
   * `rulesLostSeen` or the owner's next yes.
   */
  rulesLost: boolean;
};

/** One collected notification. */
export type AttentionCollectedItem = {
  id: string;
  at: number;
  title?: string;
  lines: string[];
  /** Not in a digest yet. */
  waiting: boolean;
  /** The owner saved a task from this text. */
  taskMade: boolean;
  /** A fingerprint of the words as read, for `noteTaskMade`. Kept in memory alone; never log it. */
  revision: string;
};

/** What was collected from one app and channel, the newest first. */
export type AttentionCollectedGroup = {
  app: string;
  channel?: string;
  items: AttentionCollectedItem[];
};

/** `readable` false: it cannot be read right now, and `groups` says nothing. */
export type AttentionCollected = {
  readable: boolean;
  groups: AttentionCollectedGroup[];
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
  rules: AttentionRules;
  /** The latest first. */
  opened: AttentionOpened[];
  /** The list of opened settings cannot be read right now. */
  openedProblem: boolean;
  digest: AttentionDigest;
};

/** `false` when the phone could not do it: then nothing has changed. */
export type AttentionDone = { done: boolean };

export interface SidekickAttentionPlugin {
  overview(): Promise<AttentionOverview>;
  /** Stops collecting without taking back Android's access; `start` resumes. Both survive a restart. */
  stop(): Promise<void>;
  start(): Promise<void>;
  /** Removes all counts, what the history holds and their keys. The rules and the list of opened settings stay. */
  deleteAll(): Promise<{ deleted: boolean }>;
  /**
   * The same, and the rules, their history and the list of opened settings. The history is off afterwards: without the
   * protecting rules it would keep what they kept out.
   */
  deleteEverything(): Promise<{ deleted: boolean }>;
  /** The owner's yes to keeping text on the phone. Turning it off deletes what was kept. */
  setHistory(options: { on: boolean }): Promise<AttentionDone>;
  /** Deletes what was kept; the history stays on. */
  deleteHistory(): Promise<AttentionDone>;
  setDigestTimes(options: {
    first: number;
    second: number;
  }): Promise<AttentionDone>;
  /** The owner has read that the rules were lost. */
  rulesLostSeen(): Promise<AttentionDone>;
  /** Keeps the app's picture out of Android's recent apps while collected text shows; from Android 13. */
  hideFromRecents(options: { on: boolean }): Promise<void>;
  /** What was collected, with its text, for the screen alone. */
  digest(): Promise<AttentionCollected>;
  /** One of them read again, to make a task of it: no group once it is gone. Reading changes nothing. */
  collectedEntry(options: { id: string }): Promise<AttentionCollected>;
  /**
   * The owner saved a task from it, as read at `revision`: `digest()` says so, unless the text has changed since. The
   * entry and the original stay.
   */
  noteTaskMade(options: {
    id: string;
    revision: string;
  }): Promise<AttentionDone>;
  /** Opens the app a collected notification came from. */
  openCollected(options: { id: string }): Promise<{ opened: boolean }>;
  /** Android's screen where notification access is given and taken back. */
  openAccessSettings(): Promise<{ opened: boolean }>;
  /** The app's info page, where "Allow restricted settings" is for an app installed outside a store. */
  openAppInfo(): Promise<{ opened: boolean }>;
  /**
   * Android's settings for the source's channel, or for its app when it has no channel. What was opened is put in
   * `opened`; `entry` is its id there, absent when it could not be written down.
   */
  openSourceSettings(options: {
    id: string;
  }): Promise<{ opened: boolean; entry?: string }>;
  /** The same settings again, by the id in `opened`. */
  openAgain(options: { id: string }): Promise<{ opened: boolean }>;
  /** Takes an entry out of `opened`. It changes nothing in Android. */
  forgetOpened(options: { id: string }): Promise<AttentionDone>;
  /** Tries a rule on the past week, for the source's channel or its `whole` app. It changes nothing. */
  previewRule(options: {
    source: string;
    whole: boolean;
    outcome: AttentionRuleOutcome;
  }): Promise<{ available: false } | ({ available: true } & AttentionPreview)>;
  confirmRule(options: { id: string }): Promise<AttentionDone>;
  /** Takes the id of a rule in `rules.items` or of a preview that is `current`. */
  removeRule(options: { id: string }): Promise<AttentionDone>;
  /** Takes back the latest change of a rule. */
  undoRule(): Promise<AttentionDone>;
  pauseRules(options: { paused: boolean }): Promise<AttentionDone>;
  /** Removes the rules, their history, the list of opened settings and their keys. The counts stay. */
  deleteRules(): Promise<AttentionDone>;
  /** A plain notification of Sidekick's own, to see whether it reaches the watch. `sent` false: not allowed. */
  sendTestNotification(): Promise<{ sent: boolean }>;
}

const OFF: AttentionDigest = {
  state: "off",
  first: 12 * 60,
  second: 17 * 60 + 30,
  waiting: 0,
  allowed: false,
  full: false,
  storeProblem: false,
  rulesLost: false,
};

const NONE: AttentionTotals = { received: 0, interruptions: 0, protected: 0 };

/** A browser has no notification access: the stand-in says so and does nothing. */
function webStandIn(): SidekickAttentionPlugin {
  const nothing = () => Promise.resolve({ opened: false });
  const undone = () => Promise.resolve({ done: false });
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
        rules: { problem: false, paused: false, items: [], changes: [] },
        opened: [],
        openedProblem: false,
        digest: OFF,
      }),
    stop: () => Promise.resolve(),
    start: () => Promise.resolve(),
    deleteAll: () => Promise.resolve({ deleted: true }),
    deleteEverything: () => Promise.resolve({ deleted: true }),
    setHistory: undone,
    deleteHistory: undone,
    setDigestTimes: undone,
    rulesLostSeen: undone,
    hideFromRecents: () => Promise.resolve(),
    digest: () => Promise.resolve({ readable: true, groups: [] }),
    collectedEntry: () => Promise.resolve({ readable: true, groups: [] }),
    noteTaskMade: undone,
    openCollected: nothing,
    openAccessSettings: nothing,
    openAppInfo: nothing,
    openSourceSettings: nothing,
    openAgain: nothing,
    forgetOpened: undone,
    previewRule: () => Promise.resolve({ available: false }),
    confirmRule: undone,
    removeRule: undone,
    undoRule: undone,
    pauseRules: undone,
    deleteRules: undone,
    sendTestNotification: () => Promise.resolve({ sent: false }),
  };
}

export const SidekickAttention = registerPlugin<SidekickAttentionPlugin>(
  "SidekickAttention",
  { web: webStandIn },
);
