import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

import {
  controlEn,
  controlSv,
  type ControlLabels,
} from "@/features/control-app/labels";
import { trashItem } from "@tests/helpers/trash-item";
import { trashChange } from "@/features/control-app/trash-empty";
import { TrashView } from "@/features/control-app/trash-view";
import type {
  EmptyResult,
  TrashItem,
  TrashList,
  TrashTransport,
} from "@/features/control-app/transport";

const now = () => new Date("2026-11-01T10:00:00Z");

/** An error as the app client throws it: only the closed code is read by the view. */
function fail(code: string): Error {
  return Object.assign(new Error(code), { code });
}

const task: TrashItem = trashItem({
  kind: "task",
  id: "019f0000-0000-7000-8000-000000000101",
  label: "Förbered pitchen",
  version: 4,
});

const second: TrashItem = {
  ...task,
  id: "019f0000-0000-7000-8000-000000000103",
  label: "Boka lokal",
  version: 2,
};

const note: TrashItem = trashItem({
  kind: "journal_entry",
  id: "019f0000-0000-7000-8000-000000000102",
  label: "Kort dagbok",
  version: 2,
});

const goods: TrashItem = trashItem({
  kind: "shopping_item",
  id: "019f0000-0000-7000-8000-000000000104",
  label: "Mjölk",
  version: 1,
});

type Erase = (item: TrashItem, key: string) => Promise<unknown>;
type Empty = (key: string) => Promise<EmptyResult>;

/** What the transport answers when the list is read again; empty unless a test says otherwise. */
function makeTransport(
  options: {
    erase?: Mock<Erase> | null;
    empty?: Mock<Empty> | null;
    again?: TrashList;
    /** Answers to the first reads, in order, before `again` (emptying reads the list once before it removes). */
    reads?: TrashList[];
  } = {},
) {
  const erase =
    options.erase === null
      ? undefined
      : (options.erase ??
        vi.fn<Erase>(() => Promise.resolve({ removed: true })));
  const empty =
    options.empty === null
      ? undefined
      : (options.empty ??
        vi.fn<Empty>(() => Promise.resolve({ removed: 2, kept: 0 })));
  const reads = [...(options.reads ?? [])];
  const transport = {
    trash: vi.fn((): Promise<TrashList> =>
      Promise.resolve(
        reads.shift() ??
          options.again ?? { items: [], has_more: false, next_cursor: null },
      ),
    ),
    restore: vi.fn(() => Promise.resolve({})),
    ...(erase ? { erase } : {}),
    ...(empty ? { empty } : {}),
  } satisfies TrashTransport;
  return { transport, erase, empty };
}

function renderTrash(
  items: TrashItem[],
  transport: TrashTransport,
  labels: ControlLabels = controlSv,
  has_more = false,
) {
  return render(
    <TrashView
      initial={{
        items,
        has_more,
        next_cursor: has_more ? "page-2" : null,
      }}
      transport={transport}
      labels={labels}
      now={now}
      full
    />,
  );
}

afterEach(() => cleanup());

