import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { declareEnabledRooms } from "@/features/mcp-apps/enabled-rooms";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import { PairingGate } from "@/mobile/pairing-gate";
import type { MobilePlatform } from "@/mobile/platform";
import { shareLabelsEn, shareLabelsSv } from "@/mobile/share-labels";
import { ShareSheet } from "@/mobile/share-sheet";
import type { NativeResponse, SharedText } from "@/mobile/sidekick-native";
import { useIncomingShare } from "@/mobile/use-incoming-share";
import {
  fakeNative,
  nativeError,
  ok,
  writesOf,
  type FakeNative,
} from "@tests/helpers/fake-native";

const ARTICLE: SharedText = {
  title: "How the harbour was built",
  text: "https://example.org/article",
  link: "https://example.org/article",
};

const TASK = {
  task: { id: "019f0000-0000-7000-8000-0000000000a2", version: 1 },
};
const ENTRY = {
  entry: { id: "019f0000-0000-7000-8000-0000000000e2", version: 1 },
};

afterEach(cleanup);

function nativeThatSaves() {
  return fakeNative((request) =>
    request.path === "/companion/v1/tasks" ? ok(TASK) : ok(ENTRY),
  );
}

function mount(
  native: FakeNative,
  share: SharedText = ARTICLE,
  locale: "sv" | "en" = "sv",
  onClose: () => void = () => undefined,
) {
  return render(
    <ShareSheet
      transport={new CompanionRoomTransport(native)}
      share={share}
      locale={locale}
      onClose={onClose}
    />,
  );
}

