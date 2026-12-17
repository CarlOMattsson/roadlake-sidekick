import { screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { fillLabel } from "@/features/work-app/agenda/agenda-undo";
import { workEn } from "@/features/work-app/shared/labels";
import type { WorkItemRecord } from "@/features/work-app/transport/transport";
import {
  makeTransport,
  renderAgenda,
  resetAgendaEnvironment,
  rowOf,
  task,
} from "@tests/helpers/agenda-view-fixtures";

// An open Task with open Steps says so in its meta line ("and 2 steps", after the Project), and its ring names them
// ("Mark … as done (and 2 steps)"), so the ticking is known to close the Steps too. The ring's behaviour is unchanged.

afterEach(resetAgendaEnvironment);

/** The open-Steps part of a row's meta line, or null when the row has none. */
function stepsPartOf(title: string): string | null {
  return rowOf(title).querySelector(".work-card-steps")?.textContent ?? null;
}

it("an open Task with open Steps shows them after its Project, and its ring names them", () => {
  const { transport } = makeTransport();
  const withSteps: WorkItemRecord = {
    ...task,
    project_title: "Kök",
    open_steps: 2,
  };
  renderAgenda([withSteps], transport);
  expect(stepsPartOf(task.title)).toBe(workEn.andSteps(2));
  expect(
    screen.getByRole("button", {
      name: fillLabel(workEn.agendaCompleteWithSteps(2), {
        title: task.title,
      }),
    }),
  ).toBeInTheDocument();
});

it("a Task with open Steps and no other meta says the count alone", () => {
  const { transport } = makeTransport();
  renderAgenda([{ ...task, open_steps: 1 }], transport);
  expect(stepsPartOf(task.title)).toBe(workEn.stepsCount(1));
});

it("no open Steps, or none counted, means no steps part and the plain ring name", () => {
  const { transport } = makeTransport();
  renderAgenda([{ ...task, project_title: "Kök", open_steps: 0 }], transport);
  expect(stepsPartOf(task.title)).toBeNull();
  expect(
    screen.getByRole("button", {
      name: fillLabel(workEn.agendaComplete, { title: task.title }),
    }),
  ).toBeInTheDocument();
});
