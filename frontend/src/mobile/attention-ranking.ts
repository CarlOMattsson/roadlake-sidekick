/**
 * The ranking of the interruptions screen: the phone's sources (one per app and channel) gathered by app, the app that
 * interrupted most first. The phone sends its sources with what could be silenced first; the list answers "what
 * disturbs most", so it goes by the count alone.
 */
import type {
  AttentionAdvice,
  AttentionOverview,
  AttentionSource,
} from "./attention-native";

export type AttentionPeriod = "today" | "week";

export type RankedApp = {
  app: string;
  received: number;
  interruptions: number;
  /** The app's channels, the one that interrupted most first. */
  sources: AttentionSource[];
  /** The channels that could be silenced, in the same order. */
  couldSilence: AttentionSource[];
  /** Why the app is best left alone, from its loudest channel; absent when something in it could be silenced. */
  leaveAlone?: Exclude<AttentionAdvice, "could_collect">;
};

/** The apps that sent something in the period, by interruptions and then by notifications. */
export function rankApps(
  { sources }: Pick<AttentionOverview, "sources">,
  period: AttentionPeriod,
): RankedApp[] {
  const byApp = new Map<string, AttentionSource[]>();
  for (const source of sources) {
    if (source[period].received + source[period].interruptions === 0) continue;
    byApp.set(source.app, [...(byApp.get(source.app) ?? []), source]);
  }
  return [...byApp]
    .map(([app, own]): RankedApp => {
      const ranked = own.sort(
        (a, b) => b[period].interruptions - a[period].interruptions,
      );
      const loudest = ranked[0]!.advice;
      const couldSilence = ranked.filter(
        (source) => source.advice === "could_collect",
      );
      return {
        app,
        received: sum(ranked.map((source) => source[period].received)),
        interruptions: sum(
          ranked.map((source) => source[period].interruptions),
        ),
        sources: ranked,
        couldSilence,
        ...(couldSilence.length === 0 && loudest !== "could_collect"
          ? { leaveAlone: loudest }
          : {}),
      };
    })
    .sort(
      (a, b) => b.interruptions - a.interruptions || b.received - a.received,
    );
}

/** The app to look at first: the one that interrupts most among those where something could be silenced. */
export function worstToChange(
  apps: readonly RankedApp[],
): RankedApp | undefined {
  return apps.find((app) => app.couldSilence.length > 0);
}

function sum(numbers: number[]): number {
  return numbers.reduce((total, one) => total + one, 0);
}
