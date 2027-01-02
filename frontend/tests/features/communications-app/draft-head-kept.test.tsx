import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { forgetHeld } from "@/features/communications-app/held";
import { communicationsSv } from "@/features/communications-app/labels";
import {
  OpenMatter,
  type Layout,
} from "@/features/communications-app/open-matter";
import type {
  CommunicationsTransport,
  Draft,
  ItemRead,
} from "@/features/communications-app/transport";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { draftRecord, summaryOf } from "./draft-fixtures";
import { ALL, button, item, MATTER } from "./review-harness";

// What the owner has written on the open matter and not saved (who the reply goes to, what Claude is asked to change,
// the note), while the view it was written in comes and goes: the whole open
// matter against a server that is a few lines here. Synthetic names only.

const TITLE = "Svara föreningen";
const LOST = "Din ändring av mottagare och ämne sparades inte";

function open(layout: Layout = "one", state: Draft["state"] = "editing") {
  let drafts = [draftRecord({ state })];
  const saveDraft = vi.fn<CommunicationsTransport["saveDraft"]>(() => {
    const [held] = drafts;
    drafts = [{ ...held!, version: held!.version + 1 }];
    return Promise.resolve({
      draft: summaryOf(drafts[0]!),
      item_version: 1,
      outcome: "updated",
    });
  });
  const onClose = vi.fn();
  let thrownAway = false;
  const api = {
    trash: {
      find: () => Promise.resolve(thrownAway ? 2 : undefined),
    },
    item: () =>
      thrownAway
        ? Promise.reject(new HostToolError("not_found"))
        : Promise.resolve({
            item: item({
              id: MATTER,
              title: TITLE,
              source_kind: "manual",
              attention: "needs_reply",
              responsibility: "me",
              version: 1,
            }),
            drafts,
            decisions: ALL,
          } as unknown as ItemRead),
    saveDraft,
  } as unknown as CommunicationsTransport;
  const listen = () => {};
  const matter = (now: Layout, refreshKey = 0) => (
    <OpenMatter
      api={api}
      id={MATTER}
      labels={communicationsSv}
      locale="sv"
      layout={now}
      onRows={listen}
      onWritten={listen}
      onClose={onClose}
      listen={listen}
      onFacts={listen}
      onStep={listen}
      showDraft={1}
      refreshKey={refreshKey}
    />
  );
  let view = render(matter(layout));
  let refresh = 0;
  return {
    saveDraft,
    onClose,
    /** Another device moves the matter to the trash, and the app reads it again. */
    throwAway: async () => {
      thrownAway = true;
      refresh += 1;
      await act(async () => {
        view.rerender(matter(layout, refresh));
        await Promise.resolve();
      });
    },
    turn: (to: Layout) => view.rerender(matter(to, refresh)),
    /** The matter is closed and opened again from the queue. */
    again: () => {
      view.unmount();
      view = render(matter(layout));
    },
    /** Claude's side: what the matter's drafts are now, read again. */
    server: async (next: Draft[]) => {
      drafts = next;
      refresh += 1;
      await act(async () => {
        view.rerender(matter(layout, refresh));
        await Promise.resolve();
      });
    },
  };
}

const field = () => screen.getByLabelText("Till, en adress per rad");
const write = async (to = "kim@example.org") => {
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Ändra mottagare och ämne" }),
  );
  await user.clear(field());
  await user.type(field(), to);
  return user;
};
const stillThere = () => {
  expect(field()).toHaveValue("kim@example.org");
  expect(button("Markera som klart")).toBeDisabled();
  expect(button("Markera som klart")).toHaveAccessibleDescription(
    "Spara eller avbryt ändringen av mottagare och ämne först.",
  );
};

afterEach(cleanup);

