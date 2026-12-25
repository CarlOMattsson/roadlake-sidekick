import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  workEn,
  workSv,
  type WorkLabels,
} from "@/features/work-app/shared/labels";
import type { WorkTask } from "@/features/work-app/transport/transport";
import { WorkView } from "@/features/work-app/view/work-view";
import {
  projectA,
  projectTask,
  transport,
} from "@tests/helpers/work-app-fixtures";

// The Project of an open Task is named under its title and one tap away, without the place row being opened.
// Simulated host, not a real one.

function open(
  task: WorkTask,
  labels: WorkLabels = workSv,
  supportsTool?: (name: string) => boolean,
) {
  const work = transport({ getTask: vi.fn().mockResolvedValue({ task }) });
  render(
    <WorkView
      transport={work}
      initial={{ kind: "task", id: task.id }}
      labels={labels}
      supportsTool={supportsTool}
    />,
  );
  return work;
}
const named = { ...projectTask, project_title: projectA.title };

describe("the Project under a Task's title", () => {
  it.each([
    ["Swedish", workSv, `Öppna ${projectA.title}`],
    ["English", workEn, `Open ${projectA.title}`],
  ])("opens the Project with one tap (%s)", async (_name, labels, name) => {
    const work = open(named, labels);
    const link = await screen.findByRole("button", { name });
    expect(link).toHaveTextContent(projectA.title);
    await userEvent.setup().click(link);
    await waitFor(() =>
      expect(work.getProject).toHaveBeenCalledWith(projectA.id),
    );
  });

  it.each([
    ["the Task is in no Project", { ...projectTask, project_id: null }],
    ["the Project's name is not known", projectTask],
  ])("is not drawn when %s", async (_name, task) => {
    open(task);
    await screen.findByRole("heading", { level: 2, name: task.title });
    expect(screen.queryByRole("button", { name: /^Öppna / })).toBeNull();
  });

  it("is not drawn where the host cannot open a Project", async () => {
    open(named, workSv, (name) => name !== "get_project");
    await screen.findByRole("heading", { level: 2, name: named.title });
    expect(screen.queryByRole("button", { name: /^Öppna / })).toBeNull();
  });
});
