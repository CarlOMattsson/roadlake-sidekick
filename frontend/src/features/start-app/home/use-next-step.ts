import { useCallback, useRef, useState } from "react";

import { roomEnabled } from "../../mcp-apps/enabled-rooms";
import type { useReceipt } from "../../mcp-apps/ui/receipt";
import type { HomeLabels } from "./labels";
import type { StartHome } from "./model";
import {
  draftText,
  newRound,
  roundFor,
  sameDraft,
  viewOf,
  withSkipped,
  withoutSkipped,
  type DraftText,
  type NextStep,
  type NextStepItem,
  type NextStepView,
  type Round,
} from "./next-step-model";
import { heldRound, holdRound } from "./next-step-session";
import type { HomeTransport } from "./transport";

/** The read of an opened draft: under way, its text, changed since the page was read, or failed. */
export type DraftRead =
  | { phase: "reading" }
  | { phase: "ready"; draft: DraftText }
  | { phase: "changed" }
  | { phase: "failed" };

/** The card whose draft is open: the card as it was when it was opened, and the read of its draft. */
export type OpenDraft = { item: NextStepItem; read: DraftRead };

export type NextStepState = {
  /** The part as the server sent it; absent when the session may read neither Tasks nor Communications. */
  part: NextStep | undefined;
  view: NextStepView | undefined;
  /** The draft open on the card. While it is open the card stays, whatever the server answers meanwhile. */
  open: OpenDraft | undefined;
  /** The open draft is no longer the one the server names (or its card is gone): it is marked, never replaced. */
  outdated: boolean;
  /** Reads a draft in place; absent where the host cannot read a matter. */
  openDraft?: (item: NextStepItem) => void;
  retryDraft: () => void;
  closeDraft: () => void;
  skip: (item: NextStepItem) => void;
  /** A new round from the cards the server has now. */
  restart: () => void;
};

/** The card's actions as a record: an Ångra of a skip puts the focus on the first of them (ui/reveal.ts). */
export const NEXT_RECORD = "next-step";

/**
 * "Nästa steg" on the home view: the round, the card shown, and the draft opened on it. Skipping a card is kept in the
 * round in the app's memory (next-step-session.ts) and writes nothing; the receipt offers Ångra. Opening a draft is one
 * read of its matter, and the card is then held as it was until the draft is closed.
 */
export function useNextStep({
  start,
  api,
  t,
  receipt,
  goneTasks,
}: {
  start: StartHome | undefined;
  api: HomeTransport;
  t: HomeLabels;
  receipt: ReturnType<typeof useReceipt>;
  /** The Tasks ticked done on the page while it waits for the server: their cards leave with their rows. */
  goneTasks: ReadonlySet<string>;
}): NextStepState {
  const part = start?.next_step ?? undefined;
  const day = start?.day;
  const pace = start?.pace ?? "usual";
  const [held, setHeld] = useState<Round | undefined>(heldRound);
  const commit = useCallback((round: Round | undefined) => {
    holdRound(round);
    setHeld(round);
  }, []);
  // The first answer with cards begins the round, and a new day begins a new one: state that follows the answer, set
  // while rendering so the card is there in the same paint. Without the part nothing is touched.
  const round =
    part && day ? roundFor(held, day, part.items, pace, goneTasks) : undefined;
  if (part && day && round !== held) commit(round);

  const [open, setOpen] = useState<OpenDraft | undefined>();
  const reading = useRef(0);
  const readDraft = api.matter;
  const read = useCallback(
    (item: NextStepItem) => {
      const matter = item.open_in.communications?.matter_id;
      if (!readDraft || !matter) return;
      const ticket = ++reading.current;
      setOpen({ item, read: { phase: "reading" } });
      const settle = (result: DraftRead) => {
        if (ticket === reading.current) setOpen({ item, read: result });
      };
      readDraft(matter).then(
        (answer) => {
          const draft = draftText(answer, item);
          settle(draft ? { phase: "ready", draft } : { phase: "changed" });
        },
        () => settle({ phase: "failed" }),
      );
    },
    [readDraft],
  );
  const closeDraft = useCallback(() => {
    reading.current += 1;
    setOpen(undefined);
  }, []);

  const skip = (item: NextStepItem) => {
    if (!round) return;
    commit(withSkipped(round, item.ref));
    receipt.show({
      message: t.nextStep.skipped,
      undo: {
        label: t.undo,
        record: NEXT_RECORD,
        onUndo: () => {
          // The round as it is now: another card may have been skipped since.
          const now = heldRound();
          if (now && now.day === round.day)
            commit(withoutSkipped(now, item.ref));
        },
      },
    });
  };
  const restart = () => {
    if (part && day) commit(newRound(day, part.items, pace));
  };

  const shown = part ? viewOf(part, round, goneTasks) : undefined;
  const live = open
    ? part?.items.find((item) => item.ref === open.item.ref)
    : undefined;
  const position = open && round ? round.refs.indexOf(open.item.ref) + 1 : 0;
  return {
    part,
    // An open draft holds its card in view: the card of the round is shown again when the draft is closed.
    view: open
      ? {
          kind: "card",
          item: open.item,
          position: Math.max(1, position),
          total: Math.max(1, round?.refs.length ?? 1),
        }
      : shown,
    open,
    outdated: open !== undefined && !sameDraft(live, open.item),
    openDraft: readDraft && roomEnabled("communications") ? read : undefined,
    retryDraft: () => {
      if (open) read(open.item);
    },
    closeDraft,
    skip,
    restart,
  };
}
