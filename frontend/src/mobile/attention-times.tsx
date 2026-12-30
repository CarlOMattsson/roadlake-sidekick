/**
 * The two times of day at which the digest comes. A time is saved as soon as it is chosen, and the earlier one always
 * stands first, whichever field it was chosen in.
 */
import { useId, useState } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import type { AttentionLabels } from "./attention-labels";
import type {
  AttentionDigest,
  SidekickAttentionPlugin,
} from "./attention-native";
import { useAttentionAction } from "./use-attention-action";

export function AttentionTimes({
  attention,
  digest,
  labels,
  locale,
  reload,
}: {
  attention: SidekickAttentionPlugin;
  digest: AttentionDigest;
  labels: AttentionLabels;
  locale: AppLocale;
  reload: () => Promise<unknown>;
}) {
  const { collect } = labels;
  const id = useId();
  const [times, setTimes] = useState([
    clockOf(digest.first),
    clockOf(digest.second),
  ]);
  const [state, setState] = useState<"saved" | "same">();
  const [failure, run] = useAttentionAction({ overlapping: true });

  function choose(index: number, value: string) {
    const next = times.map((time, at) => (at === index ? value : time));
    setTimes(next);
    setState(undefined);
    // Emptied in the phone's own picker: the time saved before still holds.
    if (next.includes("")) return;
    if (next[0] === next[1]) return setState("same");
    const [first, second] = [...next].sort();
    run(() =>
      attention
        .setDigestTimes({
          first: minutesOf(first!),
          second: minutesOf(second!),
        })
        .then(({ done }) => {
          if (!done) throw new Error("refused");
          setTimes([first!, second!]);
          setState("saved");
          return reload();
        }),
    );
  }

  return (
    <>
      <h3 className="mobile-settings__section">{collect.timesHeading}</h3>
      <div className="mobile-attention__times">
        {[collect.firstTime, collect.secondTime].map((label, index) => (
          <div key={label}>
            <label htmlFor={`${id}-${index}`}>{label}</label>
            <input
              id={`${id}-${index}`}
              type="time"
              value={times[index]}
              aria-invalid={state === "same" || undefined}
              aria-describedby={state === "same" ? `${id}-same` : undefined}
              onChange={(event) => choose(index, event.target.value)}
            />
          </div>
        ))}
      </div>
      <p id={`${id}-same`} role="status" className="mobile-settings__meta">
        {state === "same"
          ? collect.timesSame
          : state === "saved"
            ? collect.timesSaved
            : null}
      </p>
      {failure ? (
        <ErrorNotice
          locale={locale}
          message={labels[failure]}
          placement="row"
        />
      ) : null}
    </>
  );
}

/** Minutes after midnight as the field takes them, "17:30". */
function clockOf(minutes: number): string {
  const part = (value: number) => String(value).padStart(2, "0");
  return `${part(Math.floor(minutes / 60))}:${part(minutes % 60)}`;
}

function minutesOf(clock: string): number {
  const [hours, minutes] = clock.split(":").map(Number);
  return hours! * 60 + minutes!;
}
