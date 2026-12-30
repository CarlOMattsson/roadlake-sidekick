import type { AppLocale } from "@/features/mcp-apps/app-locale";
import type {
  AttentionAmount,
  AttentionPreviewLimit,
  AttentionRuleOutcome,
  AttentionTarget,
} from "./attention-native";

/**
 * The texts about what the owner can do on the interruptions screen: the next thing to silence, the rules, and the way
 * back to what was opened in Android. Swedish is the default. A rule changes no notification, so no text here says that
 * one is silenced or held by Sidekick; they change when that does.
 */
export type AttentionGuideLabels = {
  startHere: string;
  /** Always the seven days, whichever period the figures show. */
  nextWhy: (
    channel: string | undefined,
    interruptions: number,
    opened: number,
  ) => string;
  changeInAndroid: string;
  changeInAndroidFor: (name: string) => string;
  otherChoices: string;
  otherChoicesFor: (name: string) => string;
  nothingLeft: string;
  /** After Android's setting was opened: where the way back is, and the way out when nothing was changed. */
  openedNote: (name: string) => string;
  openedNotKept: string;
  changedNothing: string;
  /** An app's or a channel's line in the list. */
  openedOn: (day: string) => string;

  /** An app and its channel, or the app alone. */
  target: (target: AttentionTarget) => string;
  /** The same for a rule, where a whole app says so. */
  ruleTarget: (target: AttentionTarget) => string;

  sidekickHeading: string;
  ruleMeaning: string;
  scopeLabel: string;
  scopeChannel: string;
  scopeApp: string;
  scopeAppOnly: string;
  /** What a rule is called as a choice, what it does, and how it reads once it is there. */
  outcomes: Record<
    AttentionRuleOutcome,
    { name: string; help: string; state: string }
  >;
  inForce: string;
  previewHeading: string;
  previewApplied: (amount: AttentionAmount) => string;
  previewOthers: (amount: AttentionAmount) => string;
  previewUnknown: (amount: AttentionAmount) => string;
  previewLimits: Partial<Record<AttentionPreviewLimit, string>>;
  previewChannels: (names: readonly string[], count: number) => string;
  /** Whether a rule for the whole app reaches a channel that comes later. */
  laterChannels: Record<AttentionRuleOutcome, string>;
  protectKeepsCounts: string;
  replaces: (state: string) => string;
  whilePaused: string;
  saveRule: string;
  removeRule: string;
  alreadyThere: string;
  shippedProtection: string;
  previewFailed: string;
  ruleSaved: string;
  ruleRemoved: string;
  ruleUndone: string;
  undo: string;

  rulesSummary: (count: number, paused: boolean) => string;
  pauseRules: string;
  pauseMeaning: string;
  remove: string;
  removeRuleFor: (name: string) => string;
  changesHeading: string;
  /** What one change did: a new outcome, instead of another, or none any more. */
  change: (after: string | undefined, before: string | undefined) => string;
  undoLatest: string;
  rulesUnread: string;
  /** The rules can never be read again and are gone. */
  rulesLost: string;
  rulesLostSeen: string;
  openedSummary: (count: number) => string;
  openedHelp: string;
  openAgain: string;
  forgetFor: (name: string) => string;
  openedUnread: string;

  /** What stays when the counts are deleted; undefined when there is nothing. */
  deleteKeepsRules: (rules: number, opened: number) => string | undefined;
  deleteRules: string;
  deleteRulesQuestion: (rules: number, opened: number) => string;
  deleteRulesProtected: string;
  deleteRulesKeepsCounts: string;
  rulesDeleted: string;
  /** The counts, the rules and the list in one go. */
  deleteEverything: string;
  deleteEverythingQuestion: string;
  everythingDeleted: string;
};

const nb = "\u00a0";

const svAmount = ({ received, interruptions }: AttentionAmount) =>
  `${received}${nb}${received === 1 ? "avisering" : "aviseringar"} och ${interruptions}${nb}avbrott`;
const svRules = (count: number) =>
  `${count} ${count === 1 ? "regel" : "regler"}`;
const svTarget = ({ app, channel, whole }: AttentionTarget) =>
  whole ? app : `${app}, ${channel ?? "kanal utan namn"}`;
const svList = "listan Öppnat i Android";

