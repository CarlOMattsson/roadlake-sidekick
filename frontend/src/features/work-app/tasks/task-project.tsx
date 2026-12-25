import { ChevronRightIcon, FolderIcon } from "../../mcp-apps/ui/icons";
import { placeOf } from "../hierarchy/group-choices";
import type { WorkLabels } from "../shared/labels";
import type { WorkFrame, WorkTask } from "../transport/transport";
import { taskPlaceLabelsFor } from "./task-place-labels";

/**
 * The Project drawn as a link under the Task's title: one whose name came with the Task, on a host that can open it.
 * The `place` row leaves out its own open link for it.
 */
export function linkedProject(
  task: WorkTask,
  projectOpenable: boolean,
): { id: string; name: string } | null {
  const place = placeOf(task);
  return projectOpenable && place?.kind === "project" && task.project_title
    ? { id: place.id, name: task.project_title }
    : null;
}

/**
 * The Project the Task belongs to, under its title: the folder, its name and ›, one tap from its page. The `place` row
 * is where the Task is moved.
 */
export function TaskProject({
  project,
  labels: t,
  onOpen,
}: {
  project: { id: string; name: string };
  labels: WorkLabels;
  onOpen: (frame: WorkFrame, label?: string) => void;
}) {
  const { id, name } = project;
  return (
    <button
      type="button"
      className="sk-btn--open work-task-project"
      aria-label={taskPlaceLabelsFor(t.dateLocale).open(name)}
      onClick={() => onOpen({ kind: "project", id }, name)}
    >
      <FolderIcon />
      <span>{name}</span>
      <ChevronRightIcon />
    </button>
  );
}
