import { useCallback, useState } from "react";

/** The label of the calm line under a failed action: Android's screen did not open, or the phone did not do it. */
export type AttentionFailure = "settingsFailed" | "actionFailed";

/**
 * One call to the phone from a part of the interruptions screen, and how it failed. An answer that says `opened: false`
 * is a failure too: the owner pressed and nothing came up.
 */
export function useAttentionAction(): [
  AttentionFailure | undefined,
  (action: () => Promise<unknown>) => void,
] {
  const [failure, setFailure] = useState<AttentionFailure>();
  const run = useCallback((action: () => Promise<unknown>) => {
    setFailure(undefined);
    action().then(
      (answer) => {
        if ((answer as { opened?: boolean } | undefined)?.opened === false)
          setFailure("settingsFailed");
      },
      () => setFailure("actionFailed"),
    );
  }, []);
  return [failure, run];
}
