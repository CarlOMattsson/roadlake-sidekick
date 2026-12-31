import { expect, type FrameLocator, type Page } from "@playwright/test";

import type { ToolInputs, ToolResults } from "@/lib/mcp/tool-results.generated";
import { callTool, seed, uniqueTitle } from "./real-backend";

// The assistant's side of a triage run, played with its own tools, and the presses on the review that two specs share.

export type Verdict = ToolInputs["submit_triage_verdicts"]["verdicts"][number];
export type Task = {
  id: string;
  title: string;
  status: string;
  version: number;
};

/** The Task as the server has it; undefined once it is archived, which get_task does not show. */
export const read = async (id: string) =>
  (await callTool("get_task", { task_id: id })).structuredContent!
    .task as Task & {
    due_at: string | null;
    not_before: string | null;
  };

/** A run of every open Task, gone through twice with these verdicts; every other Task of the shared database is kept. */
export async function investigated(
  verdicts: Record<string, Partial<Verdict>>,
): Promise<string> {
  const { run } =
    await seed<ToolResults["start_triage_run"]>("start_triage_run");
  const runId = run!.id;
  for (const pass_number of [1, 2])
    for (;;) {
      const batch = (
        await callTool("get_triage_batch", {
          run_id: runId,
          pass_number,
          limit: 3,
        })
      ).structuredContent as ToolResults["get_triage_batch"];
      if (batch.rows.length === 0) break;
      const { results } = await seed<ToolResults["submit_triage_verdicts"]>(
        "submit_triage_verdicts",
        {
          run_id: runId,
          pass_number,
          verdicts: batch.rows.map((row) => ({
            item_id: row.item_id,
            seen: row.seen,
            verdict: "keep",
            short: "Fortfarande aktuell",
            evidence: "Påhittat underlag för provet.",
            still_open: true,
            doubts: [],
            ...verdicts[row.task_id],
          })),
        },
      );
      expect(results.filter((one) => !one.recorded)).toEqual([]);
    }
  const ended = await seed<ToolResults["submit_triage_verdicts"]>(
    "submit_triage_verdicts",
    { run_id: runId, pass_number: 2, verdicts: [], finish: true },
  );
  expect(ended.run.state).toBe("ready");
  return runId;
}

export const make = async (label: string) =>
  (await seed<{ task: Task }>("create_task", { title: uniqueTitle(label) }))
    .task;

/** What the review stands in: the page itself, or the app's frame in the simulated host. */
type Shown = Page | FrameLocator;

/** A press decides what has stood on screen for a moment, never what just came up. */
export const stands = (page: Page) => page.waitForTimeout(650);

/** Approves the `count` rows that the chapter offers together: the examples, and the second question. */
export async function approveGroup(page: Page, shown: Shown, count: number) {
  const button = (name: string) => shown.getByRole("button", { name });
  await stands(page);
  await button(`Godkänn de ${count}`).click();
  await expect(shown.locator("[data-triage-example]")).toHaveCount(
    Math.min(count, 3),
  );
  await expect(button("Gå vidare")).not.toHaveAttribute("aria-disabled");
  await stands(page);
  await button("Gå vidare").click();
  await stands(page);
  await button(`Ja, godkänn ${count}`).click();
}

/** Ends the run with rows left undecided, so that the next one starts anew. */
export async function closeReview(page: Page, shown: Shown) {
  await stands(page);
  await shown.getByRole("button", { name: "Granskning", exact: true }).click();
  // First from the ⋯; then the foot of the review asks, and has the button that answers.
  const close = shown
    .getByRole("button", { name: "Avsluta granskningen" })
    .first();
  await close.click();
  await expect(shown.getByText(/Avsluta ändå\?$/)).toBeVisible();
  await stands(page);
  await close.click();
  await expect(shown.getByText("Granskningen är avslutad")).toBeVisible();
}
