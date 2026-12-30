import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { callTool, openRealApp } from "./real-backend";

// Health data from the owner's yes on the phone to its deletion. The phone's side is its own HTTP routes with a paired
// phone's token, the requests its plugin makes (there is no Android and no Health Connect here); Claude's side is the
// built app and the same tools the model calls. What is stored is never enough for Claude to read it, and what the
// owner takes back leaves the open page.

const DAY_MS = 24 * 3600 * 1000;
/** The owner's calendar day so many days ago, in the test server's zone. */
const day = (ago = 0) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(
    Date.now() - ago * DAY_MS,
  );

async function phone<T>(
  method: "GET" | "PUT" | "POST" | "DELETE",
  path: string,
  body?: object,
): Promise<T> {
  const response = await fetch(
    `${process.env.E2E_BACKEND_URL}/companion/v1/health/${path}`,
    {
      method,
      headers: {
        Authorization: `Bearer ${process.env.E2E_BACKEND_PHONE_TOKEN}`,
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      body: body && JSON.stringify(body),
    },
  );
  const answer = await response.text();
  if (!response.ok)
    throw new Error(`${method} ${path}: HTTP ${response.status} ${answer}`);
  return JSON.parse(answer) as T;
}

/** The owner's yes to one purpose on the phone, and the id every upload under it carries. */
async function allow(purpose: string): Promise<string> {
  const { consent_version: version } = await phone<{ consent_version: number }>(
    "GET",
    "consents",
  );
  const { consent } = await phone<{ consent: { consent_id: string } }>(
    "PUT",
    `consents/${purpose}`,
    { version },
  );
  return consent.consent_id;
}

async function store(category: string, value: number, basis: string) {
  await phone("PUT", `summaries/${category}`, {
    consent_id: await allow(category),
    rows: [
      {
        day: day(),
        value,
        basis,
        source: "com.example.watch",
        read_at: new Date().toISOString(),
      },
    ],
  });
}

const read = async () => {
  const { isError, structuredContent } = await callTool("get_health");
  return isError
    ? { refused: structuredContent?.reason }
    : { parts: Object.keys(structuredContent ?? {}) };
};

test("Claude reads health only while the owner shares it, and what is deleted is gone", async ({
  page,
}) => {
  test.setTimeout(90_000);
  expect(await read()).toEqual({ refused: "not_shared" });
  await store("sleep", 432, "time_asleep");
  await store("steps", 5200, "total");
  await allow("check_ins");
  // Stored on the server is not shared with Claude, and the refusal does not tell the difference.
  expect(await read()).toEqual({ refused: "not_shared" });

  const { app, failures } = await openRealApp(page, { tool: "get_start" });
  /** Start stands hidden behind Hälsa, with a line of its own. */
  const shown = { visible: true };
  const measured = app.getByRole("heading", { name: "Uppmätt" });
  const line = app.getByRole("button", { name: /^Sömn i natt: 7 h 12 min/ });
  const share = (name: string) => app.getByRole("switch", { name });
  const openHealth = async () => {
    await app.getByRole("button", { name: /^Fler val/ }).click();
    await app.getByRole("button", { name: "Hälsa", exact: true }).click();
  };
  const back = () => app.getByRole("button", { name: /^Tillbaka/ }).click();
  await openHealth();
  await expect(line).toHaveCount(0);
  await expect(app.getByRole("switch")).toHaveCount(2);
  await expect(measured).toHaveCount(0);

  await share("Låt Claude läsa det som mäts").click();
  await expect(measured).toBeVisible();
  await expect(app.getByText("7 h 12 min").filter(shown).first()).toBeVisible();
  expect((await read()).parts).toContain("measured");
  expect((await read()).parts).not.toContain("check_ins");
  await share("Låt Claude läsa dina svar").click();

  // The two questions of the present part of the day, answered one after the other.
  await app.getByRole("button", { name: "Hur är läget?" }).click();
  const question = app.getByRole("group");
  for (let left = 2; left > 0; left--) {
    const name = await question.getAttribute("aria-label");
    await question.getByRole("button").nth(3).click();
    if (left > 1)
      await expect(question).not.toHaveAttribute("aria-label", name ?? "");
  }
  await expect
    .poll(async () => {
      const { check_ins } = await phone<{
        check_ins: { day: string; answers: Record<string, number> }[];
      }>("GET", "check-ins");
      return check_ins.map((row) => [row.day, Object.values(row.answers)]);
    })
    .toEqual([[day(), [4, 4]]]);
  expect((await read()).parts).toContain("check_ins");

  await back();
  await expect(measured).toBeVisible();
  await expect(app.getByRole("heading", { name: "Dina svar" })).toBeVisible();
  await share("Låt Claude läsa det som mäts").click();
  await expect(measured).toHaveCount(0);
  expect((await read()).parts).not.toContain("measured");
  await back();
  await expect(
    app.getByRole("button", { name: "Hur är läget?" }),
  ).toBeVisible();
  await expect(line).toHaveCount(0);
  await openHealth();
  await share("Låt Claude läsa det som mäts").click();
  await expect(measured).toBeVisible();
  await back();
  await expect(line).toBeVisible();

  // A pause keeps the answers, takes no new one, and leaves no way to a question that would be refused.
  await phone("POST", "consents/check_ins/pause", { paused: true });
  await openHealth();
  await expect(app.getByText(/^Frågorna är pausade/)).toBeVisible();
  await expect(app.getByRole("heading", { name: "Dina svar" })).toBeVisible();
  await expect(app.getByRole("button", { name: "Hur är läget?" })).toHaveCount(
    0,
  );
  await back();
  await phone("POST", "consents/check_ins/pause", { paused: false });

  await phone("DELETE", "consents/sleep");
  await phone("DELETE", `check-ins/${day()}`);
  await line.click();
  await expect(app.getByText("5 200 steg").filter(shown).first()).toBeVisible();
  await expect(app.getByText("7 h 12 min").filter(shown)).toHaveCount(0);
  await expect(app.getByRole("heading", { name: "Dina svar" })).toHaveCount(0);
  expect(failures).toEqual([]);
});
