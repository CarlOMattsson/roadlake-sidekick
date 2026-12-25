import { MessageBox } from "../../mcp-apps/ui/message-box";
import { useArrival } from "../../mcp-apps/ui/use-arrival";
import type { WorkLabels } from "../shared/labels";
import { changedLabelsFor } from "./task-changed-labels";
import { taskChanges } from "./task-changes";
import type { useTaskChanged } from "./use-task-changed";

/**
 * The notice after a write the server refused because the Task had changed: that nothing was saved, and what changed,
 * line by line. It takes the focus and comes to the top of the view, and stays until the Task is written again or left.
 */
export function TaskChangedNotice({
  changed,
  labels: t,
}: {
  changed: NonNullable<ReturnType<typeof useTaskChanged>["shown"]>;
  labels: WorkLabels;
}) {
  const words = changedLabelsFor(t.dateLocale);
  const arrival = useArrival<HTMLDivElement>(changed.was, "start");
  return (
    <div ref={arrival} tabIndex={-1} className="work-task-changed">
      <MessageBox
        severity="warning"
        title={words.title}
        details={taskChanges(changed.was, changed, t)}
      >
        {changed.editing ? words.editBody : words.writeBody}
      </MessageBox>
    </div>
  );
}
