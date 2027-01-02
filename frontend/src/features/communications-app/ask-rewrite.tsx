import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { CopyInstruction } from "../mcp-apps/ui/copy-instruction";
import { heldByMatter, subscribeHeld } from "./held";
import type { CommunicationsLabels } from "./labels";
import type { ItemDetail } from "./transport";
import { useAskClaude } from "../mcp-apps/use-ask-claude";

/** What is being written to Claude, by matter (held.ts). */
const words = heldByMatter<string>();

/**
 * Asks Claude to change the reply, or to write one, from where the draft stands: the owner says how in a field, and the
 * words go to Claude with the matter's code, as a message where the host takes one and as an instruction to hand over
 * elsewhere. The new text comes back as a draft to review; an approval never survives it. The owner's words stay in the
 * field over a change of view until they have gone to Claude.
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
  const [tapped, setTapped] = useState(false);
  const held = useSyncExternalStore(subscribeHeld, () => words.get(item?.id));
  const how = held ?? "";
  const open = tapped || held !== undefined;
  const field = useRef<HTMLTextAreaElement>(null);
  const question = useAskClaude(sendMessage);
  // Sent: the words are Claude's now, and the next view starts with the button.
  const itemId = item?.id;
  const sent = useRef(false);
  useEffect(() => {
    sent.current = question.state === "asked";
  });
  useEffect(
    () => () => {
      if (sent.current && itemId !== undefined) words.set(itemId, undefined);
    },
    [itemId],
  );
  // Only after the tap: words that were kept come back without taking the focus or the scroll.
  useEffect(() => {
    if (!tapped) return;
    // The middle of the screen: at its foot the field would open under the decision that stands there.
    field.current?.focus({ preventScroll: true });
    field.current?.scrollIntoView?.({ block: "center" });
  }, [tapped]);
  if (!item) return null;
  const name = first ? t.askWrite : t.askChange;
  if (!open)
    return (
      <button
        type="button"
        className={`sk-btn sk-btn--quiet sk-btn--compact${first ? " comm-draft__last" : ""}`}
        onClick={() => setTapped(true)}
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
          onChange={(event) => {
            setTapped(true);
            words.set(item.id, event.currentTarget.value || undefined);
          }}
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
