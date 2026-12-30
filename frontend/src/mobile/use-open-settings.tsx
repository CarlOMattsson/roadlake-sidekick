/**
 * Opening Android's settings for a source, the one thing on the interruptions screen that makes the phone quieter. What
 * was opened is on the list Öppnat i Android at once, so nothing is asked when the owner comes back; one button takes it
 * off again when nothing was changed.
 */
import { useCallback, useState, type ReactNode } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { Notice } from "@/features/mcp-apps/ui/notice";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import type { AttentionLabels } from "./attention-labels";
import type {
  AttentionSource,
  SidekickAttentionPlugin,
} from "./attention-native";
import type { AttentionFailure } from "./use-attention-action";

type Outcome =
  { failure: AttentionFailure } | { name: string; entry: string | undefined };

export function useOpenSettings({
  attention,
  labels,
  locale,
  reload,
}: {
  attention: SidekickAttentionPlugin;
  labels: AttentionLabels;
  locale: AppLocale;
  reload: () => Promise<unknown>;
}): [note: ReactNode, open: (source: AttentionSource) => void] {
  const [outcome, setOutcome] = useState<Outcome>();
  const { guide } = labels;
  const open = useCallback(
    (source: AttentionSource) => {
      setOutcome(undefined);
      attention.openSourceSettings({ id: source.id }).then(
        ({ opened, entry }) => {
          if (!opened) return setOutcome({ failure: "settingsFailed" });
          setOutcome({ name: sourceName(source, labels), entry });
          void reload();
        },
        () => setOutcome({ failure: "settingsFailed" }),
      );
    },
    [attention, labels, reload],
  );

  function forget(id: string) {
    attention.forgetOpened({ id }).then(
      ({ done }) => {
        setOutcome(done ? undefined : { failure: "actionFailed" });
        void reload();
      },
      () => setOutcome({ failure: "actionFailed" }),
    );
  }

  if (!outcome) return [null, open];
  if ("failure" in outcome)
    return [
      <ErrorNotice
        key="failure"
        locale={locale}
        message={labels[outcome.failure]}
        placement="row"
      />,
      open,
    ];
  const { entry, name } = outcome;
  return [
    entry === undefined ? (
      <Notice key="note" tone="warning">
        {guide.openedNotKept}
      </Notice>
    ) : (
      <Notice
        key="note"
        action={
          <Button variant="secondary" onClick={() => forget(entry)}>
            {guide.changedNothing}
          </Button>
        }
      >
        {guide.openedNote(name)}
      </Notice>
    ),
    open,
  ];
}

/** "Fyndhörnan, Erbjudanden", or the app alone for what is counted without a channel. */
export function sourceName(
  source: AttentionSource,
  { guide }: AttentionLabels,
): string {
  return guide.target({
    app: source.app,
    channel: source.channel,
    whole: !source.ownChannel,
  });
}