const sv: AttentionGuideLabels = {
  startHere: "Börja här",
  nextWhy: (channel, interruptions, opened) =>
    `${channel ? `${channel}: ` : ""}${interruptions}${nb}avbrott på 7${nb}dagar, ${opened === 0 ? "ingen öppnad" : opened === 1 ? `1${nb}öppnad` : `${opened}${nb}öppnade`}.`,
  changeInAndroid: "Ändra i Android",
  changeInAndroidFor: (name) => `Ändra i Android: ${name}`,
  otherChoices: "Andra val",
  otherChoicesFor: (name) => `Andra val: ${name}`,
  nothingLeft: "Inget mer att tysta just nu.",
  openedNote: (name) => `${name} finns nu i ${svList}.`,
  openedNotKept: `Det gick inte att spara i ${svList}.`,
  changedNothing: "Jag ändrade inget",
  openedOn: (day) => `Öppnad i Android ${day}`,

  target: svTarget,
  ruleTarget: (target) =>
    target.whole ? `${target.app}, hela appen` : svTarget(target),

  sidekickHeading: "I Sidekick",
  ruleMeaning:
    "En regel ändrar ingen avisering. Den styr bara vad Sidekick själv gör.",
  scopeLabel: "Regeln gäller",
  scopeChannel: "Kanalen",
  scopeApp: "Hela appen",
  scopeAppOnly: "Regeln gäller hela appen.",
  outcomes: {
    pass: {
      name: "Släpp alltid fram",
      help: "Sidekick slutar föreslå att de tystas.",
      state: "Släpps alltid fram",
    },
    digest: {
      name: "Samla",
      help: "De kommer som vanligt, och dessutom i din sammanfattning två gånger om dagen.",
      state: "Samlas",
    },
    protect: {
      name: "Skydda",
      help: "Sidekick läser inte texten och räknar dem bara i antalet utan app.",
      state: "Skyddad av dig",
    },
  },
  inForce: "Gäller nu",
  previewHeading: "De senaste 7 dagarna",
  previewApplied: (amount) =>
    amount.received + amount.interruptions === 0
      ? "Regeln hade inte gällt något."
      : `Regeln hade gällt ${svAmount(amount)}.`,
  previewOthers: (amount) =>
    `${svAmount(amount)} från appen hade inte berörts.`,
  previewUnknown: (amount) =>
    `Om ${svAmount(amount)} går det inte att säga, för de räknades utan kanal.`,
  previewLimits: {
    shorter_than_a_week: "Räkningen har inte pågått i 7 dagar än.",
    coverage_gaps: "En del av tiden räknades inget.",
    counts_full: "Lagret var fullt, så en del räknades inte.",
    protected_not_per_app: "Det som var skyddat är inte med.",
  },
  previewChannels: (names, count) => {
    const unnamed = count - names.length;
    const parts = [...names, ...(unnamed > 0 ? [`${unnamed} utan namn`] : [])];
    return `${count === 1 ? "Kanal" : "Kanaler"}: ${parts.join(", ")}.`;
  },
  laterChannels: {
    pass: "Kanaler som appen får senare ingår inte.",
    digest: "Kanaler som appen får senare ingår inte.",
    protect: "Kanaler som appen får senare skyddas också.",
  },
  protectKeepsCounts: "Det som redan har räknats finns kvar i siffrorna.",
  replaces: (state) => `Den ersätter din regel: ${state}.`,
  whilePaused: "Dina regler är pausade. Den här gäller när du slår på dem.",
  saveRule: "Spara regeln",
  removeRule: "Ta bort regeln",
  alreadyThere: "Den regeln har du redan.",
  shippedProtection: "Appen är redan skyddad av Sidekick.",
  previewFailed: "Regeln kunde inte provas.",
  ruleSaved: "Regeln är sparad.",
  ruleRemoved: "Regeln är borttagen.",
  ruleUndone: "Ändringen är ångrad.",
  undo: "Ångra",

  rulesSummary: (count, paused) =>
    `Dina regler (${count})${paused ? ", pausade" : ""}`,
  pauseRules: "Pausa alla regler",
  pauseMeaning: "Det du har skyddat är skyddat också under en paus.",
  remove: "Ta bort",
  removeRuleFor: (name) => `Ta bort regeln: ${name}`,
  changesHeading: "Senaste ändringarna",
  change: (after, before) =>
    after === undefined
      ? "Regeln togs bort"
      : before === undefined || before === after
        ? after
        : `${after}, förut: ${before}`,
  undoLatest: "Ångra den senaste",
  rulesUnread:
    "Dina regler kan inte läsas just nu. Tills vidare räknas allt som skyddat.",
  rulesLost:
    "Dina regler gick förlorade. Skydda på nytt det du hade skyddat, för nu läses och räknas det som allt annat. Samlingen är av tills du slår på den.",
  rulesLostSeen: "Jag har sett det",
  openedSummary: (count) => `Öppnat i Android (${count})`,
  openedHelp:
    "Här hittar du tillbaka. Sidekick ser inte vad du ändrade i Android.",
  openAgain: "Ändra",
  forgetFor: (name) => `Ta bort ur listan: ${name}`,
  openedUnread: "Listan Öppnat i Android kan inte läsas just nu.",

  deleteKeepsRules: (rules, opened) =>
    rules === 0 && opened === 0
      ? undefined
      : rules === 0
        ? "Listan Öppnat i Android finns kvar."
        : `${rules === 1 ? "Din regel" : `Dina ${svRules(rules)}`}${opened > 0 ? ` och ${svList}` : ""} finns kvar.`,
  deleteRules: "Radera regler och lista",
  deleteRulesQuestion: (rules, opened) =>
    `${[
      ...(rules > 0 ? [svRules(rules)] : []),
      "reglernas historik",
      ...(opened > 0 ? [svList] : []),
    ]
      .join(", ")
      .replace(/, ([^,]*)$/, " och $1")
      .replace(/^./, (first) =>
        first.toUpperCase(),
      )} raderas. Det går inte att ångra.`,
  deleteRulesProtected:
    "Det du har skyddat läses och räknas sedan som allt annat.",
  deleteRulesKeepsCounts:
    "Siffrorna finns kvar, och i Android ändras ingenting.",
  rulesDeleted: "Reglerna och listan är raderade.",
  deleteEverything: "Radera allt",
  deleteEverythingQuestion:
    "Alla antal, luckor, regler, reglernas historik och listan Öppnat i Android raderas. Det går inte att ångra.",
  everythingDeleted: "Allt är raderat.",
};

