import { useEffect, useId, useRef } from "react";
import { OutOfMemoryIcon } from "./entry-memory";
import type { JournalLabels } from "./labels";
import "./entry.css";

/**
 * The choice, while an entry is written, to keep it out of memory from its first save. The words and the crossed-out eye
 * are those of a saved entry's menu and marker (entry-trash.tsx, entry-memory.tsx), in the family's pressed chip, which
 * is ticked while the choice is made (`aria-pressed`). What the choice means stands under it from the press, so it is
 * read before the save, and comes into view where the page is short; assistive technology has it as the button's
 * description from the start.
 */
export function KeepOutOfMemoryChoice({
  labels: t,
  checked,
  disabled,
  onChange,
}: {
  labels: Pick<JournalLabels, "entryKeepOutOfMemory" | "entryKeepOutMeaning">;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const meaningId = useId();
  const root = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    // At the foot (a bar that stays) it is in view already, and nothing moves.
    const box = root.current;
    if (
      pressed.current &&
      checked &&
      box &&
      box.getBoundingClientRect().bottom > window.innerHeight
    )
      box.scrollIntoView?.({ block: "nearest" });
    pressed.current = false;
  }, [checked]);
  return (
    <div ref={root} className="journal-keep-out">
      <button
        type="button"
        className="sk-chip"
        aria-pressed={checked}
        aria-describedby={meaningId}
        disabled={disabled}
        onClick={() => {
          pressed.current = true;
          onChange(!checked);
        }}
      >
        <OutOfMemoryIcon size={16} />
        {t.entryKeepOutOfMemory}
      </button>
      <p id={meaningId} className="journal-keep-out__meaning" hidden={!checked}>
        {t.entryKeepOutMeaning}
      </p>
    </div>
  );
}
