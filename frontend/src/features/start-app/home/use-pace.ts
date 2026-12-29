import { useRef, useState } from "react";

import { keyFor } from "../../mcp-apps/idempotency";
import type { useReceipt } from "../../mcp-apps/ui/receipt";
import type { HomeLabels } from "./labels";
import type { StartHome } from "./model";
import type { DayPace } from "./next-step-model";
import type { HomeTransport } from "./transport";

export type PaceState = {
  value: DayPace;
  choose: (pace: DayPace) => void;
};

/**
 * Today's pace as the page shows it: the server's, or the tapped one until the page has been read again. Every tap is
 * a write with its own key (an earlier key would replay and write nothing), sent in the order of the taps. Absent when
 * get_start sends no pace (no `start:read`) or the host cannot write it.
 */
export function usePace({
  start,
  api,
  t,
  receipt,
  reload,
}: {
  start: StartHome | undefined;
  api: HomeTransport;
  t: HomeLabels;
  receipt: ReturnType<typeof useReceipt>;
  reload: () => void;
}): PaceState | undefined {
  const [tapped, setTapped] = useState<{ on: StartHome; value: DayPace }>();
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const send = api.setPace;
  if (!start?.pace || !send) return undefined;
  return {
    value: tapped?.on === start ? tapped.value : start.pace,
    choose: (value) => {
      setTapped({ on: start, value });
      const { key } = keyFor(undefined, value);
      queue.current = queue.current
        .then(() => send(value, key))
        .then(reload, () => {
          setTapped(undefined);
          receipt.show({ message: t.pace.failed });
          // The answer may only have been lost: show what the server holds.
          reload();
        });
    },
  };
}
