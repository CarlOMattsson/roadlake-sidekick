import { useCallback, useRef, useState } from "react";

/** The label of the calm line under a failed action: what did not open, or that the phone did not do it. */
export type AttentionFailure = "settingsFailed" | "appFailed" | "actionFailed";

/**
 * One call to the phone from a part of the interruptions screen, and how it failed. An answer that says `opened: false`
 * is a failure too: the owner pressed and nothing came up, `unopened` names what. A press while the call before it runs
 * does nothing, so that a double tap is not two calls; with `overlapping` every one is made, for a field whose last value
 * counts.
 */
export function useAttentionAction({
  unopened = "settingsFailed",
  overlapping = false,
}: { unopened?: AttentionFailure; overlapping?: boolean } = {}): [
  AttentionFailure | undefined,
  (action: () => Promise<unknown>) => void,
] {
  const [failure, setFailure] = useState<AttentionFailure>();
  const running = useRef(false);
  const run = useCallback(
    (action: () => Promise<unknown>) => {
      if (running.current && !overlapping) return;
      running.current = true;
      setFailure(undefined);
      action()
        .then(
          (answer) => {
            if ((answer as { opened?: boolean } | undefined)?.opened === false)
              setFailure(unopened);
          },
          () => setFailure("actionFailed"),
        )
        .finally(() => {
          running.current = false;
        });
    },
    [unopened, overlapping],
  );
  return [failure, run];
}
