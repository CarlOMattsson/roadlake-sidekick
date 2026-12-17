import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { receiptText } from "@tests/helpers/receipt-bar";
import {
  aiStep,
  aiTransport,
  ownerStep,
  plan,
} from "@tests/helpers/ai-plan-fixtures";
import { taskA } from "@tests/helpers/work-app-fixtures";
import { WorkView } from "@/features/work-app/view/work-view";
import { aiLabelsEn } from "@/features/work-app/ai/ai-labels";
import {
  workEn,
  workSv,
  type WorkLabels,
} from "@/features/work-app/shared/labels";
import type {
  WorkStep,
  WorkTransport,
} from "@/features/work-app/transport/transport";

// A Step's tick and its Ångra give back exactly what was there, and a Claude Step's box
// means one thing only: the owner did the Step, and Claude will not. Simulated-host tests (the Task view with a
// fake transport), not tests in a real Claude or Android host.

const undoInBar = () =>
  within(document.querySelector(".sk-receipt-slot") as HTMLElement).getByRole(
    "button",
    { name: workEn.agendaUndo },
  );

/** The Task view of taskA in the given words. */
function rootTask(work: WorkTransport, t: WorkLabels = workEn) {
  return (
    <WorkView
      transport={work}
      initial={{ kind: "task", id: taskA.id }}
      labels={t}
    />
  );
}

/** A transport whose Step writes answer the Step as written, one version on. */
function stepsHost(steps: WorkStep[], planned = plan()) {
  return aiTransport(
    {
      getAiPlan: vi.fn().mockResolvedValue({ plan: planned }),
      completeTaskStep: vi.fn((id: string, version: number) =>
        Promise.resolve({
          step: {
            ...steps.find((step) => step.id === id)!,
            status: "completed",
            version: version + 1,
          },
        }),
      ),
      updateTaskStep: vi.fn(
        (id: string, version: number, changes: { status: string }) =>
          Promise.resolve({
            step: {
              ...steps.find((step) => step.id === id)!,
              ...changes,
              version: version + 1,
            },
          }),
      ),
    },
    steps,
  );
}

it("Ångra of a tick gives an in-progress Step its status back, not to do", async () => {
  const user = userEvent.setup();
  const going: WorkStep = { ...ownerStep, status: "in_progress" };
  const host = stepsHost([going]);
  render(rootTask(host));
  // An open Step in progress says so in its check's name ("Ring Anna, In progress").
  await user.click(
    await screen.findByRole("checkbox", {
      name: new RegExp(
        `^${ownerStep.title},\\s*${workEn.taskStatus.in_progress}$`,
      ),
    }),
  );
  await waitFor(() =>
    expect(receiptText()).toBe(`${workEn.stepDone}: ${ownerStep.title}`),
  );
  await user.click(undoInBar());
  await waitFor(() => expect(host.updateTaskStep).toHaveBeenCalledTimes(1));
  expect(host.updateTaskStep).toHaveBeenCalledWith(
    ownerStep.id,
    2,
    { status: "in_progress" },
    expect.any(String),
  );
});

it("unticking a done Step opens it with the status it had before the tick", async () => {
  const user = userEvent.setup();
  const done: WorkStep = {
    ...ownerStep,
    status: "completed",
    status_before_completion: "blocked",
  };
  const host = stepsHost([done]);
  render(rootTask(host));
  await user.click(
    await screen.findByRole("checkbox", { name: ownerStep.title }),
  );
  await waitFor(() => expect(host.updateTaskStep).toHaveBeenCalledTimes(1));
  expect(host.updateTaskStep).toHaveBeenCalledWith(
    ownerStep.id,
    1,
    { status: "blocked" },
    expect.any(String),
  );
});

describe.each([
  ["English", workEn],
  ["Swedish", workSv],
] as const)("A Claude Step's box (%s)", (_name, t: WorkLabels) => {
  const ready: WorkStep = { ...aiStep, ai_status: "ready" };

  it("says under the list and on the box that a tick is the owner's own, and the receipt says so", async () => {
    const user = userEvent.setup();
    const host = stepsHost([ownerStep, ready]);
    render(rootTask(host, t));
    const box = await screen.findByRole("checkbox", { name: /^Sök fram/ });
    expect(box.getAttribute("aria-description")).toContain(t.aiStepTickHint);
    expect(screen.getByText(t.aiStepTick)).toBeInTheDocument();
    // An owner Step's box says nothing of Claude.
    expect(
      screen
        .getByRole("checkbox", { name: ownerStep.title })
        .getAttribute("aria-description") ?? "",
    ).not.toContain(t.aiStepTickHint);
    await user.click(box);
    await waitFor(() =>
      expect(receiptText()).toBe(`${t.stepDoneByYou}: ${aiStep.title}`),
    );
    expect(host.completeTaskStep).toHaveBeenCalledTimes(1);
  });

  it.each(["running", "to_review"] as const)(
    "draws no box while the Step is %s: its run has its own actions",
    async (state) => {
      render(
        rootTask(stepsHost([ownerStep, { ...aiStep, ai_status: state }]), t),
      );
      await screen.findByRole("checkbox", { name: ownerStep.title });
      expect(screen.queryByRole("checkbox", { name: /^Sök fram/ })).toBeNull();
      expect(screen.queryByText(t.aiStepTick)).toBeNull();
    },
  );
});

it("words the Claude tick in Swedish and English", () => {
  expect(workSv.stepDoneByYou).toBe("Gjort av dig");
  expect(workEn.stepDoneByYou).toBe("Done by you");
  expect(workSv.aiStepTick).toBe(
    "Bockar du av ett Claude-steg räknas det som gjort av dig. Claude gör det då inte.",
  );
  expect(workEn.aiStepTick).toBe(
    "Ticking a Claude step marks it as done by you. Claude then won’t do it.",
  );
  expect(aiLabelsEn.confirmOnPhone).toBe(
    "Confirmed with your phone’s screen lock.",
  );
});
