import { useState } from "react";

/**
 * A question to Claude in the conversation (ui/message), asked once from a button: the button is held while it is sent,
 * and gives way to what became of it. `ask` is absent where the host takes no messages.
 */
export function useAskClaude(
  sendMessage: ((text: string) => Promise<boolean>) | undefined,
): {
  state: "asking" | "asked" | "failed" | undefined;
  ask?: (text: string) => void;
} {
  const [state, setState] = useState<"asking" | "asked" | "failed">();
  return {
    state,
    ...(sendMessage
      ? {
          ask: (text: string) => {
            if (state === "asking") return;
            setState("asking");
            void sendMessage(text).then((ok) =>
              setState(ok ? "asked" : "failed"),
            );
          },
        }
      : {}),
  };
}
