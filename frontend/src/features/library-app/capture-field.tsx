import { useEffect, useId, useRef, useState } from "react";

import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { buttonClass } from "../mcp-apps/ui/button";
import type { LibraryItemResult } from "./contract";
import type { LibraryLabels } from "./labels";
import { captureOf, type LibraryTransport } from "./transport";

/**
 * The + of the room: one field that takes a link, a text, or a link with a text under it, so nothing has to be chosen
 * first. Enter saves and Shift+Enter makes a new line, as in the chat; Esc closes. What is saved goes to the server as
 * it was pasted: the app never opens the address. A save that failed keeps the text and its idempotency key.
 */
export function CaptureField({
  capture,
  t,
  onSaved,
  onClose,
}: {
  capture: NonNullable<LibraryTransport["capture"]>;
  t: LibraryLabels;
  onSaved: (result: LibraryItemResult | undefined) => void;
  onClose: () => void;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const key = useRef<PendingKey | undefined>(undefined);
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  useEffect(() => field.current?.focus(), []);
  const pasted = captureOf(text);
  const busy = state === "busy";
  const failed = state === "failed";

  function save() {
    if (!pasted || busy) return;
    key.current = keyFor(key.current, JSON.stringify(pasted));
    setState("busy");
    capture(pasted, key.current.key).then(onSaved, () => {
      setState("failed");
      field.current?.focus();
    });
  }

  return (
    <div className="lib-capture">
      <label className="sk-createfield__label" htmlFor={id}>
        {t.add}
      </label>
      <textarea
        id={id}
        ref={field}
        className="sk-createfield__input lib-capture__input"
        rows={2}
        placeholder={t.addPlaceholder}
        value={text}
        aria-describedby={`${id}-note`}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            save();
          } else if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
      />
      <p
        id={`${id}-note`}
        role={failed ? "alert" : undefined}
        className={failed ? "sk-error sk-error--row" : "sk-createfield__note"}
      >
        {failed ? t.saveFailed : t.addHint}
      </p>
      <div className="lib-capture__actions">
        <button
          type="button"
          className={buttonClass("primary", "sk-btn--compact")}
          aria-disabled={!pasted || busy || undefined}
          aria-busy={busy || undefined}
          onClick={save}
        >
          {busy ? t.saving : t.save}
        </button>
        <button
          type="button"
          className={buttonClass("quiet", "sk-btn--compact")}
          onClick={onClose}
        >
          {t.cancel}
        </button>
      </div>
    </div>
  );
}
