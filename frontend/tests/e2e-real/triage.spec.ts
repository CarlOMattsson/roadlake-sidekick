import { expect, test } from "@playwright/test";

import type { ToolInputs, ToolResults } from "@/lib/mcp/tool-results.generated";
import { callTool, openRealApp, seed, uniqueTitle } from "./real-backend";

// The review of a triage run with the server as the judge: the assistant's side is played with its own tools (start,
// the batches, the verdicts), and every decision is made in the app. What the Tasks are afterwards is read from the server.

type Verdict = ToolInputs["submit_triage_verdicts"]["verdicts"][number];
type Task = { id: string; title: string; status: string; version: number };

/** The Task as the server has it; undefined once it is archived, which get_task does not show. */
const read = async (id: string) =>
  (await callTool("get_task", { task_id: id })).structuredContent!
    .task as Task & {
    due_at: string | null;
    not_before: string | null;
  };

/** A run of every open Task, gone through twice with these verdicts; every other Task of the shared database is kept. */
async function investigated(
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

const make = async (label: string) =>
  (await seed<{ task: Task }>("create_task", { title: uniqueTitle(label) }))
    .task;

test("a run is investigated, reviewed in the app and taken back exactly", async ({
  page,
}) => {
  test.slow();
  const kettle = await make("Köp vattenkokare");
  const boat = await make("Måla båten");
  const lamp = await make("Laga lampan");
  const lampAgain = await make("Laga lampan igen");
  const choir = await make("Svara kören");
  /** What the assistant makes of each. */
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

  const runId = await investigated(verdicts);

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
  // The run is closed, so that the next one starts anew; what was not decided stays as it is.
  await stands();
  await app.getByRole("button", { name: "Granskning", exact: true }).click();
  const close = app.getByRole("button", { name: "Avsluta granskningen" });
  await close.click();
  await expect(app.getByText(/Avsluta ändå\?$/)).toBeVisible();
  await stands();
  await close.click();
  await expect(app.getByText("Granskningen är avslutad")).toBeVisible();
  expect(failures).toEqual([]);
});

test("a group is approved on a computer, stopped by a change and taken back", async ({
  page,
}) => {
  test.slow();
  const answered = {
    reason: "already_answered",
    short: "Svaret har kommit",
    still_open: false,
    sources: [
      { kind: "mail", title: "Svar", url: "https://mail.example.com/reply" },
    ],
  } satisfies Partial<Verdict>;
  const ferry = await make("Boka färjan");
  const piano = await make("Stäm pianot");
  const fence = await make("Olja staketet");
  const keys = await make("Lämna nycklarna");
  const runId = await investigated({
    [ferry.id]: { ...answered, verdict: "done" },
    [piano.id]: { ...answered, verdict: "done" },
    [fence.id]: { ...answered, verdict: "drop" },
    // Signs that it is still open: the owner has to look at this one alone.
    [keys.id]: { ...answered, verdict: "done", still_open: true },
  });
  const { app, failures } = await openRealApp(page, {
    tool: "get_triage_run",
    args: { run_id: runId },
    computer: { width: 1280, height: 800 },
  });
  const stands = () => page.waitForTimeout(650);
  const button = (name: string | RegExp) => app.getByRole("button", { name });
  const states = () =>
    Promise.all(
      [ferry, piano, fence, keys].map(
        async ({ id }) => (await read(id))?.status ?? "archived",
      ),
    );
  const before = await states();
  await expect(button(/^Godkänn de/)).toHaveCount(0);
  await app
    .locator(".triage-rail__item", { hasText: "Redan besvarade" })
    .first()
    .click();
  await expect(button("Godkänn de 3")).toBeVisible();
  const ask = async (count: number) => {
    await stands();
    await button(`Godkänn de ${count}`).click();
    await expect(app.locator("[data-triage-example]")).toHaveCount(
      Math.min(count, 3),
    );
    await expect(button("Gå vidare")).not.toHaveAttribute("aria-disabled");
    await stands();
    await button("Gå vidare").click();
    await stands();
    await button(`Ja, godkänn ${count}`).click();
  };

  await ask(3);
  await expect(app.getByText("3 godkända tillsammans")).toBeVisible();
  expect(await states()).toEqual([
    "completed",
    "completed",
    "archived",
    before[3],
  ]);

  // The owner changes one of them afterwards: nothing is taken back until they have said that it may stay.
  const changed = await read(piano.id);
  await seed("update_task", {
    task_id: piano.id,
    version: changed.version,
    changes: { title: `${piano.title} före jul` },
  });
  await stands();
  await button("Ångra alla 3").click();
  await expect(app.locator(".triage-met")).toContainText("Inget ångrades.");
  await expect(app.locator(".triage-met")).toContainText(piano.title);
  expect((await states())[0]).toBe("completed");
  await stands();
  await button("Ångra de andra 2").click();
  await expect(app.locator(".triage-met")).toContainText("2 är som förut.");
  expect(await states()).toEqual([
    before[0],
    "completed",
    before[2],
    before[3],
  ]);

  // The two that are back can be approved again, but not when one changes while the owner looks at them.
  await stands();
  await button("Godkänn de 2").click();
  await expect(button("Gå vidare")).not.toHaveAttribute("aria-disabled");
  await stands();
  await button("Gå vidare").click();
  await stands();
  const seen = await read(ferry.id);
  await seed("update_task", {
    task_id: ferry.id,
    version: seen.version,
    changes: { title: `${ferry.title} till våren` },
  });
  await button("Ja, godkänn 2").click();
  await expect(
    app
      .getByRole("heading", { name: "Inget ändrades" })
      .or(app.getByText(/Något har ändrats sedan du öppnade gruppen/)),
  ).toBeVisible();
  expect((await states()).slice(2)).toEqual([before[2], before[3]]);
  expect((await read(ferry.id))?.status).toBe(before[0]);
  expect(failures).toEqual([]);
});
