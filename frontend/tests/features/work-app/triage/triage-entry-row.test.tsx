import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { TriageEntryRow } from "@/features/work-app/triage/triage-entry-row";
import { triageSv } from "@/features/work-app/triage/triage-sv-labels";
import { TriageServer } from "../../../fixtures/triage-server";

afterEach(cleanup);

function show(read: () => Promise<never>, active = true) {
  const onRoute = vi.fn();
  const entry = { read, labels: triageSv };
  const row = (shown: boolean, refreshKey = 0) => (
    <TriageEntryRow
      entry={entry}
      active={shown}
      refreshKey={refreshKey}
      hidden={false}
      onRoute={onRoute}
    />
  );
  const view = render(row(active));
  return { onRoute, view, row };
}
const answers = (server: TriageServer) =>
  vi.fn(() => Promise.resolve(server.overview() as never));

it("leads to the review while something is left to decide", async () => {
  const server = new TriageServer("ready");
  const { onRoute } = show(answers(server));
  await userEvent.click(
    await screen.findByRole("button", {
      name: "Granska Claudes förslag (120)",
    }),
  );
  expect(onRoute).toHaveBeenCalledWith({
    room: "work",
    view: "triage",
    id: server.run!.id,
  });
});

it("is not there without a run, before it is ready or when all is decided", async () => {
  const done = new TriageServer("ready");
  done.run!.proposed = 0;
  for (const server of [
    new TriageServer("none"),
    new TriageServer("investigating"),
    done,
  ]) {
    const read = answers(server);
    show(read);
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
  }
});

it("says nothing of a read that failed", async () => {
  const read = vi.fn(() => Promise.reject(new Error("no")));
  show(read);
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  expect(document.body.textContent).toBe("");
});

it("reads once when Work is shown and once for each change", async () => {
  const read = answers(new TriageServer("ready"));
  const { view, row } = show(read, false);
  expect(read).not.toHaveBeenCalled();
  view.rerender(row(true));
  view.rerender(row(true));
  expect(read).toHaveBeenCalledTimes(1);
  view.rerender(row(true, 1));
  expect(read).toHaveBeenCalledTimes(2);
  await screen.findByRole("button");
});
