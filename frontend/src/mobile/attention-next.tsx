/**
 * The start of the interruptions screen: the one source where a change helps most, with the way to Android's own
 * setting for it. When that has been opened, or a rule says to leave the source alone, the next one stands here, so the
 * owner can go from one to the next without looking for them, and is told when there is nothing left.
 */
import { useId } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { LeaveIcon } from "@/features/mcp-apps/ui/icons";
import type { AttentionLabels } from "./attention-labels";
import type {
  AttentionOverview,
  AttentionSource,
  SidekickAttentionPlugin,
} from "./attention-native";
import { nextToChange } from "./attention-ranking";
import { sourceName, useOpenSettings } from "./use-open-settings";

export function AttentionNext({
  attention,
  overview,
  labels,
  locale,
  now,
  leads,
  reload,
  onChoose,
}: {
  attention: SidekickAttentionPlugin;
  overview: AttentionOverview;
  labels: AttentionLabels;
  locale: AppLocale;
  now: number;
  /** The one filled button of the screen is this one, unless something above it needs it more. */
  leads: boolean;
  reload: () => Promise<unknown>;
  /** Opens the other choices for the source. */
  onChoose: (source: AttentionSource) => void;
}) {
  const [note, open] = useOpenSettings({ attention, labels, locale, reload });
  const headingId = useId();
  const { guide } = labels;
  const source = nextToChange(overview.sources, now);
  if (!source)
    return (
      <>
        {note}
        {overview.week.interruptions > 0 ? (
          <p className="mobile-settings__text">{guide.nothingLeft}</p>
        ) : null}
      </>
    );
  const name = sourceName(source, labels);
  return (
    <>
      {note}
      <section className="mobile-attention__next" aria-labelledby={headingId}>
        <p className="mobile-settings__meta">{guide.startHere}</p>
        <h3 id={headingId}>{source.app}</h3>
        <p className="mobile-attention__why">
          {guide.nextWhy(
            source.channel,
            source.week.interruptions,
            source.opened,
          )}
        </p>
        <div className="mobile-settings__actions mobile-attention__pair">
          <Button
            variant={leads ? "primary" : "secondary"}
            className="mobile-attention__out"
            aria-label={guide.changeInAndroidFor(name)}
            onClick={() => open(source)}
          >
            {guide.changeInAndroid}
            <LeaveIcon />
          </Button>
          <Button
            variant="quiet"
            className="mobile-attention__link"
            aria-label={guide.otherChoicesFor(name)}
            onClick={() => onChoose(source)}
          >
            {guide.otherChoices}
          </Button>
        </div>
        <p className="mobile-settings__meta">
          {source.rule === "digest"
            ? labels.collect.stillSounds
            : labels.silenceHow}
        </p>
      </section>
    </>
  );
}
