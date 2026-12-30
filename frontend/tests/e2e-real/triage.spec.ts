import { expect, test } from "@playwright/test";

import type { ToolInputs, ToolResults } from "@/lib/mcp/tool-results.generated";
import { callTool, openRealApp, seed, uniqueTitle } from "./real-backend";

// The review of a triage run with the server as the judge: the assistant's side is played with its own tools (start,
// the batches, the verdicts), and every decision is made in the app. What the Tasks are afterwards is read from the server.

type Verdict = ToolInputs["submit_triage_verdicts"]["verdicts"][number];
type Task = { id: string; title: string; status: string };

/** The Task as the server has it; undefined once it is archived, which get_task does not show. */
const read = async (id: string) =>
  (await callTool("get_task", { task_id: id })).structuredContent!
    .task as Task & {
    due_at: string | null;
    not_before: string | null;
  };

test("a run is investigated, reviewed in the app and taken back exactly", async ({
  page,
}) => {
  test.slow();
  const make = async (label: string) =>
    (await seed<{ task: Task }>("create_task", { title: uniqueTitle(label) }))
      .task;
  const kettle = await make("Köp vattenkokare");
  const boat = await make("Måla båten");
  const lamp = await make("Laga lampan");
  const lampAgain = await make("Laga lampan igen");
  const choir = await make("Svara kören");
  /** What the assistant makes of each; every other Task of the shared database is kept. */
  const verdicts: Record<string, Partial<Verdict>> = {
    [kettle.id]: {
      verdict: "done",
      reason: "already_answered",
      short: "Kvittot kom i juni",
      still_open: false,
      sources: [
        {
          kind: "mail",
          title: "Kvitto",
          url: "https://mail.example.com/receipt",
        },
      ],
    },
    [boat.id]: {
      verdict: "drop",
      reason: "no_longer_relevant",
      short: "Båten är såld",
      still_open: false,
    },
    [lampAgain.id]: {
      verdict: "merge",
      reason: "replaced",
      short: "Samma lampa",
      still_open: false,
      merge_into_task_id: lamp.id,
    },
    [choir.id]: { verdict: "question", short: "Vill du fortfarande?" },
  };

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

  const { app, failures } = await openRealApp(page, {
    tool: "get_triage_run",
    args: { run_id: runId },
  });
  const row = (task: Task) =>
    app.locator("[data-triage-row]", { hasText: task.title }).first();
  /** A press decides what has stood on screen for a moment, never what just came up. */
  const stands = () => page.waitForTimeout(650);
  /** Goes through the chapters to the one that holds the Task, and opens its row. */
  const open = async (task: Task) => {
    await app.locator(".triage-picker").click();
    const count = await app.getByRole("menuitemradio").count();
    for (let at = 0; at < count; at += 1) {
      if (at > 0) await app.locator(".triage-picker").click();
      await app.getByRole("menuitemradio").nth(at).click();
      await expect(app.locator("[data-triage-toggle]").first()).toBeVisible();
      if (await row(task).count()) break;
    }
    if (!(await row(task).getAttribute("data-open")))
      await row(task).locator("[data-triage-toggle]").click();
    await expect(row(task)).toContainText("Claudes bedömningar");
    await stands();
  };
  const settledAs = (task: Task, outcome: string) =>
    expect(row(task).locator(".triage-row__outcome")).toContainText(outcome);

  await open(kettle);
  await expect(row(kettle)).toContainText("mail.example.com");
  await row(kettle)
    .getByRole("button", { name: /^Godkänn/ })
    .click();
  await settledAs(kettle, "Klar");
  expect((await read(kettle.id))?.status).toBe("completed");

  await open(boat);
  await page.keyboard.press("e");
  await page.keyboard.press("7");
  await stands();
  await app.getByLabel("Annan dag").fill("2027-01-15");
  await app.getByRole("button", { name: "Flytta", exact: true }).click();
  await settledAs(boat, "Flyttad");
  expect(
    (await read(boat.id))?.not_before ?? (await read(boat.id))?.due_at,
  ).toContain("2027-01-15");

  await open(lampAgain);
  const taskPage = row(lampAgain).getByRole("button", {
    name: "Öppna uppgiften",
  });
  await expect(taskPage).toBeVisible();
  await row(lampAgain)
    .getByRole("button", { name: /^Godkänn/ })
    .click();
  await settledAs(lampAgain, "Ihopslagen");
  expect(await read(lampAgain.id)).toBeUndefined();
  // The server has no page for an archived Task, so the row offers none.
  await row(lampAgain).locator("[data-triage-toggle]").click();
  await expect(row(lampAgain).locator(".triage-claude")).toBeVisible();
  await expect(taskPage).toHaveCount(0);
  expect((await read(lamp.id))?.status).toBe(lamp.status);

  await open(choir);
  await page.keyboard.press("5");
  await settledAs(choir, "Behållen");

  await open(kettle);
  await row(kettle)
    .getByRole("button", { name: `Ångra: ${kettle.title}` })
    .click();
  await expect(row(kettle).locator(".triage-row__outcome")).toHaveCount(0);
  expect((await read(kettle.id))?.status).toBe(kettle.status);
  await stands();
  // The ticket of the row taken back is new: it can be decided again.
  await row(kettle)
    .getByRole("button", { name: /^Avslå/ })
    .click();
  await settledAs(kettle, "Avslagen");
  expect((await read(kettle.id))?.status).toBe(kettle.status);
  expect(failures).toEqual([]);
});