const enAmount = ({ received, interruptions }: AttentionAmount) =>
  `${received}${nb}${received === 1 ? "notification" : "notifications"} and ${interruptions}${nb}${interruptions === 1 ? "interruption" : "interruptions"}`;
const enRules = (count: number) => `${count} ${count === 1 ? "rule" : "rules"}`;
const enTarget = ({ app, channel, whole }: AttentionTarget) =>
  whole ? app : `${app}, ${channel ?? "unnamed channel"}`;
const enList = "the list Opened in Android";

const en: AttentionGuideLabels = {
  startHere: "Start here",
  nextWhy: (channel, interruptions, opened) =>
    `${channel ? `${channel}: ` : ""}${interruptions}${nb}${interruptions === 1 ? "interruption" : "interruptions"} in 7${nb}days, ${opened === 0 ? "none" : opened}${nb}opened.`,
  changeInAndroid: "Change in Android",
  changeInAndroidFor: (name) => `Change in Android: ${name}`,
  otherChoices: "Other choices",
  otherChoicesFor: (name) => `Other choices: ${name}`,
  nothingLeft: "Nothing more to silence right now.",
  openedNote: (name) => `${name} is now in ${enList}.`,
  openedNotKept: `Couldn’t save it in ${enList}.`,
  changedNothing: "I changed nothing",
  openedOn: (day) => `Opened in Android ${day}`,

  target: enTarget,
  ruleTarget: (target) =>
    target.whole ? `${target.app}, whole app` : enTarget(target),

  sidekickHeading: "In Sidekick",
  ruleMeaning:
    "A rule changes no notification. It only decides what Sidekick itself does.",
  scopeLabel: "The rule covers",
  scopeChannel: "The channel",
  scopeApp: "The whole app",
  scopeAppOnly: "The rule covers the whole app.",
  outcomes: {
    pass: {
      name: "Always let through",
      help: "Sidekick stops suggesting that they be silenced.",
      state: "Always let through",
    },
    digest: {
      name: "Collect",
      help: "They come as usual, and also in your summary twice a day.",
      state: "Collected",
    },
    protect: {
      name: "Protect",
      help: "Sidekick doesn’t read their text, and only counts them in the number without an app.",
      state: "Protected by you",
    },
  },
  inForce: "In force",
  previewHeading: "The past 7 days",
  previewApplied: (amount) =>
    amount.received + amount.interruptions === 0
      ? "The rule would not have covered anything."
      : `The rule would have covered ${enAmount(amount)}.`,
  previewOthers: (amount) =>
    `${enAmount(amount)} from the app would not have been affected.`,
  previewUnknown: (amount) =>
    `For ${enAmount(amount)} there is no telling, because they were counted without a channel.`,
  previewLimits: {
    shorter_than_a_week: "Counting has not gone on for 7 days yet.",
    coverage_gaps: "Some of the time nothing was counted.",
    counts_full: "The store was full, so some things were not counted.",
    protected_not_per_app: "What was protected is not included.",
  },
  previewChannels: (names, count) => {
    const unnamed = count - names.length;
    const parts = [...names, ...(unnamed > 0 ? [`${unnamed} unnamed`] : [])];
    return `${count === 1 ? "Channel" : "Channels"}: ${parts.join(", ")}.`;
  },
  laterChannels: {
    pass: "Channels the app adds later are not included.",
    digest: "Channels the app adds later are not included.",
    protect: "Channels the app adds later are protected too.",
  },
  protectKeepsCounts: "What has already been counted stays in the counts.",
  replaces: (state) => `It replaces your rule: ${state}.`,
  whilePaused:
    "Your rules are paused. This one applies once you turn them back on.",
  saveRule: "Save the rule",
  removeRule: "Remove the rule",
  alreadyThere: "You already have this rule.",
  shippedProtection: "Sidekick already protects this app.",
  previewFailed: "Couldn’t try the rule.",
  ruleSaved: "The rule is saved.",
  ruleRemoved: "The rule is removed.",
  ruleUndone: "The change is undone.",
  undo: "Undo",

  rulesSummary: (count, paused) =>
    `Your rules (${count})${paused ? ", paused" : ""}`,
  pauseRules: "Pause all rules",
  pauseMeaning: "What you have protected stays protected during a pause.",
  remove: "Remove",
  removeRuleFor: (name) => `Remove the rule: ${name}`,
  changesHeading: "Latest changes",
  change: (after, before) =>
    after === undefined
      ? "The rule was removed"
      : before === undefined || before === after
        ? after
        : `${after}, before: ${before}`,
  undoLatest: "Undo the latest",
  rulesUnread:
    "Your rules can’t be read right now. Until then everything is counted as protected.",
  rulesLost:
    "Your rules were lost. Protect again what you had protected, because it is now read and counted like everything else. Collecting is off until you turn it on.",
  rulesLostSeen: "I’ve seen this",
  openedSummary: (count) => `Opened in Android (${count})`,
  openedHelp: "Your way back. Sidekick can’t see what you changed in Android.",
  openAgain: "Change",
  forgetFor: (name) => `Remove from the list: ${name}`,
  openedUnread: "The list Opened in Android can’t be read right now.",

  deleteKeepsRules: (rules, opened) =>
    rules === 0 && opened === 0
      ? undefined
      : rules === 0
        ? "The list Opened in Android stays."
        : `Your ${rules === 1 ? "rule" : enRules(rules)}${opened > 0 ? ` and ${enList}` : ""} ${rules === 1 && opened === 0 ? "stays" : "stay"}.`,
  deleteRules: "Delete rules and list",
  deleteRulesQuestion: (rules, opened) =>
    `${[
      ...(rules > 0 ? [enRules(rules)] : []),
      "the history of the rules",
      ...(opened > 0 ? [enList] : []),
    ]
      .join(", ")
      .replace(/, ([^,]*)$/, " and $1")
      .replace(/^./, (first) =>
        first.toUpperCase(),
      )} will be deleted. This can’t be undone.`,
  deleteRulesProtected:
    "What you have protected is then read and counted like everything else.",
  deleteRulesKeepsCounts: "The counts stay, and nothing changes in Android.",
  rulesDeleted: "The rules and the list are deleted.",
  deleteEverything: "Delete everything",
  deleteEverythingQuestion:
    "All counts, gaps, rules, the history of the rules and the list Opened in Android will be deleted. This can’t be undone.",
  everythingDeleted: "Everything is deleted.",
};

export function attentionGuideLabelsFor(
  locale: AppLocale,
): AttentionGuideLabels {
  return locale === "en" ? en : sv;
}
