import { useRef, useState } from "react";

import { keyFor, type PendingKey } from "../idempotency";
import { EmptyState, ErrorNotice } from "./states";

/**
 * A feature the owner has switched off (the Library, the review): one calm line that says so and that nothing is lost,
 * and the button that turns it on. `enable` is absent where the host cannot answer the settings tool; then it is the
 * line alone. A retry reuses the idempotency key of the press that failed.
 */
export function TurnOn({
  locale,
  title,
  hint,
  action,
  failed,
  enable,
  onTurnedOn,
}: {
  locale: string;
  title: string;
  hint: string;
  action: string;
  failed: string;
  enable?: (key: string) => Promise<unknown>;
  onTurnedOn: () => void;
}) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const key = useRef<PendingKey | undefined>(undefined);
  return (
    <EmptyState title={title} hint={hint}>
      {enable ? (
        <button
          type="button"
          className="sk-btn sk-btn--secondary"
          aria-busy={state === "busy" || undefined}
          onClick={() => {
            if (state === "busy") return;
            key.current = keyFor(key.current, "enable");
            setState("busy");
            enable(key.current.key).then(onTurnedOn, () => setState("failed"));
          }}
        >
          {action}
        </button>
      ) : null}
      {state === "failed" ? (
        <ErrorNotice locale={locale} placement="row" message={failed} />
      ) : null}
    </EmptyState>
  );
}
