import { useEffect } from "react";

import {
  forgetWrite,
  hasUncertainWrite,
  rememberUncertain,
  useUncertainWrite,
  useUncertainWrites,
  type UncertainWrite,
} from "./uncertain-writes";

const HANDOVER = "claude_handover";

/**
 * A handover to Claude: the owner copied an instruction to paste in Claude, and Sidekick cannot see whether it was
 * pasted or carried out. It is kept as an open write by the object it is about (uncertain-writes.ts), so it outlives a
 * switch of room and, on the phone, the app being closed; and it is forgotten with the pairing. `key` names the
 * instruction as it read when it was copied (a draft's version, the day of a ready conversation): once the object's
 * instruction reads differently, the handover no longer applies and is let go.
 *
 * It ends when the owner cancels it here, or when a read of the object shows a result (`endHandover`, from the room).
 * Cancelling only stops Sidekick waiting: what was already pasted in Claude is not stopped by it.
 */
export function beginHandover(object: string, key: string) {
  rememberUncertain({ operation: HANDOVER, key, object });
}

/** The object's handover is over: cancelled here, or a read showed its result. */
export function endHandover(object: string) {
  forgetWrite(HANDOVER, object);
}

/** Whether something is handed over to Claude and no read has shown its result: coming back is then worth a read. */
export function hasHandover(): boolean {
  return hasUncertainWrite(HANDOVER);
}

/** The object's handover, whatever its instruction: for a card that only says when it was copied. */
export function useHandoverOf(object: string): UncertainWrite | undefined {
  return useUncertainWrite(HANDOVER, object);
}

/** The object's handover for the instruction `key`, kept up to date; one for an earlier instruction is let go. */
export function useHandover(
  object: string | undefined,
  key: string,
): UncertainWrite | undefined {
  const held = useUncertainWrite(HANDOVER, object);
  const stale = held !== undefined && held.key !== key;
  useEffect(() => {
    if (stale && object !== undefined) endHandover(object);
  }, [stale, object]);
  return stale ? undefined : held;
}

/**
 * Ends the handovers of the objects under `prefix` that a fresh read no longer lists (`listed`, their ids): a ready
 * conversation that was started or laid aside. Nothing is ended until such a read exists.
 */
export function useEndUnlisted(
  prefix: string,
  listed: readonly { id: string }[] | undefined,
) {
  const open = useUncertainWrites(HANDOVER);
  useEffect(() => {
    if (!listed) return;
    for (const object of open.keys())
      if (
        object.startsWith(prefix) &&
        !listed.some((row) => prefix + row.id === object)
      )
        endHandover(object);
  }, [prefix, listed, open]);
}

/** When the instruction was copied, as the owner's clock reads it: the time today, else the day and the time. */
export function copiedAt(at: number, locale: string): string {
  const when = new Date(at);
  const today = when.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(locale, {
    ...(today ? {} : { day: "numeric", month: "short" }),
    hour: "2-digit",
    minute: "2-digit",
  }).format(when);
}
