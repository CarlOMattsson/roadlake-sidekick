import { useCallback } from "react";

import {
  errorReason,
  isConflict,
  isForbidden,
  isNotFound,
} from "../../../lib/mcp/errors";
import type { TriageLabels } from "./triage-labels";
import { examplesRead, lookAt, stoppedBy } from "./triage-group";
import type { SectionKey } from "./triage-model";
import {
  closeGroup,
  groupIsOld,
  runOf,
  say,
  tallyOf,
  tellGroup,
  type Made,
  type TriageState,
  type Unsure,
} from "./triage-state";
import type {
  TriageAnswer,
  TriageChapterPage,
  TriageRow,
  TriageTransport,
} from "./triage-transport";

type Update = (change: (state: TriageState) => TriageState) => void;

/**
 * Approving many rows at once, on the reads and the one write of the review (use-triage.ts). The group is read when it is
 * opened and stands still from then on: what the owner says yes to is what they were shown, or nothing.
 */
export function useTriageGroup({
  now,
  latest,
  update,
  readPage,
  readFailed,
  refresh,
  write,
  onApproved,
}: {
  now: () => TriageState;
  latest: () => {
    api: TriageTransport;
    t: TriageLabels;
    onSaved: (rows: readonly TriageRow[], made: Made) => void;
  };
  update: Update;
  readPage: (key: SectionKey) => Promise<TriageChapterPage | undefined>;
  readFailed: (cause: unknown) => void;
  refresh: () => Promise<boolean>;
  write: (
    target: Unsure & { what: string },
    signature: unknown,
    send: (key: string) => Promise<TriageAnswer>,
    refusal: (cause: unknown) => Promise<void>,
  ) => Promise<TriageAnswer | undefined>;
  onApproved: (state: TriageState, made: Made, t: TriageLabels) => TriageState;
}) {
  /** Reads the section again and shows the group it offers now, or says that it offers none. */
  const open = useCallback(async () => {
    const { section, busy, lost } = now();
    const { t: words } = latest();
    if (!section || busy || lost) {
      update((held) =>
        say(held, lost ? `${words.lost}. ${words.lostText}` : words.wait),
      );
      return;
    }
    update((held) => ({
      ...held,
      busy: { what: "open_group" },
      notice: undefined,
      groupUndo: undefined,
    }));
    try {
      const page = await readPage(section);
      update((held) => {
        const free = { ...held, busy: undefined };
        // The owner went on to another chapter meanwhile.
        if (held.section !== section) return free;
        const group = page && lookAt(section, page);
        if (!group) return tellGroup(closeGroup(free), words.groupNone);
        const { example_item_ids: examples } = group.offer;
        return {
          ...free,
          group,
          openId: undefined,
          changing: undefined,
          // Their texts are read for this group, whatever was read of them before.
          details: Object.fromEntries(
            Object.entries(held.details).filter(
              ([id]) => !examples.includes(id),
            ),
          ),
        };
      });
    } catch (cause) {
      update((held) =>
        tellGroup({ ...held, busy: undefined }, words.groupNotRead),
      );
      readFailed(cause);
    }
  }, [latest, now, readFailed, readPage, update]);

  const step = useCallback(
    (to: "look" | "ask") =>
      update((held) => {
        const { group } = held;
        if (!group || held.busy || group.step === "stopped") return held;
        if (
          to === "ask" &&
          (groupIsOld(held) || !examplesRead(group, held.details))
        )
          return held;
        return { ...held, group: { ...group, step: to, notice: undefined } };
      }),
    [update],
  );

  const close = useCallback(
    () => update((held) => (held.busy ? held : closeGroup(held))),
    [update],
  );

  /** Nothing was approved. The section is read again first, so what is said is about what stands now. */
  const refused = useCallback(
    async (cause: unknown) => {
      const { t: words } = latest();
      const { section } = now();
      const tell = (text: string) => update((held) => tellGroup(held, text));
      if (errorReason(cause) === "triage_not_open") {
        update((held) => tellGroup(closeGroup(held), words.closedNow));
        await refresh();
        return;
      }
      if (section) await readPage(section);
      if (errorReason(cause) !== "app_only") {
        if (isForbidden(cause)) return tell(words.forbidden);
        if (!isConflict(cause) && !isNotFound(cause)) return tell(words.failed);
      } else if (!groupIsOld(now())) return tell(words.noTicket);
      const stopped = stoppedBy(cause);
      update((held) =>
        held.group
          ? say(
              { ...held, group: { ...held.group, step: "stopped", stopped } },
              `${words.groupStoppedTitle}. ${
                stopped.length > 0
                  ? words.groupStopped(stopped.length)
                  : words.groupMoved
              }`,
            )
          : held,
      );
    },
    [latest, now, readPage, refresh, update],
  );

  const approve = useCallback(async () => {
    const { group, section } = now();
    const run = runOf(now());
    const tally = tallyOf(now());
    const { api, t: words } = latest();
    const send = api.approveGroup;
    if (!group || group.step !== "ask" || !section || !run || !tally || !send)
      return;
    if (groupIsOld(now())) return;
    // The device may be another now than when the group was opened: a tablet taken out of its keyboard.
    if (!api.groups()) {
      update((held) => tellGroup(closeGroup(held), words.groupNone));
      return;
    }
    const { digest, example_item_ids: examples } = group.offer;
    const { rows } = group;
    const itemIds = rows.map((row) => row.item_id);
    const target: Unsure = {
      itemId: itemIds[0]!,
      group: itemIds,
      section,
      title: words.groupOf(rows.length),
    };
    const { chapter, part } = tally;
    const wanted = { runId: run.id, chapter, part, digest, rows, examples };
    const answer = await write(
      { ...target, what: "group" },
      ["group", run.id, digest],
      (key) =>
        send(wanted, key).catch(async (cause: unknown) => {
          // The ticket was spent or too old. A new one for the same digest stands for the same rows, texts and examples.
          if (errorReason(cause) !== "app_only") throw cause;
          const page = await readPage(section);
          if (page?.group?.digest !== digest) throw cause;
          return send(wanted, key);
        }),
      refused,
    );
    if (!answer) return;
    const { id, version } = answer.decision;
    const made: Made = { ...target, decision: { id, version } };
    update((held) => onApproved(held, made, latest().t));
    latest().onSaved(answer.rows, made);
  }, [latest, now, onApproved, readPage, refused, update, write]);

  return { open, step, close, approve };
}
