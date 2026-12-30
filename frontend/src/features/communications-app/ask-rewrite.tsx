import { useEffect, useId, useRef, useState } from "react";

import { CopyInstruction } from "../mcp-apps/ui/copy-instruction";
import type { CommunicationsLabels } from "./labels";
import type { ItemDetail } from "./transport";
import { useAskClaude } from "../mcp-apps/use-ask-claude";

/**
 * Asks Claude to change the reply, or to write one, from where the draft stands: the owner says how in a field, and the
 * words go to Claude with the matter's code, as a message where the host takes one and as an instruction to hand over
 * elsewhere. The new text comes back as a draft to review; an approval never survives it.
 */
export function AskRewrite({
  labels,
  item,
  sendMessage,
  first = false,
}: {
  labels: CommunicationsLabels;
  item?: ItemDetail;
  sendMessage?: (text: string) => Promise<boolean>;
  /** There is no draft yet: Claude writes the first one. */
  first?: boolean;
}) {
  const t = labels.approval;
  const id = useId();
  const [open, setOpen] = useState(false);
  const [how, setHow] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const question = useAskClaude(sendMessage);
  useEffect(() => {
    if (!open) return;
    // The middle of the screen: at its foot the field would open under the decision that stands there.
    field.current?.focus({ preventScroll: true });
    field.current?.scrollIntoView?.({ block: "center" });
  }, [open]);
  if (!item) return null;
  const name = first ? t.askWrite : t.askChange;
  if (!open)
    return (
      <button
        type="button"
        className={`sk-btn sk-btn--quiet sk-btn--compact${first ? " comm-draft__last" : ""}`}
        onClick={() => setOpen(true)}
      >
        {name}
      </button>
    );
  const text = (first ? t.writeInstruction : t.changeInstruction)(
    item.title,
    how.trim(),
  );
  const { ask, state } = question;
  const code = t.matterCode(item.id);
  return (
    <div className="comm-rewrite">
      <label className="comm-field" htmlFor={id}>
        <span className="comm-field__label">
          {first ? t.howWrite : t.howChange}
        </span>
        <textarea
          id={id}
          ref={field}
          className="comm-textarea"
          rows={2}
          maxLength={600}
          value={how}
          onChange={(event) => setHow(event.currentTarget.value)}
        />
      </label>
      {state === "asked" ? (
        <p className="comm-hint" role="status">
          {t.asked}
        </p>
      ) : ask ? (
        <button
          type="button"
          className="sk-btn sk-btn--secondary sk-btn--compact"
          disabled={state === "asking" || (!first && how.trim() === "")}
          onClick={() => ask(`${text} ${code}`)}
        >
          {name}
        </button>
      ) : first || how.trim() ? (
        <CopyInstruction
          text={text}
          reference={{ code, note: t.matterCodeNote }}
          locale={labels.dateLocale}
          action={name}
        />
      ) : null}
      {state === "failed" ? (
        <p className="comm-row-error" role="alert">
          {t.askFailed}
        </p>
      ) : null}
    </div>
  );
}