describe("Radera för gott on a task row", () => {
  it("asks first, names the task and that it cannot be undone, and calls nothing yet", async () => {
    const user = userEvent.setup();
    const { transport, erase } = makeTransport();
    renderTrash([task], transport);

    await user.click(
      screen.getByRole("button", { name: "Radera Förbered pitchen för gott" }),
    );

    const question = screen.getByRole("group", {
      name: "Radera uppgiften för gott? Förbered pitchen",
    });
    expect(question).toHaveFocus();
    // It names the task, says it cannot be restored and that the phone asks next, in a neutral box.
    expect(within(question).getByText("Förbered pitchen")).toBeVisible();
    expect(
      within(question).getByText("Den kan inte återställas efteråt."),
    ).toBeVisible();
    expect(
      within(question).getByText(
        "Sedan bekräftar du med skärmlåset på den här telefonen.",
      ),
    ).toBeVisible();
    expect(
      within(question).getByRole("button", { name: "Radera för gott" }),
    ).toBeEnabled();
    expect(
      within(question).getByRole("button", { name: "Avbryt" }),
    ).toHaveClass("sk-btn--secondary");
    expect(erase).not.toHaveBeenCalled();
    // The other buttons wait while the question stands open.
    expect(
      screen.getByRole("button", { name: "Återställ Förbered pitchen" }),
    ).toBeDisabled();
  });

  it("calls erase with the row and one key only after Radera för gott", async () => {
    const user = userEvent.setup();
    const { transport, erase } = makeTransport();
    renderTrash([task], transport);

    await user.click(
      screen.getByRole("button", { name: "Radera Förbered pitchen för gott" }),
    );
    await user.click(screen.getByRole("button", { name: "Radera för gott" }));

    await waitFor(() => expect(erase).toHaveBeenCalledTimes(1));
    expect(erase).toHaveBeenCalledWith(task, expect.any(String));
    // The row stays a moment as a receipt, with no buttons, then goes.
    expect(
      await screen.findByText("Raderad för gott: Förbered pitchen"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Radera/ })).toBeNull();
  });

  it("calls nothing on Avbryt and gives the focus back to the button", async () => {
    const user = userEvent.setup();
    const { transport, erase } = makeTransport();
    renderTrash([task], transport);
    const open = screen.getByRole("button", {
      name: "Radera Förbered pitchen för gott",
    });

    await user.click(open);
    await user.click(screen.getByRole("button", { name: "Avbryt" }));

    expect(erase).not.toHaveBeenCalled();
    expect(screen.queryByRole("group")).toBeNull();
    await waitFor(() => expect(open).toHaveFocus());
    expect(open).toBeEnabled();
  });

  it("calls nothing on Escape either", async () => {
    const user = userEvent.setup();
    const { transport, erase } = makeTransport();
    renderTrash([task], transport);

    await user.click(
      screen.getByRole("button", { name: "Radera Förbered pitchen för gott" }),
    );
    await user.keyboard("{Escape}");

    expect(erase).not.toHaveBeenCalled();
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("reads the list again and says why on a conflict", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport({
      erase: vi.fn<Erase>(() => Promise.reject(fail("conflict"))),
      again: { items: [task], has_more: false, next_cursor: null },
    });
    renderTrash([task], transport);

    await user.click(
      screen.getByRole("button", { name: "Radera Förbered pitchen för gott" }),
    );
    await user.click(screen.getByRole("button", { name: "Radera för gott" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Kan inte raderas: uppgiften har steg eller länkar kvar, eller ändrades. Ta bort dem i Claude.",
    );
    await waitFor(() => expect(transport.trash).toHaveBeenCalledTimes(1));
    // The row is still there, and its buttons are back.
    expect(
      screen.getByRole("button", { name: "Radera Förbered pitchen för gott" }),
    ).toBeEnabled();
  });

  it("says it in English too", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport({
      erase: vi.fn<Erase>(() => Promise.reject(fail("conflict"))),
      again: { items: [task], has_more: false, next_cursor: null },
    });
    renderTrash([task], transport, controlEn);

    await user.click(
      screen.getByRole("button", {
        name: "Delete Förbered pitchen permanently",
      }),
    );
    expect(
      screen.getByRole("group", {
        name: "Delete the task permanently? Förbered pitchen",
      }),
    ).toBeVisible();
    expect(screen.getByText("It can’t be restored afterwards.")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Delete permanently" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Can’t delete: the task still has steps or links, or it was changed. Remove them in Claude.",
    );
  });

  it.each([
    ["confirmation_declined", controlSv, "Inte bekräftat. Inget har ändrats."],
    [
      "confirmation_unavailable",
      controlSv,
      "Telefonen saknar skärmlås. Lägg in ett för att kunna bekräfta.",
    ],
    ["confirmation_declined", controlEn, "Not confirmed. Nothing was changed."],
  ])(
    "says its own sentence, without a retry, when the confirmation is refused (%s)",
    async (code, labels, sentence) => {
      const user = userEvent.setup();
      const { transport, erase } = makeTransport({
        erase: vi.fn<Erase>(() => Promise.reject(fail(code))),
      });
      renderTrash([task], transport, labels);

      await user.click(
        screen.getByRole("button", {
          name:
            labels === controlSv
              ? "Radera Förbered pitchen för gott"
              : "Delete Förbered pitchen permanently",
        }),
      );
      await user.click(
        screen.getByRole("button", {
          name: labels === controlSv ? "Radera för gott" : "Delete permanently",
        }),
      );

      const note = await screen.findByText(sentence);
      // The owner's own "no" is a calm note, not an error; a phone without a lock keeps the caution tone.
      expect(note).toHaveAttribute(
        "data-refusal",
        code === "confirmation_declined" ? "declined" : "no_lock",
      );
      expect(note).toHaveAttribute(
        "role",
        code === "confirmation_declined" ? "status" : "alert",
      );
      expect(screen.getByText("Förbered pitchen")).toBeVisible();
      expect(screen.queryByRole("button", { name: labels.retry })).toBeNull();
      expect(erase).toHaveBeenCalledTimes(1);
    },
  );

  it("offers a retry after a plain failure and keeps the row", async () => {
    const user = userEvent.setup();
    const { transport, erase } = makeTransport({
      erase: vi.fn<Erase>(() => Promise.reject(fail("unavailable"))),
    });
    renderTrash([task], transport);

    await user.click(
      screen.getByRole("button", { name: "Radera Förbered pitchen för gott" }),
    );
    await user.click(screen.getByRole("button", { name: "Radera för gott" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Det gick inte att radera.",
    );
    expect(screen.getByText("Förbered pitchen")).toBeVisible();
    expect(screen.getByRole("button", { name: "Försök igen" })).toBeVisible();
    expect(erase).toHaveBeenCalledTimes(1);
  });
});

describe("what cannot be deleted for good", () => {
  it("gives a journal entry and a shopping item no delete button, and says why on their own rows", () => {
    const { transport } = makeTransport();
    renderTrash([note, goods, task], transport);

    expect(
      screen.queryByRole("button", { name: /Radera Kort dagbok/ }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Radera Mjölk/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Återställ Kort dagbok" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Radera Förbered pitchen för gott" }),
    ).toBeVisible();
    // The reason stands on the rows it holds for, once each, and the foot says nothing about "dagboksinlägg".
    const rows = screen.getAllByRole("listitem");
    expect(within(rows[0]!).getByText("Kan bara återställas")).toBeVisible();
    expect(within(rows[1]!).getByText("Kan bara återställas")).toBeVisible();
    expect(within(rows[2]!).queryByText("Kan bara återställas")).toBeNull();
    expect(screen.queryByText(/Dagboksinlägg/i)).toBeNull();
    // Every Återställ stands under its row's text, on the left, whatever else the row offers.
    for (const row of rows)
      expect(row.querySelector(".control-row-action--stacked")).not.toBeNull();
  });

  it("says in the summary how many can be restored and how many can be deleted for good, when they differ", () => {
    const { transport } = makeTransport();
    renderTrash([task, second, note], transport);

    expect(screen.getByText("3 poster kan återställas")).toBeVisible();
    expect(
      screen.getByText("2 av dem är uppgifter och kan raderas för gott"),
    ).toBeVisible();
  });

  it("leaves the second summary line out when every row can be deleted for good", () => {
    const { transport } = makeTransport();
    renderTrash([task, second], transport);

    expect(screen.getByText("2 poster kan återställas")).toBeVisible();
    expect(screen.queryByText(/kan raderas för gott/)).toBeNull();
  });

  it("says that none can be deleted for good when the trash holds only other records", () => {
    const { transport } = makeTransport();
    renderTrash([note, goods], transport);

    expect(screen.getByText("Ingen av dem kan raderas för gott")).toBeVisible();
  });

  it("says it in English too", () => {
    const { transport } = makeTransport();
    renderTrash([task, note], transport, controlEn);

    expect(screen.getByText("2 items can be restored")).toBeVisible();
    expect(
      screen.getByText("1 of them is a task and can be deleted permanently"),
    ).toBeVisible();
    expect(screen.getByText("Can only be restored")).toBeVisible();
  });

  it("offers no deleting at all where the transport has none (Claude)", () => {
    const { transport } = makeTransport({ erase: null, empty: null });
    renderTrash([note, task], transport);

    expect(screen.queryByRole("button", { name: /Radera/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Töm/ })).toBeNull();
    expect(screen.queryByText(/kan raderas för gott/)).toBeNull();
    expect(screen.queryByText("Kan bara återställas")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Återställ Förbered pitchen" }),
    ).toBeVisible();
  });

  it("offers no Töm papperskorgen when the trash holds no task", () => {
    const { transport } = makeTransport();
    renderTrash([note, goods], transport);

    expect(
      screen.queryByRole("button", { name: "Töm papperskorgen" }),
    ).toBeNull();
  });
});

describe("emptying the trash", () => {
  const whole = (items: TrashItem[], has_more = false): TrashList => ({
    items,
    has_more,
    next_cursor: has_more ? "page-2" : null,
  });

  it.each([
    ["confirmation_declined", controlSv, "Inte bekräftat. Inget har ändrats."],
    [
      "confirmation_unavailable",
      controlSv,
      "Telefonen saknar skärmlås. Lägg in ett för att kunna bekräfta.",
    ],
    ["confirmation_declined", controlEn, "Not confirmed. Nothing was changed."],
  ])(
    "says its own sentence, without a retry, when the confirmation is refused (%s)",
    async (code, labels, sentence) => {
      const user = userEvent.setup();
      const { transport, empty } = makeTransport({
        empty: vi.fn<Empty>(() => Promise.reject(fail(code))),
        reads: [whole([task, second])],
      });
      renderTrash([task, second], transport, labels);

      await user.click(
        screen.getByRole("button", {
          name: labels === controlSv ? "Töm papperskorgen" : "Empty the trash",
        }),
      );
      await user.click(
        within(screen.getByRole("group")).getByRole("button", {
          name: labels.emptyYes,
        }),
      );

      const note = await screen.findByText(sentence);
      expect(note).toHaveAttribute(
        "data-refusal",
        code === "confirmation_declined" ? "declined" : "no_lock",
      );
      expect(screen.queryByRole("button", { name: labels.retry })).toBeNull();
      expect(empty).toHaveBeenCalledTimes(1);
    },
  );

  it("names how many tasks go on the button when other records stay, and Töm papperskorgen only when nothing else lies there", () => {
    const { transport } = makeTransport();
    const { unmount } = renderTrash([task, second, note], transport);
    expect(
      screen.getByRole("button", { name: "Radera 2 uppgifter för gott" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Töm papperskorgen" }),
    ).toBeNull();
    unmount();

    renderTrash([task, second], transport, controlEn);
    expect(
      screen.getByRole("button", { name: "Empty the trash" }),
    ).toBeVisible();
  });

  it("says all tasks, not a number, while the server holds more rows", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport();
    renderTrash([task, second], transport, controlSv, true);

    await user.click(
      screen.getByRole("button", { name: "Radera alla uppgifter för gott" }),
    );

    expect(
      screen.getByRole("group", { name: "Radera minst 2 uppgifter för gott?" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "En uppgift som har steg eller länkar kvar blir kvar i Borttaget.",
      ),
    ).toBeVisible();
  });

  it("asks first: what goes, what stays by name and that it cannot be undone, and calls nothing yet", async () => {
    const user = userEvent.setup();
    const { transport, empty } = makeTransport();
    renderTrash([task, second, note], transport);

    await user.click(
      screen.getByRole("button", { name: "Radera 2 uppgifter för gott" }),
    );

    const question = screen.getByRole("group", {
      name: "Radera 2 uppgifter för gott?",
    });
    expect(question).toHaveFocus();
    // The Tasks that go, by title: the very set the yes is about.
    expect(
      within(within(question).getByRole("list"))
        .getAllByRole("listitem")
        .map((one) => one.textContent),
    ).toEqual(["Förbered pitchen", "Boka lokal"]);
    for (const line of [
      "En uppgift som har steg eller länkar kvar blir kvar i Borttaget.",
      "”Kort dagbok” (dagboksanteckning) blir kvar i Borttaget och kan återställas.",
      "Det går inte att ångra.",
      "Sedan bekräftar du med skärmlåset på den här telefonen.",
    ])
      expect(within(question).getByText(line)).toBeVisible();
    // The cannot-be-undone line comes right after the titles, before the detail sentences.
    const final = within(question).getByText("Det går inte att ångra.");
    const detail = within(question).getByText(
      "En uppgift som har steg eller länkar kvar blir kvar i Borttaget.",
    );
    expect(
      within(question).getByRole("list").compareDocumentPosition(final) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      final.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The red button names no count: a task with steps or links left stays after all.
    expect(
      within(question).getByRole("button", { name: "Radera för gott" }),
    ).toHaveClass("sk-btn--danger");
    expect(empty).not.toHaveBeenCalled();
  });

  it("stands after the list, not before it", () => {
    const { transport } = makeTransport();
    renderTrash([task, second, note], transport);

    const list = screen.getByRole("list", { name: "Borttaget" });
    const button = screen.getByRole("button", {
      name: "Radera 2 uppgifter för gott",
    });
    expect(
      list.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("tells the records that stay by kind and count when they are many", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport();
    renderTrash(
      [
        task,
        second,
        note,
        goods,
        { ...note, id: "x1" },
        { ...goods, id: "x2" },
      ],
      transport,
    );

    await user.click(
      screen.getByRole("button", { name: "Radera 2 uppgifter för gott" }),
    );

    expect(
      screen.getByText(
        "4 andra poster blir kvar i Borttaget och kan återställas: dagboksanteckning (2), inköpsvara (2).",
      ),
    ).toBeVisible();
  });

  it("calls nothing on Avbryt", async () => {
    const user = userEvent.setup();
    const { transport, empty } = makeTransport();
    renderTrash([task, second], transport);

    await user.click(screen.getByRole("button", { name: "Töm papperskorgen" }));
    await user.click(screen.getByRole("button", { name: "Avbryt" }));

    expect(empty).not.toHaveBeenCalled();
    expect(screen.queryByRole("group")).toBeNull();
    // The button is drawn again once the question is gone, and takes the focus.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Töm papperskorgen" }),
      ).toHaveFocus(),
    );
  });

  it("offers no emptying button for a single task, only the row's own, unless more pages stand behind it", () => {
    const { transport } = makeTransport();
    const { unmount } = renderTrash([task], transport);
    expect(
      screen.getByRole("button", { name: "Radera Förbered pitchen för gott" }),
    ).toBeVisible();
    for (const name of [
      "Töm papperskorgen",
      "Radera 1 uppgift för gott",
      "Radera alla uppgifter för gott",
    ])
      expect(screen.queryByRole("button", { name })).toBeNull();
    unmount();

    const { unmount: again } = renderTrash([task, note], transport);
    expect(
      screen.queryByRole("button", { name: /uppgift för gott/ }),
    ).toBeNull();
    again();

    renderTrash([task], transport, controlSv, true);
    expect(
      screen.getByRole("button", { name: "Radera alla uppgifter för gott" }),
    ).toBeVisible();
  });

  it("takes the emptying button away while its question stands open, and gives it back with the focus after Avbryt or Escape", async () => {
    const user = userEvent.setup();
    const { transport, empty } = makeTransport();
    renderTrash([task, second, note], transport);
    const group = () =>
      screen.queryByRole("button", { name: "Radera 2 uppgifter för gott" });

    await user.click(group()!);
    expect(group()).toBeNull();
    expect(screen.getByRole("group")).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Avbryt" }));
    await waitFor(() => expect(group()).toHaveFocus());

    await user.click(group()!);
    expect(group()).toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group")).toBeNull();
    await waitFor(() => expect(group()).toHaveFocus());
    expect(empty).not.toHaveBeenCalled();
  });

  it("drops the emptying question when a fresh read leaves one task, so the rows answer again", async () => {
    const user = userEvent.setup();
    const { transport, empty } = makeTransport();
    const view = (items: TrashItem[]) => (
      <TrashView
        initial={{ items, has_more: false, next_cursor: null }}
        transport={transport}
        labels={controlSv}
        now={now}
        full
      />
    );
    const { rerender } = render(view([task, second, note]));
    await user.click(
      screen.getByRole("button", { name: "Radera 2 uppgifter för gott" }),
    );
    expect(screen.getByRole("group")).toBeInTheDocument();

    rerender(view([task, note]));

    expect(screen.queryByRole("group")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Radera Förbered pitchen för gott" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: controlSv.restoreLabel(task.label!) }),
    ).toBeEnabled();
    expect(empty).not.toHaveBeenCalled();
  });

  it("names the tasks the question showed, reads the list after, and says what went and what stayed", async () => {
    const user = userEvent.setup();
    const { transport, empty } = makeTransport({
      empty: vi.fn<Empty>(() => Promise.resolve({ removed: 1, kept: 1 })),
      again: whole([second, note]),
    });
    renderTrash([task, second, note], transport);

    await user.click(
      screen.getByRole("button", { name: "Radera 2 uppgifter för gott" }),
    );
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Radera för gott",
      }),
    );

    await waitFor(() => expect(empty).toHaveBeenCalledTimes(1));
    expect(empty).toHaveBeenCalledWith(expect.any(String), [
      { id: task.id, version: 4 },
      { id: second.id, version: 2 },
    ]);
    expect(
      await screen.findByText(
        "1 uppgift raderad för gott · Kvar med steg eller länkar: Boka lokal",
      ),
    ).toBeVisible();
    // Only the read after: the server checks the list, so none is read before.
    expect(transport.trash).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Förbered pitchen")).toBeNull();
    expect(screen.getByText("Boka lokal")).toBeVisible();
  });

  it("names the tasks that stayed in the receipt, up to two, else only how many", async () => {
    const user = userEvent.setup();
    const third = { ...second, id: "third", label: "Ring banken" };
    const run = async (
      after: TrashList,
      removed: number,
      kept: number,
      receipt: string,
    ) => {
      const { transport } = makeTransport({
        empty: vi.fn<Empty>(() => Promise.resolve({ removed, kept })),
        again: after,
      });
      renderTrash([task, second, third], transport);
      await user.click(
        screen.getByRole("button", { name: "Töm papperskorgen" }),
      );
      await user.click(
        within(screen.getByRole("group")).getByRole("button", {
          name: "Radera för gott",
        }),
      );
      expect(await screen.findByText(receipt)).toBeVisible();
      cleanup();
    };

    await run(
      whole([task, second]),
      1,
      2,
      "1 uppgift raderad för gott · Kvar med steg eller länkar: Förbered pitchen och Boka lokal",
    );
    await run(
      whole([task, second, third]),
      0,
      3,
      "0 uppgifter raderade för gott · 3 kvar med steg eller länkar",
    );
  });

  it("reads the rest of the trash first when the list holds only its first rows, and names every task in it", async () => {
    const user = userEvent.setup();
    const later = { ...second, id: "019f0000-0000-7000-8000-000000000105" };
    const { transport, empty } = makeTransport({
      reads: [
        { items: [note, later], has_more: true, next_cursor: "page-3" },
        whole([goods]),
      ],
    });
    renderTrash([task, second], transport, controlSv, true);

    await user.click(
      screen.getByRole("button", { name: "Radera alla uppgifter för gott" }),
    );
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Radera för gott",
      }),
    );

    await waitFor(() => expect(empty).toHaveBeenCalledTimes(1));
    expect(transport.trash.mock.calls.slice(0, 2)).toEqual([
      ["page-2"],
      ["page-3"],
    ]);
    expect(empty).toHaveBeenCalledWith(expect.any(String), [
      { id: task.id, version: 4 },
      { id: second.id, version: 2 },
      { id: later.id, version: 2 },
    ]);
  });

  it.each([
    [
      "a task was added elsewhere",
      [task, second, { ...task, id: "new", label: "Ny sak" }],
      "Ny i Borttaget: Ny sak",
    ],
    [
      "a task was restored elsewhere",
      [second],
      "Inte längre i Borttaget: Förbered pitchen",
    ],
    [
      "a task was changed elsewhere",
      [{ ...task, version: 9 }, second],
      "Ändrad sedan du granskade: Förbered pitchen",
    ],
  ])(
    "removes nothing when %s while the question stood open (the server says the trash changed), shows the list as it is now and the change",
    async (_, now, line) => {
      const user = userEvent.setup();
      const { transport, empty } = makeTransport({
        empty: vi.fn<Empty>(() =>
          Promise.reject(
            Object.assign(fail("conflict"), { reason: "trash_changed" }),
          ),
        ),
        again: whole(now),
      });
      renderTrash([task, second], transport);

      await user.click(
        screen.getByRole("button", { name: "Töm papperskorgen" }),
      );
      await user.click(
        within(screen.getByRole("group")).getByRole("button", {
          name: "Radera för gott",
        }),
      );

      const title = await screen.findByText("Inget raderades");
      const notice = title.closest("[role=status]");
      expect(notice).toHaveTextContent(
        "Innehållet i Borttaget har ändrats sedan du granskade det. Listan visar det som det är nu.",
      );
      // One difference stands in the notice itself, with no button to open it.
      expect(notice).toHaveTextContent(line);
      expect(
        screen.queryByRole("button", { name: /Visa .* ändring/ }),
      ).toBeNull();
      expect(empty).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("group")).toBeNull();
      expect(screen.queryByRole("button", { name: "Försök igen" })).toBeNull();
      // The notice stands over the list and holds the focus.
      const list = screen.getByRole("list", { name: "Borttaget" });
      expect(
        title.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(title.closest("[tabindex='-1']")).toHaveFocus();
      await waitFor(() =>
        expect(within(list).getAllByRole("listitem")).toHaveLength(now.length),
      );
    },
  );

  it.each([["a task was restored elsewhere", [second]]])(
    "with more tasks than it can name, reads the first page again and removes nothing when %s",
    async (_, now) => {
      const user = userEvent.setup();
      // The page after the shown rows says there is more but gives no way on: the list cannot be named in full.
      const { transport, empty } = makeTransport({
        reads: [{ items: [], has_more: true, next_cursor: null }, whole(now)],
      });
      renderTrash([task, second], transport, controlSv, true);

      await user.click(
        screen.getByRole("button", { name: "Radera alla uppgifter för gott" }),
      );
      await user.click(
        within(screen.getByRole("group")).getByRole("button", {
          name: "Radera för gott",
        }),
      );

      expect(await screen.findByText("Inget raderades")).toBeVisible();
      expect(empty).not.toHaveBeenCalled();
    },
  );

  it("folds the differences behind Visa 4 ändringar when more than three differ", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport({
      empty: vi.fn<Empty>(() =>
        Promise.reject(
          Object.assign(fail("conflict"), { reason: "trash_changed" }),
        ),
      ),
      again: whole([
        { ...task, id: "n1", label: "Ny ett" },
        { ...task, id: "n2", label: "Ny två" },
      ]),
    });
    renderTrash([task, second], transport);

    await user.click(screen.getByRole("button", { name: "Töm papperskorgen" }));
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Radera för gott",
      }),
    );

    // Two gone and two new: four differences, so none stands in the notice.
    const show = await screen.findByRole("button", {
      name: "Visa 4 ändringar",
    });
    expect(show).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByText("Inget raderades").closest("[role=status]"),
    ).not.toHaveTextContent("Ny ett");
    await user.click(show);
    expect(show).toHaveAccessibleName("Dölj ändringarna");
    expect(show).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByText("Inte längre i Borttaget: Förbered pitchen"),
    ).toBeVisible();
    expect(screen.getByText("Ny i Borttaget: Ny två")).toBeVisible();
  });

  it("with more tasks than it can name, empties without the list when the first page is unchanged", async () => {
    const user = userEvent.setup();
    const { transport, empty } = makeTransport({
      reads: [
        { items: [], has_more: true, next_cursor: null },
        whole([task, second], true),
      ],
    });
    renderTrash([task, second], transport, controlSv, true);

    await user.click(
      screen.getByRole("button", { name: "Radera alla uppgifter för gott" }),
    );
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Radera för gott",
      }),
    );

    await waitFor(() => expect(empty).toHaveBeenCalledTimes(1));
    expect(empty).toHaveBeenCalledWith(expect.any(String), undefined);
  });
  it("says it in English too", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport({
      empty: vi.fn<Empty>(() => Promise.resolve({ removed: 2, kept: 0 })),
      reads: [whole([task, second])],
    });
    renderTrash([task, second], transport, controlEn);

    await user.click(screen.getByRole("button", { name: "Empty the trash" }));
    expect(
      screen.getByRole("group", { name: "Delete 2 tasks permanently?" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "A task that still has steps or links stays in Deleted.",
      ),
    ).toBeVisible();
    expect(screen.getByText("This can’t be undone.")).toBeVisible();
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Delete permanently",
      }),
    );

    expect(
      await screen.findByText("2 tasks deleted permanently"),
    ).toBeVisible();
  });
});

describe("what changed in the trash since the question", () => {
  const row = (id: string, label: string, version = 1) =>
    trashItem({ kind: "task", id, label, version });
  const list = (items: TrashItem[], has_more: boolean): TrashList => ({
    items,
    has_more,
    next_cursor: has_more ? "page-2" : null,
  });
  const asked = [row("a", "Alpha"), row("b", "Beta")];

  it("names a Task missing from the whole list as gone, and a new one as added", () => {
    expect(
      trashChange(asked, list([row("b", "Beta"), row("c", "Gamma")], false), {
        hiddenTitle: "Hidden",
      }),
    ).toEqual({ gone: ["Alpha"], added: ["Gamma"], edited: [] });
  });

  it("does not call a Task gone when more pages stand behind the read", () => {
    expect(
      trashChange(asked, list([row("b", "Beta"), row("c", "Gamma")], true), {
        hiddenTitle: "Hidden",
      }),
    ).toEqual({ gone: [], added: ["Gamma"], edited: [] });
  });

  it("says nothing when the read with more pages shows no difference", () => {
    expect(
      trashChange(asked, list([row("a", "Alpha"), row("b", "Beta")], true), {
        hiddenTitle: "Hidden",
      }),
    ).toBeNull();
  });
});
