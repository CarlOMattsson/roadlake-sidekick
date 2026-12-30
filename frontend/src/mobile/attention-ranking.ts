/**
 * The ranking of the interruptions screen: the phone's sources (one per app and channel) gathered by app, the app that
 * interrupted most first, and where each of them stands. The phone sends its sources with what could be silenced first;
 * the list answers "what disturbs most", so it goes by the count alone.
 */
import type {
  AttentionAdvice,
  AttentionOverview,
  AttentionRuleOutcome,
  AttentionSource,
} from "./attention-native";

export type AttentionPeriod = "today" | "week";

export const WEEK_MS = 7 * 86_400_000;

/** What there is to say about a source: silence it, or why not. */
export type Standing =
  | { kind: "suggest" }
  | { kind: "rule"; outcome: AttentionRuleOutcome }
  | { kind: "opened"; at: number }
  | { kind: "leave"; reason: Exclude<AttentionAdvice, "could_collect"> };

export type RankedApp = {
  id: string;
  app: string;
  received: number;
  interruptions: number;
  /** The app's channels, the one that interrupted most first. */
  sources: AttentionSource[];
  /** The channels that could be silenced, in the same order. */
  suggested: AttentionSource[];
  /** `suggest` when something in it could be silenced, else where its loudest channel stands. */
  standing: Standing;
};

/**
 * The owner's own word comes before the suggestion. A source whose settings were opened less than a week ago is not
 * suggested again: the week's counts still hold what came before the change. After that they speak for themselves. A
 * source that is collected sounds as before, so it is still worth silencing.
 */
export function standingOf(source: AttentionSource, now: number): Standing {
  const { rule } = source;
  if (rule && rule !== "digest") return { kind: "rule", outcome: rule };
  if (source.openedAt !== undefined && now - source.openedAt < WEEK_MS)
    return { kind: "opened", at: source.openedAt };
  if (source.advice === "could_collect") return { kind: "suggest" };
  return rule
    ? { kind: "rule", outcome: rule }
    : { kind: "leave", reason: source.advice };
}

/** The apps that sent something in the period, by interruptions and then by notifications. */
export function rankApps(
  { sources }: Pick<AttentionOverview, "sources">,
  period: AttentionPeriod,
  now: number,
): RankedApp[] {
  const byApp = new Map<string, AttentionSource[]>();
  for (const source of sources) {
    if (source[period].received + source[period].interruptions === 0) continue;
    byApp.set(source.appId, [...(byApp.get(source.appId) ?? []), source]);
  }
  return [...byApp]
    .map(([id, own]): RankedApp => {
      const ranked = own.sort(
        (a, b) => b[period].interruptions - a[period].interruptions,
      );
      const suggested = ranked.filter(
        (source) => standingOf(source, now).kind === "suggest",
      );
      return {
        id,
        app: ranked[0]!.app,
        received: sum(ranked.map((source) => source[period].received)),
        interruptions: sum(
          ranked.map((source) => source[period].interruptions),
        ),
        sources: ranked,
        suggested,
        standing: standingOf(suggested[0] ?? ranked[0]!, now),
      };
    })
    .sort(
      (a, b) => b.interruptions - a.interruptions || b.received - a.received,
    );
}

/** The one source to look at first: what interrupted most this week among those that could be silenced. */
export function nextToChange(
  sources: readonly AttentionSource[],
  now: number,
): AttentionSource | undefined {
  return sources
    .filter((source) => standingOf(source, now).kind === "suggest")
    .sort((a, b) => b.week.interruptions - a.week.interruptions)[0];
}

function sum(numbers: number[]): number {
  return numbers.reduce((total, one) => total + one, 0);
}