describe("ShareSheet", () => {
  it("saves a task with the shared title, the text (which holds the link) as its note, and one idempotency key", async () => {
    const user = userEvent.setup();
    const native = nativeThatSaves();
    mount(native);

    expect(screen.getByLabelText("Titel")).toHaveValue(
      "How the harbour was built",
    );
    expect(screen.getByText("https://example.org/article")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Spara" }));

    expect(await screen.findByText("Sparad som uppgift.")).toBeVisible();
    expect(native.requests).toHaveLength(1);
    expect(native.requests[0]).toMatchObject({
      method: "POST",
      path: "/companion/v1/tasks",
      body: {
        title: "How the harbour was built",
        description: "https://example.org/article",
      },
    });
    expect(native.requests[0]?.idempotencyKey).toBeTruthy();
  });

  it("lets the owner edit the title, which keeps the shared text as the note", async () => {
    const user = userEvent.setup();
    const native = nativeThatSaves();
    mount(native, { title: "Buy flowers", text: "Buy flowers" });

    const field = screen.getByLabelText("Titel");
    await user.clear(field);
    await user.type(field, "Buy tulips");
    await user.click(screen.getByRole("button", { name: "Spara" }));

    await screen.findByText("Sparad som uppgift.");
    expect(native.requests[0]?.body).toEqual({
      title: "Buy tulips",
      description: "Buy flowers",
    });
  });

  it("leaves out a note that only repeats the title", async () => {
    const user = userEvent.setup();
    const native = nativeThatSaves();
    mount(native, { title: "Buy flowers", text: "Buy flowers" });

    await user.click(screen.getByRole("button", { name: "Spara" }));

    await screen.findByText("Sparad som uppgift.");
    expect(native.requests[0]?.body).toEqual({ title: "Buy flowers" });
  });

  it("adds the text to today's journal as a new entry on the owner's date", async () => {
    const user = userEvent.setup();
    const native = nativeThatSaves();
    mount(native);

    await user.click(screen.getByRole("button", { name: "Dagens dagbok" }));
    await user.click(screen.getByRole("button", { name: "Spara" }));

    expect(await screen.findByText("Tillagd i dagens dagbok.")).toBeVisible();
    expect(native.requests[0]).toMatchObject({
      method: "POST",
      path: "/companion/v1/journal/entries",
      body: {
        title: "How the harbour was built",
        source_text: "https://example.org/article",
      },
    });
    expect(
      (native.requests[0]?.body as { journal_date: string }).journal_date,
    ).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("keeps the text and the choice when no answer comes and the outbox cannot keep it, and the retry sends the same key", async () => {
    const user = userEvent.setup();
    let calls = 0;
    const native = fakeNative(() => {
      calls += 1;
      if (calls === 1) throw nativeError("network", 0);
      return ok(ENTRY);
    });
    native.queueRecordWrite.mockResolvedValue({ queued: false });
    mount(native);

    await user.click(screen.getByRole("button", { name: "Dagens dagbok" }));
    await user.clear(screen.getByLabelText("Titel"));
    await user.type(screen.getByLabelText("Titel"), "Harbour notes");
    await user.click(screen.getByRole("button", { name: "Spara" }));

    expect(
      await screen.findByText(/^Oklart om anteckningen sparades/),
    ).toBeVisible();
    expect(screen.getByLabelText("Titel")).toHaveValue("Harbour notes");
    expect(
      screen.getByRole("button", { name: "Dagens dagbok" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("https://example.org/article")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(await screen.findByText("Tillagd i dagens dagbok.")).toBeVisible();
    const keys = native.requests.map((request) => request.idempotencyKey);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it("keeps the key of an open save when another sheet saves before the retry", async () => {
    const user = userEvent.setup();
    let calls = 0;
    const native = fakeNative(() => {
      calls += 1;
      if (calls === 1) throw nativeError("network", 0);
      return ok(TASK);
    });
    native.queueRecordWrite.mockResolvedValue({ queued: false });
    const transport = new CompanionRoomTransport(native);
    const sheet = (title: string) => (
      <ShareSheet
        transport={transport}
        share={{ title, text: "" }}
        locale="sv"
        onClose={() => undefined}
      />
    );
    const first = within(render(sheet("Call the bank")).container);
    await user.click(first.getByRole("button", { name: "Spara" }));
    await first.findByRole("button", { name: "Försök igen" });

    const second = within(render(sheet("Buy stamps")).container);
    await user.click(second.getByRole("button", { name: "Spara" }));
    await second.findByText("Sparad som uppgift.");
    await user.click(first.getByRole("button", { name: "Försök igen" }));
    await first.findByText("Sparad som uppgift.");

    const [lost, other, again] = writesOf(native.requests);
    expect(other?.idempotencyKey).not.toBe(lost?.idempotencyKey);
    expect(again?.idempotencyKey).toBe(lost?.idempotencyKey);
  });

  it("puts the entry in the phone's outbox when no answer comes, and says it waits", async () => {
    const user = userEvent.setup();
    const native = fakeNative(() => {
      throw nativeError("network", 0);
    });
    mount(native);

    await user.click(screen.getByRole("button", { name: "Dagens dagbok" }));
    await user.click(screen.getByRole("button", { name: "Spara" }));

    expect(await screen.findByText(shareLabelsSv.savedQueued)).toBeVisible();
    const [kept] = [...native.records.values()];
    expect(kept).toMatchObject({
      kind: "write_journal_entry",
      generation: 0,
      body: { source_text: "https://example.org/article" },
    });
    expect(kept?.idempotencyKey).toBe(native.requests[0]?.idempotencyKey);
  });

  it("keeps a shared journal entry out of memory when the owner chooses it, and offers it for the journal only", async () => {
    const user = userEvent.setup();
    const native = nativeThatSaves();
    mount(native);
    const choice = () =>
      screen.queryByRole("button", { name: "Håll utanför minnet" });

    expect(choice()).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dagens dagbok" }));
    await user.click(choice()!);
    // Another kind has no such choice, and it is still made when the journal is chosen again.
    await user.click(screen.getByRole("button", { name: "Uppgift" }));
    expect(choice()).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dagens dagbok" }));
    expect(choice()).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Spara" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Tillagd i dagens dagbok.Utanför minnet",
    );
    expect(native.requests[0]?.body).toHaveProperty("memory_excluded", true);
  });

  it("says that a server which refuses the choice did not save the entry", async () => {
    const user = userEvent.setup();
    // A server from before the field refuses the unknown one (422) instead of saving the entry without it.
    const native = fakeNative(() => ({ status: 422, body: {} }));
    mount(native);

    await user.click(screen.getByRole("button", { name: "Dagens dagbok" }));
    await user.click(
      screen.getByRole("button", { name: "Håll utanför minnet" }),
    );
    await user.click(screen.getByRole("button", { name: "Spara" }));

    expect(
      await screen.findByText(/Servern kan vara för gammal/),
    ).toBeVisible();
    expect(native.requests).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Håll utanför minnet" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  describe("a save that may have gone through", () => {
    const noAnswer = () => {
      throw nativeError("network", 0);
    };
    /** Answers in turn, the last one again; an outbox that keeps nothing, so a lost answer leaves the outcome open. */
    function nativeThatAnswers(...answers: (() => NativeResponse)[]) {
      const native = fakeNative(() =>
        (answers.length > 1 ? answers.shift()! : answers[0]!)(),
      );
      native.queueRecordWrite.mockResolvedValue({ queued: false });
      return native;
    }
    const button = (name: string) => screen.getByRole("button", { name });

    afterEach(() => vi.useRealTimers());

    it.each([
      ["no answer came", noAnswer],
      ["the gateway answered 502", () => ({ status: 502, body: {} })],
      ["the gateway answered 504", () => ({ status: 504, body: "" })],
      ["the request timed out at a proxy", () => ({ status: 408, body: {} })],
      ["the answer cannot be read", () => ({ status: 200, body: "<html>" })],
    ])(
      "locks what was sent, and Try again sends the same request with the same key: %s",
      async (_, open) => {
        vi.useFakeTimers({
          now: new Date("2026-11-03T22:59:00Z"),
          toFake: ["Date"],
        });
        const user = userEvent.setup();
        const native = nativeThatAnswers(open, open, () => ok(ENTRY));
        mount(native);
        await user.click(button("Dagens dagbok"));
        await user.click(button("Spara"));

        expect(
          await screen.findByText(/^Oklart om anteckningen sparades/),
        ).toBeVisible();
        for (const name of ["Uppgift", "Dagens dagbok", "Håll utanför minnet"])
          expect(button(name)).toBeDisabled();
        expect(screen.getByLabelText("Titel")).toBeDisabled();
        await user.click(button("Håll utanför minnet"));
        expect(button("Håll utanför minnet")).toHaveAttribute(
          "aria-pressed",
          "false",
        );
        expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();

        // Past the owner's midnight it is still the same entry, on the day it was sent for.
        vi.setSystemTime(new Date("2026-11-03T23:01:00Z"));
        await user.click(button("Försök igen"));
        await waitFor(() => expect(native.requests).toHaveLength(2));
        await waitFor(() => expect(button("Försök igen")).toBeEnabled());
        await user.click(button("Försök igen"));

        expect(
          await screen.findByText("Tillagd i dagens dagbok."),
        ).toBeVisible();
        expect(native.requests).toHaveLength(3);
        expect(native.requests[0]?.idempotencyKey).toBeTruthy();
        expect(native.requests[1]).toEqual(native.requests[0]);
        expect(native.requests[2]).toEqual(native.requests[0]);
      },
    );

    it("stays locked when the retry is refused for a reason that says nothing of the first save", async () => {
      const user = userEvent.setup();
      const native = nativeThatAnswers(noAnswer, () => ({
        status: 403,
        body: {},
      }));
      mount(native);
      await user.click(button("Dagens dagbok"));
      await user.click(button("Spara"));
      await user.click(
        await screen.findByRole("button", { name: "Försök igen" }),
      );

      await waitFor(() => expect(native.requests).toHaveLength(2));
      expect(
        await screen.findByText(/^Oklart om anteckningen sparades/),
      ).toBeVisible();
      expect(button("Håll utanför minnet")).toBeDisabled();
      await user.click(button("Försök igen"));
      await waitFor(() => expect(native.requests).toHaveLength(3));
      expect(native.requests[2]).toEqual(native.requests[0]);
    });

    it("sends the same key when the sheet was closed and the same text is shared and saved again", async () => {
      const user = userEvent.setup();
      const native = nativeThatAnswers(noAnswer, () => ok(TASK));
      const first = mount(native);
      await user.click(button("Spara"));
      await screen.findByText(/^Oklart om uppgiften sparades/);
      first.unmount();

      mount(native);
      await user.click(button("Spara"));
      await screen.findByText("Sparad som uppgift.");
      expect(native.requests[1]).toEqual(native.requests[0]);
    });

    /** Shares a text of its own and presses Save, in a sheet that is then closed. */
    async function saveOnce(
      native: FakeNative,
      title: string,
      expected: string | RegExp,
    ) {
      const sheet = mount(native, { title, text: "" });
      fireEvent.click(button("Spara"));
      await screen.findByText(expected);
      sheet.unmount();
    }
    const OPEN_TASK = /^Oklart om uppgiften sparades/;
    const SAVED_TASK = "Sparad som uppgift.";
    const keysOf = (native: FakeNative) =>
      native.requests.map((request) => request.idempotencyKey);

    it("keeps the key of an unsettled save while other texts are saved, and drops it once that save is made", async () => {
      const native = nativeThatAnswers(noAnswer, () => ok(TASK));
      await saveOnce(native, "Water the plants", OPEN_TASK);
      await saveOnce(native, "Return the books", SAVED_TASK);
      await saveOnce(native, "Water the plants", SAVED_TASK);
      await saveOnce(native, "Water the plants", SAVED_TASK);

      const [lost, other, again, anew] = keysOf(native);
      expect(other).not.toBe(lost);
      expect(again).toBe(lost);
      expect(anew).not.toBe(lost);
    });

    it("drops the key of a save that is refused for good", async () => {
      const native = nativeThatAnswers(
        noAnswer,
        () => ({ status: 422, body: { code: "validation_error" } }),
        () => ok(TASK),
      );
      await saveOnce(native, "Paint the fence", OPEN_TASK);
      await saveOnce(native, "Paint the fence", shareLabelsSv.failed);
      await saveOnce(native, "Paint the fence", SAVED_TASK);

      const [lost, refused, anew] = keysOf(native);
      expect(refused).toBe(lost);
      expect(anew).not.toBe(lost);
    });

    it("keeps the key when a new sheet is refused for a reason that says nothing of the first save", async () => {
      const native = nativeThatAnswers(
        noAnswer,
        () => ({ status: 403, body: {} }),
        () => ok(TASK),
      );
      await saveOnce(native, "Book the ferry", OPEN_TASK);
      await saveOnce(native, "Book the ferry", shareLabelsSv.failed);
      await saveOnce(native, "Book the ferry", SAVED_TASK);

      const [lost, refused, again] = keysOf(native);
      expect(refused).toBe(lost);
      expect(again).toBe(lost);
    });

    it("holds the keys of the 20 saves tried last", async () => {
      let answering = false;
      const native = fakeNative(() => {
        if (!answering) throw nativeError("network", 0);
        return ok(TASK);
      });
      native.queueRecordWrite.mockResolvedValue({ queued: false });
      for (let nth = 0; nth <= 20; nth += 1)
        await saveOnce(native, `Errand ${nth}`, OPEN_TASK);
      answering = true;
      await saveOnce(native, "Errand 1", SAVED_TASK);
      await saveOnce(native, "Errand 0", SAVED_TASK);

      const keys = keysOf(native);
      expect(keys[21]).toBe(keys[1]);
      expect(keys[22]).not.toBe(keys[0]);
    });

    it("can be closed, and says so of a task and in English too", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      mount(nativeThatAnswers(noAnswer), ARTICLE, "en", onClose);
      await user.click(button("Save"));

      expect(
        await screen.findByText(/^Unclear whether the task was saved/),
      ).toBeVisible();
      await user.click(button("Close"));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("locks nothing after a refusal, which is surely not saved", async () => {
      const user = userEvent.setup();
      const native = nativeThatAnswers(
        () => ({ status: 422, body: { code: "validation_error" } }),
        () => ok(ENTRY),
      );
      mount(native);
      await user.click(button("Dagens dagbok"));
      await user.click(button("Spara"));

      expect(
        await screen.findByText("Det gick inte att spara. Texten finns kvar."),
      ).toBeVisible();
      expect(screen.getByLabelText("Titel")).toBeEnabled();
      expect(button("Uppgift")).toBeEnabled();
      await user.click(button("Håll utanför minnet"));
      await user.click(button("Spara"));
      await screen.findByText("Tillagd i dagens dagbok.");
      expect(native.requests[1]?.body).toHaveProperty("memory_excluded", true);
      expect(native.requests[1]?.idempotencyKey).not.toBe(
        native.requests[0]?.idempotencyKey,
      );
    });
  });

  it("asks for a title instead of sending an empty one", async () => {
    const user = userEvent.setup();
    const native = nativeThatSaves();
    mount(native, { title: "", text: "Something worth keeping" });

    await user.click(screen.getByRole("button", { name: "Spara" }));

    expect(await screen.findByText("Skriv en titel.")).toBeVisible();
    expect(native.requests).toEqual([]);
  });

  it("offers a text that is only a subject, and cancels without writing", async () => {
    const user = userEvent.setup();
    const native = nativeThatSaves();
    let closed = 0;
    mount(native, { title: "Meeting notes", text: "" }, "sv", () => {
      closed += 1;
    });

    expect(screen.queryByText("Delad text")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Avbryt" }));

    expect(closed).toBe(1);
    expect(native.requests).toEqual([]);
  });

  it("closes with Done after a save, and with Escape", async () => {
    const user = userEvent.setup();
    let closed = 0;
    mount(nativeThatSaves(), ARTICLE, "sv", () => {
      closed += 1;
    });

    await user.keyboard("{Escape}");
    expect(closed).toBe(1);
    await user.click(screen.getByRole("button", { name: "Spara" }));
    await user.click(await screen.findByRole("button", { name: "Klar" }));
    expect(closed).toBe(2);
  });

  it("speaks English with the same set of texts", async () => {
    expect(Object.keys(shareLabelsEn)).toEqual(Object.keys(shareLabelsSv));
    const user = userEvent.setup();
    mount(nativeThatSaves(), ARTICLE, "en");

    expect(
      screen.getByRole("heading", { name: "Share to Sidekick" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved as a task.")).toBeVisible();
  });
});

describe("ShareSheet and the Library", () => {
  const LINK_ONLY: SharedText = {
    title: "How the harbour was built",
    text: "https://example.org/article",
    link: "https://example.org/article",
  };
  const NOTE: SharedText = { title: "Buy flowers", text: "Buy flowers" };

  function nativeThatCaptures() {
    return fakeNative((request) =>
      request.path === "/companion/v1/library/captures"
        ? ok({ capture: { id: "c1" } })
        : request.path === "/companion/v1/tasks"
          ? ok(TASK)
          : ok(ENTRY),
    );
  }

  afterEach(() => declareEnabledRooms(undefined));

  it("offers no Library when the server does not name the room, and none for a server that does not say", () => {
    mount(nativeThatCaptures(), LINK_ONLY);
    expect(screen.queryByRole("button", { name: "Bibliotek" })).toBeNull();
    // A server that says nothing about the room (the meta is missing) has no route for it, with or without journal.
    cleanup();
    declareEnabledRooms(["work", "journal"]);
    mount(nativeThatCaptures(), LINK_ONLY);
    expect(screen.queryByRole("button", { name: "Bibliotek" })).toBeNull();
    expect(screen.getByRole("button", { name: "Uppgift" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("offers the Library beside Task and Today's journal when the server names it, in both languages", () => {
    declareEnabledRooms(["work", "journal", "library"]);
    mount(nativeThatCaptures(), LINK_ONLY, "en");
    const group = screen.getByRole("group", { name: "Save as" });
    expect(
      Array.from(group.querySelectorAll("button")).map((b) => b.textContent),
    ).toEqual(["Task", "Today’s journal", "Library"]);
    cleanup();
    mount(nativeThatCaptures(), LINK_ONLY, "sv");
    expect(screen.getByRole("button", { name: "Bibliotek" })).toBeVisible();
  });

  it("offers the Library alone beside Task when the journal room is off", () => {
    declareEnabledRooms(["work", "library"]);
    mount(nativeThatCaptures(), LINK_ONLY);
    expect(screen.queryByRole("button", { name: "Dagens dagbok" })).toBeNull();
    expect(screen.getByRole("button", { name: "Bibliotek" })).toBeVisible();
  });

  it("starts on the Library for a share with a link, and on a Task for one without", () => {
    declareEnabledRooms(["work", "journal", "library"]);
    mount(nativeThatCaptures(), LINK_ONLY);
    expect(screen.getByRole("button", { name: "Bibliotek" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    cleanup();
    mount(nativeThatCaptures(), NOTE);
    expect(screen.getByRole("button", { name: "Uppgift" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("saves the link, the edited title and the text that says more, with one key, and says it is saved", async () => {
    const user = userEvent.setup();
    declareEnabledRooms(["work", "journal", "library"]);
    const native = nativeThatCaptures();
    mount(native, {
      title: "How the harbour was built",
      text: "Worth a read https://example.org/article",
      link: "https://example.org/article",
    });

    await user.clear(screen.getByLabelText("Titel"));
    await user.type(screen.getByLabelText("Titel"), "Harbour");
    await user.click(screen.getByRole("button", { name: "Spara" }));

    expect(await screen.findByText("Sparad i biblioteket.")).toBeVisible();
    expect(native.requests).toHaveLength(1);
    expect(native.requests[0]).toMatchObject({
      method: "POST",
      path: "/companion/v1/library/captures",
      body: {
        url: "https://example.org/article",
        title: "Harbour",
        text: "Worth a read https://example.org/article",
      },
    });
    expect(native.requests[0]?.idempotencyKey).toBeTruthy();
  });

  it("sends no text when the shared text is only the link", async () => {
    const user = userEvent.setup();
    declareEnabledRooms(["work", "library"]);
    const native = nativeThatCaptures();
    mount(native, LINK_ONLY);

    await user.click(screen.getByRole("button", { name: "Spara" }));

    await screen.findByText("Sparad i biblioteket.");
    expect(native.requests[0]?.body).toEqual({
      url: "https://example.org/article",
      title: "How the harbour was built",
    });
  });

  it("says in English that it is saved to the library", async () => {
    const user = userEvent.setup();
    declareEnabledRooms(["work", "library"]);
    mount(nativeThatCaptures(), LINK_ONLY, "en");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved to the library.")).toBeVisible();
  });

  it("keeps a choice of Task or journal even when the Library is offered", async () => {
    const user = userEvent.setup();
    declareEnabledRooms(["work", "journal", "library"]);
    const native = nativeThatCaptures();
    mount(native, LINK_ONLY);

    await user.click(screen.getByRole("button", { name: "Uppgift" }));
    await user.click(screen.getByRole("button", { name: "Spara" }));

    expect(await screen.findByText("Sparad som uppgift.")).toBeVisible();
    expect(native.requests[0]?.path).toBe("/companion/v1/tasks");
  });

  it.each([
    [403, "forbidden", "Telefonen har inte rätt att spara i biblioteket."],
    [404, "not_found", "Biblioteket är avstängt på servern."],
    [422, "validation_error", "Servern tog inte emot den."],
  ])(
    "says a %s in words, keeps the text and the choice, and Save sends it again",
    async (status, _code, words) => {
      const user = userEvent.setup();
      declareEnabledRooms(["work", "library"]);
      let calls = 0;
      const native = fakeNative(() => {
        calls += 1;
        return calls === 1
          ? { status, body: { detail: "private words" } }
          : ok({ capture: { id: "c1" } });
      });
      mount(native, LINK_ONLY);

      await user.clear(screen.getByLabelText("Titel"));
      await user.type(screen.getByLabelText("Titel"), "Harbour");
      await user.click(screen.getByRole("button", { name: "Spara" }));

      expect(await screen.findByText(new RegExp(words))).toBeVisible();
      expect(screen.getByLabelText("Titel")).toHaveValue("Harbour");
      expect(screen.getByText("https://example.org/article")).toBeVisible();
      expect(screen.getByRole("button", { name: "Bibliotek" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.queryByText(/private words/)).toBeNull();

      await user.click(screen.getByRole("button", { name: "Spara" }));
      expect(await screen.findByText("Sparad i biblioteket.")).toBeVisible();
      // A refusal is final: the key of the attempt is forgotten, as for every tool (the retry of a lost answer keeps it, below).
      expect(native.requests).toHaveLength(2);
    },
  );

  it("points the owner to the grant command on a 403, in both languages", async () => {
    const user = userEvent.setup();
    declareEnabledRooms(["work", "library"]);
    const native = fakeNative(() => ({ status: 403, body: {} }));
    mount(native, LINK_ONLY, "en");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(/grant --scope companion:library:write/),
    ).toBeVisible();
    expect(
      screen.getByText(/isn’t allowed to save to the library/),
    ).toBeVisible();
    expect(shareLabelsSv.libraryForbidden).toContain(
      "grant --scope companion:library:write",
    );
  });

  it("puts the capture in the phone's outbox when no answer comes, says it waits, and sends the first attempt's key", async () => {
    const user = userEvent.setup();
    declareEnabledRooms(["work", "library"]);
    const native = fakeNative(() => {
      throw nativeError("network", 0);
    });
    mount(native, LINK_ONLY);

    await user.click(screen.getByRole("button", { name: "Spara" }));

    expect(await screen.findByText(shareLabelsSv.savedQueued)).toBeVisible();
    const [kept] = [...native.records.values()];
    expect(kept).toMatchObject({
      kind: "capture_to_library",
      generation: 0,
      body: { url: "https://example.org/article" },
    });
    expect(kept?.idempotencyKey).toBe(native.requests[0]?.idempotencyKey);
  });

  it("keeps the text when no answer comes and the outbox cannot keep it, and the retry sends the same key", async () => {
    const user = userEvent.setup();
    declareEnabledRooms(["work", "library"]);
    let calls = 0;
    const native = fakeNative(() => {
      calls += 1;
      if (calls === 1) throw nativeError("network", 0);
      return ok({ capture: { id: "c1" } });
    });
    native.queueRecordWrite.mockResolvedValue({ queued: false });
    mount(native, LINK_ONLY);

    await user.click(screen.getByRole("button", { name: "Spara" }));
    expect(await screen.findByText(/^Oklart om/)).toBeVisible();
    expect(screen.getByText("https://example.org/article")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(await screen.findByText("Sparad i biblioteket.")).toBeVisible();
    const keys = native.requests.map((request) => request.idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
  });

  it("has the same set of English and Swedish texts, with the Library's among them", () => {
    expect(Object.keys(shareLabelsEn)).toEqual(Object.keys(shareLabelsSv));
    expect(shareLabelsSv.kindLibrary).toBe("Bibliotek");
    expect(shareLabelsEn.kindLibrary).toBe("Library");
    expect(shareLabelsSv.savedLibrary).toBe("Sparad i biblioteket.");
  });
});

function platform(): MobilePlatform & { pressBack: () => boolean } {
  let back: (() => boolean) | undefined;
  return {
    onBack: (handler) => {
      back = handler;
      // Like the native stack: leaving removes only what this call registered.
      return () => {
        if (back === handler) back = undefined;
      };
    },
    launchSearch: () => "",
    onLaunchSearch: () => () => undefined,
    onResume: () => () => undefined,
    safeAreaInsets: () => undefined,
    pressBack: () => back?.() ?? false,
  };
}

/** The app as main.tsx wires it: the share is held above the pairing gate and handed to the app. */
function App({
  native,
  host,
}: {
  native: FakeNative;
  host: ReturnType<typeof platform>;
}) {
  const incoming = useIncomingShare(native);
  return (
    <PairingGate
      native={native}
      platform={host}
      locale="sv"
      shareNote={incoming.share ? shareLabelsSv.needsPairing : undefined}
    >
      <MobileApp
        transport={new CompanionRoomTransport(native)}
        platform={host}
        locale="sv"
        share={incoming.share}
        onShareClosed={incoming.clear}
      />
    </PairingGate>
  );
}

const AGENDA = { items: [], filters: {}, next_cursor: null };

describe("a share into the app", () => {
  it("opens the sheet over the app for a share that was waiting at the start, and system Back leaves it", async () => {
    const native = fakeNative((request) =>
      request.path === "/companion/v1/work/agenda" ? ok(AGENDA) : ok({}),
    );
    native.receiveShare(ARTICLE);
    const host = platform();
    render(<App native={native} host={host} />);

    expect(
      await screen.findByRole("heading", { name: "Dela till Sidekick" }),
    ).toBeVisible();
    act(() => {
      expect(host.pressBack()).toBe(true);
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Dela till Sidekick" }),
      ).toBeNull(),
    );
    // Nothing was written: a read through the device tool gateway is a POST without a key.
    expect(writesOf(native.requests)).toEqual([]);
  });

  it("opens the sheet for a share that arrives while the app runs", async () => {
    const native = fakeNative((request) =>
      request.path === "/companion/v1/work/agenda" ? ok(AGENDA) : ok({}),
    );
    render(<App native={native} host={platform()} />);
    await waitFor(() => expect(native.takeShare).toHaveBeenCalled());

    act(() => native.receiveShare(ARTICLE));

    expect(
      await screen.findByRole("heading", { name: "Dela till Sidekick" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Titel")).toHaveValue(
      "How the harbour was built",
    );
  });

  it("tells an unpaired phone to connect first, keeps the text, and opens the sheet once paired", async () => {
    const user = userEvent.setup();
    const native = fakeNative(
      (request) =>
        request.path === "/companion/v1/work/agenda" ? ok(AGENDA) : ok({}),
      { paired: false },
    );
    native.receiveShare(ARTICLE);
    render(<App native={native} host={platform()} />);

    expect(await screen.findByText(shareLabelsSv.needsPairing)).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Dela till Sidekick" }),
    ).toBeNull();

    await user.type(screen.getByLabelText("Serveradress"), "sidekick.example");
    await user.type(
      screen.getByLabelText("Kopplingskod"),
      "rspair_abcdefghijklmnop",
    );
    await user.click(screen.getByRole("button", { name: "Koppla" }));

    expect(
      await screen.findByRole("heading", { name: "Dela till Sidekick" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Titel")).toHaveValue(
      "How the harbour was built",
    );
  });
});
