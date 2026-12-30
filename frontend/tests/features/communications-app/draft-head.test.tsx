import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DraftPane } from "@/features/communications-app/draft-pane";
import { communicationsSv } from "@/features/communications-app/labels";
import type {
  CommunicationsTransport,
  Draft,
  ItemRead,
} from "@/features/communications-app/transport";
import { useDraftEditor } from "@/features/communications-app/use-draft-editor";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { draftRecord, summaryOf } from "./draft-fixtures";
import { ALL, button, item, MATTER } from "./review-harness";

// Who a reply goes to and its subject, changed in the room while the draft is written: the real editor against a server
// that is a few lines here. Synthetic names only.

const readOf = (draft: Draft) =>
  ({
    item: item({ id: MATTER }),
    drafts: [draft],
    decisions: ALL,
  }) as unknown as ItemRead;

/** The room's draft view over `server`, whose reads wait for `deliver`. */
function open(first: Partial<Draft> = {}) {
  let held = draftRecord({ state: "editing", ...first });
  let deliver = () => {};
  const saveDraft = vi.fn<CommunicationsTransport["saveDraft"]>(() => {
    held = {
      ...held,
      version: held.version + 1,
      digest: "c".repeat(64),
      recipients: ["kim@example.org"],
    };
    return Promise.resolve({
      draft: summaryOf(held),
      item_version: 1,
      outcome: "updated",
    });
  });
  const onBack = vi.fn();
  function Room() {
    const [read, setRead] = useState(() => readOf(held));
    deliver = () => setRead(readOf(held));
    const draft = useDraftEditor({
      api: { saveDraft } as unknown as CommunicationsTransport,
      itemId: MATTER,
      read,
      clock: undefined,
      reload: () => {},
      onSaved: () => {},
    });
    return (
      <DraftPane
        labels={communicationsSv}
        draft={draft}
        item={read.item}
        layer
        onBack={onBack}
        backLabel="Tillbaka"
      />
    );
  }
  render(<Room />);
  return {
    saveDraft,
    onBack,
    read: () => act(() => deliver()),
    /** Claude writes the draft; the next save of an older version is refused as stale. */
    claude: (change: Partial<Draft>) => {
      held = {
        ...held,
        ...change,
        version: held.version + 1,
        digest: "d".repeat(64),
      };
      saveDraft.mockImplementationOnce(() =>
        Promise.reject(new HostToolError("conflict")),
      );
    },
  };
}

const field = () => screen.getByLabelText("Till, en adress per rad");
const change = async (to: string) => {
  const user = userEvent.setup();
  await user.click(button("Ändra mottagare och ämne"));
  await user.clear(field());
  await user.type(field(), to);
  return user;
};

afterEach(cleanup);

describe("the recipients and subject while the draft is written", () => {
  it("lets nothing go to review from the recipients that were before the save, until they have been read", async () => {
    const { saveDraft, read } = open();
    const user = await change("kim@example.org");
    await user.click(button("Spara"));
    expect(saveDraft).toHaveBeenCalledOnce();
    // The new digest is held, the recipients it stands for are not.
    expect(button("Markera som klart")).toBeDisabled();
    read();
    expect(button("Markera som klart")).toBeEnabled();
    expect(screen.getByText("kim@example.org")).toBeTruthy();
    expect(screen.queryByText("styrelsen@example.org")).toBeNull();
  });

  it("holds 'Markera som klart' while a change is not saved, says why, and lets Back go", async () => {
    const { onBack, saveDraft } = open();
    const user = await change("kim@example.org");
    const ready = button("Markera som klart");
    expect(ready).toBeDisabled();
    expect(ready).toHaveAccessibleDescription(
      "Spara eller avbryt ändringen av mottagare och ämne först.",
    );
    await user.click(button(/^Tillbaka/));
    expect(onBack).toHaveBeenCalledOnce();
    await user.click(button("Avbryt"));
    expect(button("Markera som klart")).toBeEnabled();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("shows Claude's recipients against the owner's and writes neither over the other without a choice", async () => {
    const { claude, saveDraft, read } = open();
    const user = await change("kim@example.org");
    claude({ recipients: ["bo@example.org"], subject: "Nytt ämne" });
    await user.click(button("Spara"));
    expect(screen.queryByText(/Kontrollera adresserna/)).toBeNull();
    // Not read yet: there is nothing to press.
    expect(button("Spara")).toBeDisabled();
    read();
    expect(screen.getByText("Claude har ändrat utkastet")).toBeTruthy();
    const theirs = screen.getByRole("group", { name: /Claude/ });
    expect(within(theirs).getByText(/bo@/)).toBeTruthy();
    expect(within(theirs).getByText("Nytt ämne")).toBeTruthy();
    expect(field()).toHaveValue("kim@example.org");
    expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
    await user.click(button("Behåll min"));
    expect(saveDraft).toHaveBeenCalledTimes(2);
    expect(saveDraft.mock.calls[1]![0]).toMatchObject({
      expectedVersion: 4,
      head: { recipients: ["kim@example.org"], subject: "Offerten" },
    });
  });

  it("takes Claude's with nothing written", async () => {
    const { claude, saveDraft, read } = open();
    const user = await change("kim@example.org");
    claude({ recipients: ["bo@example.org"] });
    await user.click(button("Spara"));
    read();
    await user.click(button("Ta Claudes"));
    expect(saveDraft).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText("Till, en adress per rad")).toBeNull();
    expect(screen.getByText("bo@example.org")).toBeTruthy();
    expect(button("Markera som klart")).toBeEnabled();
  });

  it("asks for the save again, not for a choice, when only the text had changed", async () => {
    const { claude, saveDraft, read } = open();
    const user = await change("kim@example.org");
    claude({ body: "Hej Anna! En annan text." });
    await user.click(button("Spara"));
    read();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Utkastet ändrades under tiden. Spara igen.",
    );
    expect(field()).toHaveValue("kim@example.org");
    await user.click(button("Spara"));
    expect(saveDraft).toHaveBeenCalledTimes(2);
  });

  it("follows Claude's change of the recipients while the owner has written nothing in the form", async () => {
    const { claude, read } = open();
    await userEvent.setup().click(button("Ändra mottagare och ämne"));
    claude({ recipients: ["bo@example.org"] });
    read();
    expect(field()).toHaveValue("bo@example.org");
    expect(screen.queryByText("Claude har ändrat utkastet")).toBeNull();
  });
});