describe("recipients that are written and not saved", () => {
  it("are kept over a tap on the matter's title, and the card says that they wait", async () => {
    const { saveDraft } = open();
    const user = await write();
    await user.click(button(TITLE));
    expect(screen.queryByLabelText("Till, en adress per rad")).toBeNull();
    const card = screen.getByText(
      "Ändrade mottagare eller ämne är inte sparade",
    );
    await user.click(card);
    stillThere();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("are kept over Back, also when the matter was closed", async () => {
    const { onClose, again } = open();
    const user = await write();
    await user.click(button(/^Tillbaka/));
    expect(onClose).toHaveBeenCalledOnce();
    again();
    await screen.findByLabelText("Till, en adress per rad");
    stillThere();
  });

  it("are kept when the phone is turned to two panes, to three and back", async () => {
    const { turn } = open();
    await write();
    for (const layout of ["two", "three", "one"] as const) {
      turn(layout);
      stillThere();
    }
  });

  it("are said as not saved when another draft took the place, and nothing is held by them", async () => {
    const { server, saveDraft } = open();
    const user = await write();
    await server([
      draftRecord({
        id: "019f1000-0000-7000-8000-00000000d002",
        state: "editing",
        recipients: ["bo@example.org"],
      }),
    ]);
    const said = await screen.findByText(LOST);
    expect(said.closest(".sk-message")?.textContent).toContain(
      "kim@example.org",
    );
    expect(button("Markera som klart")).toBeEnabled();
    // Taken along to the new draft they are written, not saved: the recipients there are not changed unseen.
    await user.click(button("Ändra mottagare och ämne"));
    expect(screen.queryByText(LOST)).toBeNull();
    stillThere();
    await user.click(button("Avbryt"));
    expect(screen.getByText("bo@example.org")).toBeTruthy();
    expect(button("Markera som klart")).toBeEnabled();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("are said as not saved when the draft no longer names a service, on the card too, until put aside", async () => {
    const { server } = open();
    const user = await write();
    await server([
      draftRecord({
        state: "editing",
        version: 9,
        destination: {
          label: "Anna",
          provider: null,
          account_label: null,
          delivery_mode: "send",
        },
        recipients: [],
      }),
    ]);
    await screen.findByText(LOST);
    expect(button("Markera som klart")).toBeEnabled();
    await user.click(button(TITLE));
    const said = screen.getByText(LOST);
    await user.click(
      within(said.closest<HTMLElement>(".sk-message")!).getByRole("button", {
        name: "Ta bort",
      }),
    );
    expect(screen.queryByText(LOST)).toBeNull();
  });

  it("go with the draft the owner saves them in, and with the pairing", async () => {
    const { saveDraft } = open();
    const user = await write();
    await user.click(button("Spara"));
    await waitFor(() => expect(saveDraft).toHaveBeenCalledOnce());
    act(forgetHeld);
    expect(screen.queryByLabelText("Till, en adress per rad")).toBeNull();
  });
});

describe("other text on the matter that is written and not saved", () => {
  const ask = () => screen.getByLabelText("Vad ska ändras?");
  const note = () => screen.getByLabelText("Arbetsanteckning");
  const card = () =>
    document.querySelector<HTMLElement>(".comm-draft-card") as HTMLElement;

  it("keeps what Claude is to change over the matter's title, Back and a turned phone", async () => {
    const { again, turn } = open("one", "ready_for_review");
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Be Claude ändra" }),
    );
    await user.type(ask(), "Kortare, tack");
    await user.click(button(TITLE));
    await user.click(card());
    expect(ask()).toHaveValue("Kortare, tack");
    again();
    await screen.findByLabelText("Vad ska ändras?");
    expect(ask()).toHaveValue("Kortare, tack");
    turn("two");
    expect(ask()).toHaveValue("Kortare, tack");
  });

  it("keeps a note being written over the draft card and Back", async () => {
    const { again } = open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: TITLE }));
    await user.click(button("Lägg till anteckning"));
    await user.type(note(), "Ring Kim");
    await user.click(card());
    await user.click(button(TITLE));
    expect(note()).toHaveValue("Ring Kim");
    again();
    await user.click(await screen.findByRole("button", { name: TITLE }));
    expect(note()).toHaveValue("Ring Kim");
    await user.click(button("Avbryt"));
    again();
    await user.click(await screen.findByRole("button", { name: TITLE }));
    expect(screen.queryByLabelText("Arbetsanteckning")).toBeNull();
  });

  it("shows the recipients written when the matter has gone to the trash meanwhile", async () => {
    const { throwAway } = open();
    await write();
    await throwAway();
    expect(await screen.findByLabelText("Mottagarna du skrev")).toHaveValue(
      "kim@example.org",
    );
  });
});
