/**
 * The task form's choice to take along the text of a notification: off until the owner turns it on, then theirs to
 * edit. The line under it says what the note will say about where the words came from.
 */
import { useId } from "react";

import { Switch } from "@/features/mcp-apps/ui/switch";
import { NOTICE_CONTEXT_MAX, noticeNote } from "./notice-task";
import type { ShareLabels } from "./share-labels";

export function NoticeContextField({
  labels,
  include,
  context,
  disabled,
  onInclude,
  onContext,
}: {
  labels: ShareLabels;
  include: boolean;
  context: string;
  disabled: boolean;
  onInclude: (include: boolean) => void;
  onContext: (context: string) => void;
}) {
  const id = useId();
  // With the text in the note only its first line is news here: the rest is in the field above.
  const marked = noticeNote(labels, { include, context }).split("\n")[0]!;
  return (
    <div className="mobile-share__field">
      <div className="mobile-share__choice">
        <span aria-hidden="true">{labels.noticeInclude}</span>
        <Switch
          label={labels.noticeInclude}
          checked={include}
          disabled={disabled}
          onChange={onInclude}
        />
      </div>
      {include ? (
        <textarea
          id={`${id}-context`}
          className="mobile-share__context"
          aria-label={labels.noticeContextLabel}
          aria-describedby={`${id}-note`}
          rows={5}
          maxLength={NOTICE_CONTEXT_MAX}
          autoComplete="off"
          value={context}
          disabled={disabled}
          onChange={(event) => onContext(event.target.value)}
        />
      ) : null}
      <p id={`${id}-note`} className="mobile-share__note">
        {labels.noticeNoteSays(marked)}
      </p>
    </div>
  );
}
